import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { env } from '../../config/env';

/**
 * File storage with two drivers:
 *  - s3:    private bucket (AWS S3 or Supabase Storage via S3 protocol), SSE-KMS when configured.
 *  - local: files on this server's disk, each encrypted with AES-256-GCM using a key derived
 *           from FIELD_ENCRYPTION_KEY. Suitable for one server and development; back up the
 *           folder together with FIELD_ENCRYPTION_KEY (losing the key makes files unreadable).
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
  private fileKey(): Buffer {
    return Buffer.from(hkdfSync('sha256', Buffer.from(env().FIELD_ENCRYPTION_KEY, 'base64'), Buffer.alloc(0), 'aesthetiq-medical-files-v1', 32));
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
  private decrypt(blob: Buffer) {
    if (blob.subarray(0, 4).toString() !== 'AQF1') throw new Error('Unknown file format');
    const d = createDecipheriv('aes-256-gcm', this.fileKey(), blob.subarray(4, 16));
    d.setAuthTag(blob.subarray(16, 32));
    return Buffer.concat([d.update(blob.subarray(32)), d.final()]);
  }

  // ── shared API ──────────────────────────────────────────────────────────
  async put(key: string, body: Buffer, contentType: string) {
    if (this.driver === 'local') {
      const p = this.localPath(key);
      await mkdir(path.dirname(p), { recursive: true });
      await writeFile(p, this.encrypt(body), { mode: 0o600 });
      return;
    }
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType, ...this.sse() }));
  }

  /** Whole file, decrypted. Files are capped at MAX_UPLOAD_BYTES, so buffering is fine. */
  async read(key: string): Promise<Buffer> {
    if (this.driver === 'local') return this.decrypt(await readFile(this.localPath(key)));
    const out = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const chunks: Buffer[] = [];
    for await (const chunk of out.Body as Readable) chunks.push(Buffer.from(chunk as Buffer));
    return Buffer.concat(chunks);
  }

  async stream(key: string): Promise<Readable> {
    if (this.driver === 'local') return Readable.from(await this.read(key));
    const out = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return out.Body as Readable;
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

  // ── S3-only (legacy direct-to-bucket uploads) ───────────────────────────
  private sse() {
    const kms = env().S3_KMS_KEY_ID;
    return kms ? { ServerSideEncryption: 'aws:kms' as const, SSEKMSKeyId: kms } : {};
  }

  presignUpload(key: string, mimeType: string, maxBytes: number) {
    const kms = env().S3_KMS_KEY_ID;
    return createPresignedPost(this.s3, {
      Bucket: this.bucket,
      Key: key,
      Expires: 300,
      Conditions: [
        ['content-length-range', 1, maxBytes],
        ['eq', '$Content-Type', mimeType],
        ...(kms ? [{ 'x-amz-server-side-encryption': 'aws:kms' }] : []),
      ],
      Fields: {
        'Content-Type': mimeType,
        ...(kms ? { 'x-amz-server-side-encryption': 'aws:kms', 'x-amz-server-side-encryption-aws-kms-key-id': kms } : {}),
      },
    });
  }

  presignDownload(key: string, fileName: string, ttlSeconds = 300) {
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: `attachment; filename="${fileName.replace(/[^\w.\- ]/g, '_')}"`,
      }),
      { expiresIn: ttlSeconds },
    );
  }
}
