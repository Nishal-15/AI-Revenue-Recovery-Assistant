import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable } from '@nestjs/common';
import type { Readable } from 'node:stream';
import { env } from '../../config/env';

/**
 * S3 access. The bucket is private, versioned, Block-Public-Access on, default
 * SSE-KMS with a customer-managed key, TLS-only bucket policy (see infra/terraform).
 */
@Injectable()
export class StorageService {
  private readonly s3: S3Client;
  private readonly bucket: string;

  constructor() {
    const e = env();
    this.bucket = e.S3_BUCKET;
    this.s3 = new S3Client({
      region: e.S3_REGION,
      endpoint: e.S3_ENDPOINT,
      forcePathStyle: e.S3_FORCE_PATH_STYLE,
    });
  }

  private sse() {
    const kms = env().S3_KMS_KEY_ID;
    return kms ? { ServerSideEncryption: 'aws:kms' as const, SSEKMSKeyId: kms } : {};
  }

  /** Browser uploads directly to S3; size and content type are enforced by the signed policy. */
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

  head(key: string) {
    return this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async stream(key: string): Promise<Readable> {
    const out = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return out.Body as Readable;
  }

  put(key: string, body: Buffer, contentType: string) {
    return this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType, ...this.sse() }));
  }

  delete(key: string) {
    return this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
