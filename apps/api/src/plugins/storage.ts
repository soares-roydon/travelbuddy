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

export const storagePlugin = fp(async (app) => {
  // Stub — full S3 implementation added when media module is built
  const storage: StorageClient = {
    async generatePresignedPut() { throw new Error('Storage not configured'); },
    async headObject() { return null; },
    async deleteObject() {},
  };
  app.decorate('storage', storage);
});
