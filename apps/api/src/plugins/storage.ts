import { createHash, createHmac } from 'node:crypto';
import * as http from 'node:http';
import * as https from 'node:https';
import fp from 'fastify-plugin';

export interface StorageClient {
  generatePresignedPut(
    key: string,
    contentType: string,
    contentLength: number,
    expiresInS: number,
  ): Promise<{ url: string; headers: Record<string, string> }>;
  headObject(key: string): Promise<{ contentLength: number } | null>;
  deleteObject(key: string): Promise<void>;
}

declare module 'fastify' {
  interface FastifyInstance {
    storage: StorageClient;
  }
}

const EMPTY_PAYLOAD_SHA256 =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function sha256Hex(data: string): string {
  return createHash('sha256').update(data, 'utf-8').digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf-8').digest();
}

function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeS3Path(bucket: string, key: string): string {
  const cleanKey = key.replace(/^\/+/, '');
  const encodedBucket = awsEncode(bucket);
  const encodedKey = cleanKey.split('/').map(awsEncode).join('/');
  return `/${encodedBucket}/${encodedKey}`;
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

function normalizeEndpoint(raw: string): URL {
  const withScheme = raw.includes('://') ? raw : `https://${raw}`;
  return new URL(withScheme);
}

function deriveSigningKey(secretKey: string, dateStamp: string, region: string): Buffer {
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  return hmacSha256(kService, 'aws4_request');
}

function signCanonicalRequest(
  secretKey: string,
  region: string,
  dateStamp: string,
  amzDate: string,
  canonicalRequest: string,
): { credentialScope: string; signature: string } {
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = deriveSigningKey(secretKey, dateStamp, region);
  const signature = createHmac('sha256', signingKey)
    .update(stringToSign, 'utf-8')
    .digest('hex');

  return { credentialScope, signature };
}

interface S3ClientConfig {
  endpoint: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  region: string;
}

interface S3Response {
  statusCode: number;
  contentLength: number;
}

function sendS3Request(
  url: URL,
  method: 'HEAD' | 'DELETE',
  headers: Record<string, string>,
): Promise<S3Response> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'http:' ? http : https;
    const req = transport.request(
      url,
      { method, headers, timeout: 10_000 },
      (res) => {
        res.resume();
        const rawLength = res.headers['content-length'];
        const lengthStr = Array.isArray(rawLength) ? rawLength[0] : rawLength;
        const parsed = lengthStr ? Number.parseInt(lengthStr, 10) : 0;
        resolve({
          statusCode: res.statusCode ?? 0,
          contentLength: Number.isFinite(parsed) ? parsed : 0,
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`S3 ${method} request timed out`));
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Builds an AWS SigV4 path-style StorageClient compatible with S3, MinIO, and Backblaze B2.
 */
function createS3StorageClient(config: S3ClientConfig): StorageClient {
  const baseUrl = normalizeEndpoint(config.endpoint);

  async function signedRequest(method: 'HEAD' | 'DELETE', key: string): Promise<S3Response> {
    const path = encodeS3Path(config.bucket, key);
    const url = new URL(path, baseUrl);
    const { amzDate, dateStamp } = formatAmzDate(new Date());

    const canonicalHeaders =
      `host:${url.host}\n` +
      `x-amz-content-sha256:${EMPTY_PAYLOAD_SHA256}\n` +
      `x-amz-date:${amzDate}\n`;
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

    const canonicalRequest = [
      method,
      url.pathname,
      '',
      canonicalHeaders,
      signedHeaders,
      EMPTY_PAYLOAD_SHA256,
    ].join('\n');

    const { credentialScope, signature } = signCanonicalRequest(
      config.secretKey,
      config.region,
      dateStamp,
      amzDate,
      canonicalRequest,
    );

    const authorization =
      `AWS4-HMAC-SHA256 Credential=${config.accessKey}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    return sendS3Request(url, method, {
      'x-amz-content-sha256': EMPTY_PAYLOAD_SHA256,
      'x-amz-date': amzDate,
      authorization,
    });
  }

  return {
    async generatePresignedPut(key, contentType, contentLength, expiresInS) {
      const path = encodeS3Path(config.bucket, key);
      const url = new URL(path, baseUrl);
      const { amzDate, dateStamp } = formatAmzDate(new Date());
      const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
      const signedHeaders = 'content-length;content-type;host';

      const queryParams: Array<[string, string]> = [
        ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
        ['X-Amz-Credential', `${config.accessKey}/${credentialScope}`],
        ['X-Amz-Date', amzDate],
        ['X-Amz-Expires', String(expiresInS)],
        ['X-Amz-SignedHeaders', signedHeaders],
      ];

      const canonicalQuery = queryParams
        .map(([k, v]) => `${awsEncode(k)}=${awsEncode(v)}`)
        .join('&');

      const canonicalHeaders =
        `content-length:${contentLength}\n` +
        `content-type:${contentType}\n` +
        `host:${url.host}\n`;

      const canonicalRequest = [
        'PUT',
        url.pathname,
        canonicalQuery,
        canonicalHeaders,
        signedHeaders,
        'UNSIGNED-PAYLOAD',
      ].join('\n');

      const { signature } = signCanonicalRequest(
        config.secretKey,
        config.region,
        dateStamp,
        amzDate,
        canonicalRequest,
      );

      return {
        url: `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(contentLength),
        },
      };
    },

    async headObject(key) {
      const res = await signedRequest('HEAD', key);
      if (res.statusCode === 404) {
        return null;
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`S3 HEAD ${config.bucket}/${key} failed with status ${res.statusCode}`);
      }
      return { contentLength: res.contentLength };
    },

    async deleteObject(key) {
      const res = await signedRequest('DELETE', key);
      if ((res.statusCode < 200 || res.statusCode >= 300) && res.statusCode !== 404) {
        throw new Error(`S3 DELETE ${config.bucket}/${key} failed with status ${res.statusCode}`);
      }
    },
  };
}

export const storagePlugin = fp(async (app) => {
  const endpoint = process.env.S3_ENDPOINT?.trim();
  const accessKey = process.env.S3_ACCESS_KEY?.trim();
  const secretKey = process.env.S3_SECRET_KEY?.trim();
  const bucket = process.env.S3_BUCKET?.trim() || 'travelbuddy-media';
  const region = process.env.S3_REGION?.trim() || 'us-east-1';

  const storage: StorageClient =
    endpoint && accessKey && secretKey
      ? createS3StorageClient({ endpoint, bucket, accessKey, secretKey, region })
      : {
          async generatePresignedPut() {
            throw new Error('Storage not configured');
          },
          async headObject() {
            return null;
          },
          async deleteObject() {},
        };

  app.decorate('storage', storage);
});
