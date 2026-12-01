import type { D1DatabaseLike, WorkerEnv } from './types';

// Strict Zero-Cost Cloudflare Free-Tier Guards
export const DEFAULT_GLOBAL_QUOTA_BYTES = 9 * 1024 * 1024 * 1024; // 9 GiB (1 GB headroom under R2 10 GB free cap)
export const DEFAULT_MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MiB per file
export const DEFAULT_MAX_DIRECT_UPLOAD_BYTES = 95 * 1024 * 1024; // 95 MiB (under Workers 100 MB request body limit)
export const R2_MULTIPART_MIN_PART_BYTES = 5 * 1024 * 1024; // 5 MiB (required by Cloudflare R2 multipart API)
export const R2_MULTIPART_MAX_PART_BYTES = 25 * 1024 * 1024; // 25 MiB chunk safety ceiling
export const MAX_ZIP_FILES = 50;
export const MAX_ZIP_TOTAL_BYTES = 48 * 1024 * 1024; // 48 MiB uncompressed ZIP ceiling (Workers 128 MB RAM limit)

export function getQuotaConfig(env: WorkerEnv) {
  const parseNum = (raw: string | undefined, fallback: number): number => {
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    storageLimitBytes: parseNum(env.STORAGE_LIMIT_BYTES, DEFAULT_GLOBAL_QUOTA_BYTES),
    maxFileSizeBytes: parseNum(env.MAX_FILE_SIZE_BYTES, DEFAULT_MAX_FILE_SIZE_BYTES),
    maxDirectUploadBytes: parseNum(env.MAX_DIRECT_UPLOAD_BYTES, DEFAULT_MAX_DIRECT_UPLOAD_BYTES),
  };
}

export interface StorageUsageSnapshot {
  usedBytes: number;
  reservedBytes: number;
  remainingBytes: number;
  limitBytes: number;
}

export async function getStorageUsageSnapshot(
  db: D1DatabaseLike,
  env: WorkerEnv,
  excludeUploadId?: string
): Promise<StorageUsageSnapshot> {
  const { storageLimitBytes } = getQuotaConfig(env);
  const nowIso = new Date().toISOString();

  // Clean up stale expired upload reservations opportunistically
  await db
    .prepare('DELETE FROM upload_sessions WHERE expires_at < ?')
    .bind(nowIso)
    .run()
    .catch(() => undefined);

  const fileSumRow = await db
    .prepare('SELECT COALESCE(SUM(size), 0) AS total FROM files')
    .first<{ total: number }>();

  const resSumRow = excludeUploadId
    ? await db
        .prepare('SELECT COALESCE(SUM(total_size), 0) AS total FROM upload_sessions WHERE expires_at >= ? AND upload_id != ?')
        .bind(nowIso, excludeUploadId)
        .first<{ total: number }>()
    : await db
        .prepare('SELECT COALESCE(SUM(total_size), 0) AS total FROM upload_sessions WHERE expires_at >= ?')
        .bind(nowIso)
        .first<{ total: number }>();

  const usedBytes = Number(fileSumRow?.total || 0);
  const reservedBytes = Number(resSumRow?.total || 0);
  const remainingBytes = Math.max(0, storageLimitBytes - usedBytes - reservedBytes);

  return {
    usedBytes,
    reservedBytes,
    remainingBytes,
    limitBytes: storageLimitBytes,
  };
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export async function checkRateLimit(
  db: D1DatabaseLike,
  rateKey: string,
  maxAttempts: number,
  windowMs: number,
  lockMs = 0
): Promise<RateLimitResult> {
  const now = Date.now();
  const existing = await db
    .prepare('SELECT count, window_start, locked_until FROM rate_limits WHERE rate_key = ?')
    .bind(rateKey)
    .first<{ count: number; window_start: number; locked_until: number }>();

  if (existing && existing.locked_until > now) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.locked_until - now) / 1000)),
    };
  }

  let count = 1;
  let windowStart = now;

  if (existing && now - existing.window_start <= windowMs) {
    count = existing.count + 1;
    windowStart = existing.window_start;
  }

  if (count > maxAttempts) {
    const lockedUntil = lockMs > 0 ? now + lockMs : windowStart + windowMs;
    await db
      .prepare(
        `INSERT INTO rate_limits (rate_key, count, window_start, locked_until)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(rate_key) DO UPDATE SET count = excluded.count, window_start = excluded.window_start, locked_until = excluded.locked_until`
      )
      .bind(rateKey, count, windowStart, lockedUntil)
      .run();

    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((lockedUntil - now) / 1000)),
    };
  }

  await db
    .prepare(
      `INSERT INTO rate_limits (rate_key, count, window_start, locked_until)
       VALUES (?, ?, ?, 0)
       ON CONFLICT(rate_key) DO UPDATE SET count = excluded.count, window_start = excluded.window_start, locked_until = 0`
    )
    .bind(rateKey, count, windowStart)
    .run();

  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - count),
    retryAfterSeconds: 0,
  };
}

export async function clearRateLimit(db: D1DatabaseLike, rateKey: string): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE rate_key = ?').bind(rateKey).run().catch(() => undefined);
}
