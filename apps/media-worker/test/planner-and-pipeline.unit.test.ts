import { randomUUID } from 'node:crypto';
import type { InternalMediaResultBody } from '@travelbuddy/contracts';
import { describe, expect, it } from 'vitest';
import {
  assertValidInternalMediaResultBody,
  parseAndValidateMediaJob,
} from '../src/domain/job-schema.js';
import { executeMediaJob, type PipelineDeps } from '../src/domain/pipeline.js';
import { DefaultSafetyScanner } from '../src/domain/safety-scanner.js';
import {
  CorruptImageError,
  type ImageTranscoder,
  type MediaJob,
  type ObjectStorage,
} from '../src/domain/types.js';
import { planVariants } from '../src/domain/variant-planner.js';

function makeMinimalPng(width: number, height: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr[16] = 8;
  ihdr[17] = 2;
  const iend = Buffer.alloc(12);
  iend.writeUInt32BE(0, 0);
  iend.write('IEND', 4, 'ascii');
  return Buffer.concat([sig, ihdr, iend]);
}

describe('Variant planner, schemas & pipeline orchestration (FR-087, FR-105, NFR-008, AC-017)', () => {
  const uploadId = '019363c0-0000-7000-8000-000000000010';

  describe('planVariants (API §6.2)', () => {
    it('plans review_photo WebP variants with photos/{uploadId}/{variant}.webp keys', () => {
      expect(planVariants(uploadId, 'review_photo', 4000, 3000)).toEqual([
        {
          name: 'thumb',
          key: `photos/${uploadId}/thumb.webp`,
          width: 320,
          height: 240,
          fit: 'inside',
        },
        {
          name: 'medium',
          key: `photos/${uploadId}/medium.webp`,
          width: 960,
          height: 720,
          fit: 'inside',
        },
        {
          name: 'large',
          key: `photos/${uploadId}/large.webp`,
          width: 1920,
          height: 1440,
          fit: 'inside',
        },
      ]);

      // Portrait image constrained by 1920 longest side
      expect(planVariants(uploadId, 'review_photo', 2000, 4000)[2]).toEqual({
        name: 'large',
        key: `photos/${uploadId}/large.webp`,
        width: 960,
        height: 1920,
        fit: 'inside',
      });
    });

    it('never upscales review_photo variants when source is smaller than target widths', () => {
      expect(planVariants(uploadId, 'review_photo', 200, 150)).toEqual([
        {
          name: 'thumb',
          key: `photos/${uploadId}/thumb.webp`,
          width: 200,
          height: 150,
          fit: 'inside',
        },
        {
          name: 'medium',
          key: `photos/${uploadId}/medium.webp`,
          width: 200,
          height: 150,
          fit: 'inside',
        },
        {
          name: 'large',
          key: `photos/${uploadId}/large.webp`,
          width: 200,
          height: 150,
          fit: 'inside',
        },
      ]);
    });

    it('plans square 64x64 and 256x256 avatars without upscaling smaller images', () => {
      expect(planVariants(uploadId, 'profile_image', 1200, 800)).toEqual([
        {
          name: 'thumb',
          key: `avatars/${uploadId}/thumb.webp`,
          width: 64,
          height: 64,
          fit: 'cover',
        },
        {
          name: 'medium',
          key: `avatars/${uploadId}/medium.webp`,
          width: 256,
          height: 256,
          fit: 'cover',
        },
      ]);

      expect(planVariants(uploadId, 'profile_image', 100, 80)).toEqual([
        {
          name: 'thumb',
          key: `avatars/${uploadId}/thumb.webp`,
          width: 64,
          height: 64,
          fit: 'cover',
        },
        {
          name: 'medium',
          key: `avatars/${uploadId}/medium.webp`,
          width: 80,
          height: 80,
          fit: 'cover',
        },
      ]);
    });
  });

  describe('job.schema.json & InternalMediaResultBodySchema validation', () => {
    it('validates conforming MediaJob payloads and rejects malformed ones', () => {
      const valid: MediaJob = {
        uploadId,
        purpose: 'review_photo',
        bucket: 'travelbuddy-media',
        rawKey: `uploads/raw/${uploadId}`,
        declaredContentType: 'image/jpeg',
        declaredSizeBytes: 1024,
        attempt: 1,
      };
      expect(parseAndValidateMediaJob(JSON.stringify(valid))).toEqual({ ok: true, job: valid });

      expect(
        parseAndValidateMediaJob(JSON.stringify({ ...valid, attempt: 4 })),
      ).toMatchObject({ ok: false });
      expect(
        parseAndValidateMediaJob(JSON.stringify({ ...valid, rawKey: 'wrong/prefix' })),
      ).toMatchObject({ ok: false });
      expect(parseAndValidateMediaJob('{bad json')).toMatchObject({ ok: false });
    });

    it('validates ready and rejected InternalMediaResultBody payloads', () => {
      const ready: InternalMediaResultBody = {
        uploadId,
        status: 'ready',
        width: 800,
        height: 600,
        variants: [
          { name: 'thumb', key: `photos/${uploadId}/thumb.webp`, width: 320, height: 240, bytes: 120 },
        ],
      };
      expect(assertValidInternalMediaResultBody(ready)).toEqual(ready);
      expect(() =>
        assertValidInternalMediaResultBody({
          uploadId: 'not-a-uuid',
          status: 'rejected',
          rejectionReason: 'corrupt',
        }),
      ).toThrow();
    });
  });

  describe('executeMediaJob pipeline', () => {
    function createDeps(rawBuffer: Buffer, options: { unsafe?: boolean; corruptDecode?: boolean } = {}) {
      const store = new Map<string, Buffer>([[`travelbuddy-media/uploads/raw/${uploadId}`, rawBuffer]]);
      const deletedKeys: string[] = [];
      const callbacks: InternalMediaResultBody[] = [];

      const storage: ObjectStorage = {
        async getObject(bucket, key) {
          const buf = store.get(`${bucket}/${key}`);
          if (!buf) throw new Error('missing object');
          return buf;
        },
        async putObject(bucket, key, body) {
          store.set(`${bucket}/${key}`, body);
        },
        async deleteObject(bucket, key) {
          deletedKeys.push(key);
          store.delete(`${bucket}/${key}`);
        },
      };

      const transcoder: ImageTranscoder = {
        async transcodeVariants({ plannedVariants }) {
          if (options.corruptDecode) {
            throw new CorruptImageError('bad bitstream');
          }
          return plannedVariants.map((v) => ({
            name: v.name,
            key: v.key,
            width: v.width,
            height: v.height,
            bytes: 42,
            buffer: Buffer.from(`webp-${v.name}`),
          }));
        },
      };

      const deps: PipelineDeps = {
        storage,
        transcoder,
        safetyScanner: options.unsafe
          ? { scan: () => ({ safe: false, reason: 'unsafe', detail: 'flagged' }) }
          : new DefaultSafetyScanner(),
        callbackClient: {
          async sendResult(body) {
            callbacks.push(assertValidInternalMediaResultBody(body));
          },
        },
      };

      return { deps, store, deletedKeys, callbacks };
    }

    it('uploads variants, deletes rawKey, and sends ready callback on success', async () => {
      const id = randomUUID();
      const job: MediaJob = {
        uploadId: id,
        purpose: 'profile_image',
        bucket: 'travelbuddy-media',
        rawKey: `uploads/raw/${id}`,
        declaredContentType: 'image/png',
        declaredSizeBytes: 100,
        attempt: 1,
      };
      const raw = makeMinimalPng(512, 512);
      const { deps, store, deletedKeys, callbacks } = createDeps(raw);
      store.set(`travelbuddy-media/${job.rawKey}`, raw);

      const outcome = await executeMediaJob(job, deps);
      expect(outcome).toEqual({ uploadId: id, status: 'ready' });
      expect(deletedKeys).toContain(job.rawKey);
      expect(store.has(`travelbuddy-media/avatars/${id}/thumb.webp`)).toBe(true);
      expect(store.has(`travelbuddy-media/avatars/${id}/medium.webp`)).toBe(true);
      expect(callbacks).toHaveLength(1);
      expect(callbacks[0]).toMatchObject({
        uploadId: id,
        status: 'ready',
        width: 512,
        height: 512,
      });
    });

    it('deletes rawKey and sends rejected callback for unsafe or corrupt-decode uploads', async () => {
      const job: MediaJob = {
        uploadId,
        purpose: 'review_photo',
        bucket: 'travelbuddy-media',
        rawKey: `uploads/raw/${uploadId}`,
        declaredContentType: 'image/png',
        declaredSizeBytes: 100,
        attempt: 1,
      };

      const unsafeCase = createDeps(makeMinimalPng(640, 480), { unsafe: true });
      const unsafeOutcome = await executeMediaJob(job, unsafeCase.deps);
      expect(unsafeOutcome).toEqual({
        uploadId,
        status: 'rejected',
        rejectionReason: 'unsafe',
      });
      expect(unsafeCase.deletedKeys).toEqual([job.rawKey]);
      expect(unsafeCase.callbacks).toEqual([
        { uploadId, status: 'rejected', rejectionReason: 'unsafe' },
      ]);

      const corruptDecodeCase = createDeps(makeMinimalPng(640, 480), { corruptDecode: true });
      const corruptOutcome = await executeMediaJob(job, corruptDecodeCase.deps);
      expect(corruptOutcome).toEqual({
        uploadId,
        status: 'rejected',
        rejectionReason: 'corrupt',
      });
      expect(corruptDecodeCase.deletedKeys).toEqual([job.rawKey]);
      expect(corruptDecodeCase.callbacks).toEqual([
        { uploadId, status: 'rejected', rejectionReason: 'corrupt' },
      ]);
    });
  });
});
