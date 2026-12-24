import { Injectable, Logger } from '@nestjs/common';
import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

@Injectable()
export class S3StorageService {
  private readonly logger = new Logger(S3StorageService.name);
  private client: S3Client | null = null;

  private readonly bucket = process.env.S3_BUCKET?.trim() || '';
  private readonly region = process.env.S3_REGION?.trim() || 'ap-south-1';
  private readonly endpoint = process.env.S3_ENDPOINT?.trim() || '';
  private readonly accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() || '';
  private readonly secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() || '';
  /** Top-level folder inside the bucket (shared bucket → keep HRMS under its own folder). */
  private readonly keyBase = process.env.S3_KEY_PREFIX?.trim() || '';
  private readonly publicUrl =process.env.S3_PUBLIC_URL?.trim() || '';

  isConfigured(): boolean {
    return Boolean(this.bucket && this.accessKeyId && this.secretAccessKey);
  }

  private getClient(): S3Client {
    if (!this.client) {
      this.client = new S3Client({
        region: this.region,
        ...(this.endpoint ? { endpoint: this.endpoint, forcePathStyle: false } : {}),
        credentials: {
          accessKeyId: this.accessKeyId,
          secretAccessKey: this.secretAccessKey,
        },
      });
    }
    return this.client;
  }

  /** Full object key for a path inside HRMS's folder (S3_KEY_PREFIX). */
  keyFor(path: string): string {
    return [this.keyBase, path]
      .map((part) => part.replace(/^\/+|\/+$/g, ''))
      .filter(Boolean)
      .join('/');
  }

  /** Every object under a folder (`path` is inside S3_KEY_PREFIX), following pagination. */
  async listObjects(path: string): Promise<Array<{ key: string; lastModified: number }>> {
    const prefix = `${this.keyFor(path)}/`;
    const objects: Array<{ key: string; lastModified: number }> = [];
    let token: string | undefined;
    do {
      const page = await this.getClient().send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const item of page.Contents ?? []) {
        if (item.Key) objects.push({ key: item.Key, lastModified: item.LastModified?.getTime() ?? 0 });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return objects;
  }

  /** An object's user metadata (x-amz-meta-*), with lower-case names. */
  async getMetadata(key: string): Promise<Record<string, string>> {
    const head = await this.getClient().send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    return head.Metadata ?? {};
  }

  /** Stores a private object (no public ACL) under an exact key. */
  async putObject(key: string, body: Buffer, contentType: string, metadata: Record<string, string> = {}): Promise<void> {
    await this.getClient().send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: 'private, max-age=86400',
        Metadata: metadata,
      }),
    );
  }

  /** A temporary link to a private object (signed locally, no request to S3). */
  presignGet(key: string, expiresInSeconds: number): Promise<string> {
    return getSignedUrl(this.getClient(), new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: expiresInSeconds,
    });
  }

  async uploadDataUrl(keyPrefix: string, dataUrl: string): Promise<string> {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl.trim());
    if (!match) {
      throw new Error('Invalid image data URL format');
    }

    const contentType = match[1];
    const ext = contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
    const buffer = Buffer.from(match[2], 'base64');
    // Layout: <S3_KEY_PREFIX>/<folder>/<timestamp>.<ext>, e.g.
    // hrms/employees/photos/EMP001/1796878711031.jpg
    const folder = [this.keyBase, keyPrefix]
      .map((part) => part.replace(/^\/+|\/+$/g, ''))
      .filter(Boolean)
      .join('/');
    const key = `${folder}/${Date.now()}.${ext}`;

    await this.getClient().send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        ACL: 'public-read',
      }),
    );

    if (this.publicUrl) {
      return `${this.publicUrl.replace(/\/+$/, '')}/${key}`;
    }
    if (this.endpoint) {
      const cleanEndpoint = this.endpoint.replace(/^https?:\/\//, '').replace(/\/+$/, '');
      return `https://${this.bucket}.${cleanEndpoint}/${key}`;
    }
    return `https://${this.bucket}.s3.${this.region}.amazonaws.com/${key}`;
  }
}
