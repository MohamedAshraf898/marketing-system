import type { Readable } from 'node:stream';

/**
 * Storage abstraction. Business code only ever talks to this interface and only ever holds
 * opaque *keys* (never filesystem paths). To move to S3/R2/MinIO later, implement this
 * interface (see S3Storage.ts) and change one line in storage/index.ts.
 */
export interface StorageProvider {
  put(key: string, data: Buffer, opts: { contentType: string }): Promise<void>;
  /** The object (or the inclusive byte range [start, end] of it); `size` is the length of what is returned. */
  get(key: string, range?: ByteRange): Promise<{ stream: Readable; size: number }>;
  /** Total size in bytes (404 when missing). */
  size(key: string): Promise<number>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

export interface ByteRange { start: number; end: number }
