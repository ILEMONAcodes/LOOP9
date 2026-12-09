import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ExportsStorage } from '../export/storage-token.js';

@Injectable()
export class R2StorageService implements ExportsStorage {
  private readonly logger = new Logger(R2StorageService.name);
  private readonly s3Client: S3Client;
  private readonly bucketName: string;
  private readonly publicBaseUrl: string;

  constructor(private readonly config: ConfigService) {
    const accountId = this.config.get<string>('R2_ACCOUNT_ID') || '';
    const accessKeyId = this.config.get<string>('R2_ACCESS_KEY_ID') || '';
    const secretAccessKey = this.config.get<string>('R2_SECRET_ACCESS_KEY') || '';
    this.bucketName = this.config.get<string>('R2_BUCKET_NAME') || 'timetracking';
    const publicUrl =
      this.config.get<string>('R2_PUBLIC_URL') ||
      this.config.get<string>('R2_PUBLIC_DEV_URL') ||
      '';
    this.publicBaseUrl = publicUrl.replace(/\/+$/, '');

    this.s3Client = new S3Client({
      region: 'auto',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });
  }

  get bucket(): string {
    return this.bucketName;
  }

  async getPresignedPutUrl(
    storageKey: string,
    contentType: string,
    expiresInSeconds = 900,
  ): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.bucketName,
      Key: storageKey,
      ContentType: contentType,
    });
    return getSignedUrl(this.s3Client, command, { expiresIn: expiresInSeconds });
  }

  async getPresignedGetUrl(storageKey: string, expiresInSeconds = 300): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucketName,
      Key: storageKey,
    });
    return getSignedUrl(this.s3Client, command, { expiresIn: expiresInSeconds });
  }

  async headObject(
    storageKey: string,
  ): Promise<{ contentLength?: number; contentType?: string } | null> {
    try {
      const command = new HeadObjectCommand({
        Bucket: this.bucketName,
        Key: storageKey,
      });
      const res = await this.s3Client.send(command);
      return {
        contentLength: res.ContentLength,
        contentType: res.ContentType,
      };
    } catch (err: unknown) {
      const errorObj = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (
        errorObj.name === 'NotFound' ||
        errorObj.name === 'NoSuchKey' ||
        errorObj.$metadata?.httpStatusCode === 404
      ) {
        return null;
      }
      this.logger.warn(`Failed to head object for key ${storageKey}: ${String(err)}`);
      throw err;
    }
  }

  async putObject(storageKey: string, body: Buffer, contentType: string): Promise<void> {
    const command = new PutObjectCommand({
      Bucket: this.bucketName,
      Key: storageKey,
      Body: body,
      ContentType: contentType,
    });
    await this.s3Client.send(command);
  }

  async deleteObject(storageKey: string): Promise<void> {
    const command = new DeleteObjectCommand({
      Bucket: this.bucketName,
      Key: storageKey,
    });
    await this.s3Client.send(command);
  }

  getPublicUrl(storageKey: string): string {
    if (this.publicBaseUrl) {
      return `${this.publicBaseUrl}/${storageKey.replace(/^\/+/, '')}`;
    }
    return `https://${this.bucketName}.r2.cloudflarestorage.com/${storageKey.replace(/^\/+/, '')}`;
  }

  // --- ExportsStorage implementation ---
  async put(request: { storageKey: string; body: Buffer; contentType: string }): Promise<void> {
    await this.putObject(request.storageKey, request.body, request.contentType);
  }

  async signGet(storageKey: string, ttlSeconds: number): Promise<string> {
    if (this.publicBaseUrl) {
      return this.getPublicUrl(storageKey);
    }
    return this.getPresignedGetUrl(storageKey, ttlSeconds);
  }
}
