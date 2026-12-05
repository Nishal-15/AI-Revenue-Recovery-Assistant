import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Injectable, Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { encryptionKeys } from '../../common/field-encryption';
import { env } from '../../config/env';

/**
 * File storage. Every file is encrypted by the application (AES-256-GCM, key derived from
 * FIELD_ENCRYPTION_KEY) BEFORE it leaves the API, whichever driver is used:
 *  - s3:    private bucket (AWS S3 or Supabase Storage via its S3 protocol); SSE-KMS on top when configured.
 *  - local: this server's disk (development, or a persistent disk via STORAGE_DIR).
 * The storage provider therefore never holds readable patient files. Back up
 * FIELD_ENCRYPTION_KEY: without it, stored files cannot be decrypted.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly s3: S3Client;
  private readonly bucket: string;
  readonly driver: 'local' | 's3';
  private readonly dir: string;

  constructor() {
    const e = env();
    this.driver = e.STORAGE_DRIVER;
    this.bucket = e.S3_BUCKET;
    this.dir = path.resolve(e.STORAGE_DIR || path.join(process.cwd(), '..', '..', 'storage', 'files'));
    this.s3 = new S3Client({
      region: e.S3_REGION,
      endpoint: e.S3_ENDPOINT,
      forcePathStyle: e.S3_FORCE_PATH_STYLE,
    });
    if (this.driver === 'local') this.logger.log(`Patient files: encrypted local storage at ${this.dir}`);
  }

  // ── local driver ─────────────────────────────────────────────────────────
  private fileKey(master: Buffer = encryptionKeys()[0]!): Buffer {
    return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), 'aesthetiq-medical-files-v1', 32));
  }
  private localPath(key: string) {
    const p = path.resolve(this.dir, key);
    if (!p.startsWith(this.dir + path.sep)) throw new Error('Invalid storage key');
    return p;
  }
  /** Format: "AQF1" | iv(12) | tag(16) | ciphertext */
  private encrypt(body: Buffer) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.fileKey(), iv);
    const ct = Buffer.concat([c.update(body), c.final()]);
    return Buffer.concat([Buffer.from('AQF1'), iv, c.getAuthTag(), ct]);
  }
  /** Tries the current key, then the previous one (key rotation). Also says which key worked. */
  private decryptWithKey(blob: Buffer): { body: Buffer; current: boolean } {
    if (blob.subarray(0, 4).toString() !== 'AQF1') throw new Error('Unknown file format');
    let lastError: unknown;
    for (const [i, master] of encryptionKeys().entries()) {
      try {
        const d = createDecipheriv('aes-256-gcm', this.fileKey(master), blob.subarray(4, 16));
        d.setAuthTag(blob.subarray(16, 32));
        return { body: Buffer.concat([d.update(blob.subarray(32)), d.final()]), current: i === 0 };
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Could not decrypt the file');
  }
  private decrypt(blob: Buffer) {
    return this.decryptWithKey(blob).body;
  }

  // ── shared API ──────────────────────────────────────────────────────────
  async put(key: string, body: Buffer, contentType: string) {
    if (this.driver === 'local') {
      const p = this.localPath(key);
      await mkdir(path.dirname(p), { recursive: true });
      await writeFile(p, this.encrypt(body), { mode: 0o600 });
      return;
    }
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: this.encrypt(body), ContentType: 'application/octet-stream', Metadata: { 'original-type': contentType }, ...this.sse() }));
  }

  /** Whole file, decrypted. Files are capped at MAX_UPLOAD_BYTES, so buffering is fine. */
  async read(key: string): Promise<Buffer> {
    if (this.driver === 'local') return this.decrypt(await readFile(this.localPath(key)));
    const out = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const chunks: Buffer[] = [];
    for await (const chunk of out.Body as Readable) chunks.push(Buffer.from(chunk as Buffer));
    return this.decrypt(Buffer.concat(chunks));
  }

  /**
   * Key rotation: if the stored file was encrypted with FIELD_ENCRYPTION_KEY_PREVIOUS, re-encrypt it
   * with the current key in place. Returns true when it was rewritten.
   */
  async reencrypt(key: string): Promise<boolean> {
    let blob: Buffer;
    let contentType = 'application/octet-stream';
    if (this.driver === 'local') {
      blob = await readFile(this.localPath(key));
    } else {
      const out = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      contentType = out.Metadata?.['original-type'] ?? contentType;
      const chunks: Buffer[] = [];
      for await (const chunk of out.Body as Readable) chunks.push(Buffer.from(chunk as Buffer));
      blob = Buffer.concat(chunks);
    }
    const { body, current } = this.decryptWithKey(blob);
    if (current) return false;
    await this.put(key, body, contentType);
    return true;
  }

  async stream(key: string): Promise<Readable> {
    return Readable.from(await this.read(key));
  }

  async head(key: string) {
    if (this.driver === 'local') {
      const st = await stat(this.localPath(key));
      return { ContentLength: st.size - 32, ContentType: undefined as string | undefined };
    }
    return this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async delete(key: string) {
    if (this.driver === 'local') {
      await rm(this.localPath(key), { force: true });
      return;
    }
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  private sse() {
    const kms = env().S3_KMS_KEY_ID;
    return kms ? { ServerSideEncryption: 'aws:kms' as const, SSEKMSKeyId: kms } : {};
  }
}
