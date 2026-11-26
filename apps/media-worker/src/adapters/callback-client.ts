import type { InternalMediaResultBody } from '@travelbuddy/contracts';
import { assertValidInternalMediaResultBody } from '../domain/job-schema.js';
import type { MediaCallbackClient } from '../domain/types.js';

export class RetryableCallbackError extends Error {
  constructor(message: string, public readonly statusCode?: number) {
    super(message);
    this.name = 'RetryableCallbackError';
  }
}

export class NonRetryableCallbackError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = 'NonRetryableCallbackError';
  }
}

export interface HttpCallbackClientConfig {
  apiBaseUrl: string;
  serviceToken: string;
  timeoutMs?: number;
}

/**
 * Posts processing results to POST /internal/v1/media/results (API §6.3, §7).
 */
export class HttpMediaCallbackClient implements MediaCallbackClient {
  private readonly endpointUrl: string;
  private readonly serviceToken: string;
  private readonly timeoutMs: number;

  constructor(config: HttpCallbackClientConfig) {
    const base = config.apiBaseUrl.replace(/\/+$/, '');
    this.endpointUrl = `${base}/internal/v1/media/results`;
    this.serviceToken = config.serviceToken;
    this.timeoutMs = config.timeoutMs ?? 10_000;
  }

  async sendResult(body: InternalMediaResultBody): Promise<void> {
    assertValidInternalMediaResultBody(body);

    let res: Response;
    try {
      res = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.serviceToken}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new RetryableCallbackError(
        `Callback request failed: ${(err as Error).message}`,
      );
    }

    if (res.status === 204 || res.status === 200 || res.status === 202) {
      return;
    }

    const detail = await res.text().catch(() => '');
    if (res.status === 429 || res.status >= 500) {
      throw new RetryableCallbackError(
        `Callback returned transient status ${res.status}: ${detail}`,
        res.status,
      );
    }

    throw new NonRetryableCallbackError(
      `Callback returned permanent status ${res.status}: ${detail}`,
      res.status,
    );
  }
}
