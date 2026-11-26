import { createHash, createHmac } from 'node:crypto';
import type { ObjectStorage } from '../domain/types.js';

export interface S3ClientConfig {
  endpoint: string;
  accessKey: string;
  secretKey: string;
  region?: string;
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf-8').digest();
}

function encodeS3Path(bucket: string, key: string): string {
  const cleanKey = key.replace(/^\/+/, '');
  const encodedBucket = encodeURIComponent(bucket);
  const encodedKey = cleanKey
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `/${encodedBucket}/${encodedKey}`;
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

/**
 * Lightweight AWS SigV4 HTTP client for S3 / MinIO path-style object storage.
 */
export class S3HttpStorageClient implements ObjectStorage {
  private readonly baseUrl: URL;
  private readonly accessKey: string;
  private readonly secretKey: string;
  private readonly region: string;

  constructor(config: S3ClientConfig) {
    this.baseUrl = new URL(config.endpoint);
    this.accessKey = config.accessKey;
    this.secretKey = config.secretKey;
    this.region = config.region ?? 'us-east-1';
  }

  async getObject(bucket: string, key: string): Promise<Buffer> {
    const res = await this.signedFetch('GET', bucket, key, Buffer.alloc(0));
    if (!res.ok) {
      throw new Error(`S3 GET ${bucket}/${key} failed with status ${res.status}`);
    }
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  }

  async putObject(bucket: string, key: string, body: Buffer, contentType: string): Promise<void> {
    const res = await this.signedFetch('PUT', bucket, key, body, {
      'content-type': contentType,
      'cache-control': 'public, max-age=31536000, immutable',
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`S3 PUT ${bucket}/${key} failed with status ${res.status}: ${text}`);
    }
  }

  async deleteObject(bucket: string, key: string): Promise<void> {
    const res = await this.signedFetch('DELETE', bucket, key, Buffer.alloc(0));
    if (!res.ok && res.status !== 404) {
      throw new Error(`S3 DELETE ${bucket}/${key} failed with status ${res.status}`);
    }
  }

  private async signedFetch(
    method: 'GET' | 'PUT' | 'DELETE',
    bucket: string,
    key: string,
    payload: Buffer,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const path = encodeS3Path(bucket, key);
    const url = new URL(path, this.baseUrl);
    const now = new Date();
    const { amzDate, dateStamp } = formatAmzDate(now);
    const payloadHash = sha256Hex(payload);

    const headers: Record<string, string> = {
      host: url.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...extraHeaders,
    };

    const sortedKeys = Object.keys(headers)
      .map((k) => k.toLowerCase())
      .sort();

    const canonicalHeaders = sortedKeys
      .map((k) => `${k}:${headers[k]!.trim()}\n`)
      .join('');
    const signedHeaders = sortedKeys.join(';');

    const canonicalRequest = [
      method,
      url.pathname,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${this.secretKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = createHmac('sha256', kSigning)
      .update(stringToSign, 'utf-8')
      .digest('hex');

    const authorization =
      `AWS4-HMAC-SHA256 Credential=${this.accessKey}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const fetchHeaders: Record<string, string> = {
      ...extraHeaders,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      authorization,
    };

    return fetch(url.toString(), {
      method,
      headers: fetchHeaders,
      body: method === 'PUT' ? new Uint8Array(payload) : undefined,
    });
  }
}
