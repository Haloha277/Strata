export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>;
  run(): Promise<{ success: boolean; meta?: { changes?: number; last_row_id?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<Array<{ results: T[]; success: boolean }>>;
  exec(query: string): Promise<unknown>;
}

export interface R2ObjectMetaLike {
  key: string;
  size: number;
  etag?: string;
  httpEtag?: string;
  httpMetadata?: {
    contentType?: string;
  };
}

export interface R2ObjectWithBodyLike extends R2ObjectMetaLike {
  body: ReadableStream<Uint8Array>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface R2UploadedPartLike {
  partNumber: number;
  etag: string;
}

export interface R2MultipartUploadLike {
  readonly key: string;
  readonly uploadId: string;
  uploadPart(
    partNumber: number,
    value: ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array> | string | Blob
  ): Promise<R2UploadedPartLike>;
  complete(uploadedParts: R2UploadedPartLike[]): Promise<R2ObjectMetaLike>;
  abort(): Promise<void>;
}

export interface R2BucketLike {
  head(key: string): Promise<R2ObjectMetaLike | null>;
  get(
    key: string,
    options?: {
      range?: { offset?: number; length?: number; suffix?: number };
    }
  ): Promise<R2ObjectWithBodyLike | null>;
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array> | string | Blob | null,
    options?: {
      httpMetadata?: { contentType?: string };
    }
  ): Promise<R2ObjectMetaLike | null>;
  delete(keys: string | string[]): Promise<void>;
  createMultipartUpload(
    key: string,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<R2MultipartUploadLike>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUploadLike;
}

export interface WorkerEnv {
  DB: D1DatabaseLike;
  VAULT_BUCKET: R2BucketLike;
  SESSION_SECRET?: string;
  STORAGE_LIMIT_BYTES?: string;
  MAX_FILE_SIZE_BYTES?: string;
  MAX_DIRECT_UPLOAD_BYTES?: string;
}

export type FileCategoryType =
  | 'images'
  | 'videos'
  | 'documents'
  | 'audio'
  | 'archives'
  | 'software'
  | 'code'
  | 'other';

export type PublicationStatus = 'private' | 'unlisted' | 'public';

export interface DbUserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  username: string;
  bio: string;
  photo_url: string;
  public_profile_enabled: number;
  theme: string;
  language: string;
  storage_quota_bytes: number;
  created_at: string;
  updated_at: string;
}

export interface DbSessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  csrf_token: string;
  expires_at: string;
  created_at: string;
}

export interface AuthContext {
  user: DbUserRow;
  session: DbSessionRow;
}
