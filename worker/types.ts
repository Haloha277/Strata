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

export interface WorkerEnv {
  DB: D1DatabaseLike;
  SESSION_SECRET?: string;
  STORAGE_LIMIT_BYTES?: string;
  MAX_FILE_SIZE_BYTES?: string;
  MAX_DIRECT_UPLOAD_BYTES?: string;
  APP_URL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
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
