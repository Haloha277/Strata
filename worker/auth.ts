import {
  generateId,
  hashPasswordPBKDF2,
  randomHex,
  sha256Hex,
  timingSafeEqualString,
  verifyPasswordPBKDF2,
} from './crypto';
import { checkRateLimit, clearRateLimit, getQuotaConfig, getStorageUsageSnapshot } from './limits';
import type { AuthContext, DbSessionRow, DbUserRow, WorkerEnv } from './types';
import {
  buildR2Key,
  errorResponse,
  getClientIp,
  isHttpsRequest,
  jsonResponse,
  normalizeUsername,
  sanitizeDisplayName,
} from './utils';

const SESSION_COOKIE_NAME = 'sv_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

export function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function buildSessionCookie(request: Request, rawToken: string, maxAgeSeconds = SESSION_TTL_SECONDS): string {
  const isHttps = isHttpsRequest(request);
  const base = `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; Max-Age=${maxAgeSeconds}`;
  if (isHttps) {
    return `${base}; Secure; SameSite=None; Partitioned`;
  }
  return `${base}; SameSite=Lax`;
}

export function buildClearSessionCookie(request: Request): string {
  const isHttps = isHttpsRequest(request);
  const base = `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0`;
  if (isHttps) {
    return `${base}; Secure; SameSite=None; Partitioned`;
  }
  return `${base}; SameSite=Lax`;
}

export function toClientUserProfile(row: DbUserRow) {
  return {
    uid: row.id,
    email: row.email,
    displayName: row.display_name,
    username: row.username,
    bio: row.bio || '',
    publicProfileEnabled: Boolean(row.public_profile_enabled),
    photoURL: row.photo_url || '',
    theme: (row.theme as 'light' | 'dark' | 'system') || 'system',
    language: (row.language as 'en' | 'es' | 'fr' | 'de' | 'ja') || 'en',
    storageQuotaBytes: Number(row.storage_quota_bytes),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function verifyRequestOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) {
    // Allow non-browser API clients or same-origin requests omitting Origin; CSRF header still enforces browser protection.
    return true;
  }
  try {
    const reqUrl = new URL(request.url);
    const originUrl = new URL(origin);
    if (originUrl.origin === reqUrl.origin) return true;
    const hostHeader = request.headers.get('host');
    if (hostHeader && originUrl.host === hostHeader) return true;
    return false;
  } catch {
    return false;
  }
}

export async function authenticateSession(request: Request, env: WorkerEnv): Promise<AuthContext | null> {
  const cookies = parseCookies(request.headers.get('cookie'));
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
    return null;
  }

  const tokenHash = await sha256Hex(rawToken);
  const nowIso = new Date().toISOString();

  const session = await env.DB
    .prepare('SELECT id, user_id, token_hash, csrf_token, expires_at, created_at FROM sessions WHERE token_hash = ?')
    .bind(tokenHash)
    .first<DbSessionRow>();

  if (!session) return null;
  if (session.expires_at < nowIso) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(session.id).run().catch(() => undefined);
    return null;
  }

  const user = await env.DB
    .prepare('SELECT * FROM users WHERE id = ?')
    .bind(session.user_id)
    .first<DbUserRow>();

  if (!user) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(session.id).run().catch(() => undefined);
    return null;
  }

  return { user, session };
}

export async function requireAuthenticatedMutation(
  request: Request,
  env: WorkerEnv
): Promise<{ auth: AuthContext } | { error: Response }> {
  if (!verifyRequestOrigin(request)) {
    return { error: errorResponse('Cross-origin mutation rejected.', 403) };
  }
  const auth = await authenticateSession(request, env);
  if (!auth) {
    return { error: errorResponse('Authentication required. Please sign in again.', 401) };
  }
  const csrfHeader = request.headers.get('x-csrf-token') || '';
  if (!csrfHeader || !timingSafeEqualString(csrfHeader, auth.session.csrf_token)) {
    return { error: errorResponse('Invalid or missing CSRF token.', 403) };
  }
  return { auth };
}

export async function requireAuthenticatedRead(
  request: Request,
  env: WorkerEnv
): Promise<{ auth: AuthContext } | { error: Response }> {
  const auth = await authenticateSession(request, env);
  if (!auth) {
    return { error: errorResponse('Authentication required.', 401) };
  }
  return { auth };
}

async function issueSessionForUser(
  request: Request,
  env: WorkerEnv,
  userId: string
): Promise<{ rawToken: string; csrfToken: string; cookieHeader: string }> {
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const csrfToken = randomHex(24);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();
  const sessionId = generateId('ses');

  // Clean up expired sessions for this user
  await env.DB
    .prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?')
    .bind(userId, now.toISOString())
    .run()
    .catch(() => undefined);

  await env.DB
    .prepare(
      'INSERT INTO sessions (id, user_id, token_hash, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .bind(sessionId, userId, tokenHash, csrfToken, expiresAt, now.toISOString())
    .run();

  return {
    rawToken,
    csrfToken,
    cookieHeader: buildSessionCookie(request, rawToken),
  };
}

function isValidEmail(email: string): boolean {
  return email.length >= 5 && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function allocateUniqueUsername(env: WorkerEnv, displayName: string, userId: string): Promise<string> {
  const base = normalizeUsername(displayName) || 'creator';
  const suffix = userId.slice(-4).toLowerCase().replace(/[^a-z0-9]/g, 'x');
  let candidate = `${base.slice(0, 24)}_${suffix}`;
  const conflict = await env.DB
    .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
    .bind(candidate)
    .first<{ id: string }>();
  if (conflict) {
    candidate = `${base.slice(0, 20)}_${randomHex(2)}`;
  }
  return candidate;
}

export async function handleRegister(request: Request, env: WorkerEnv): Promise<Response> {
  if (!verifyRequestOrigin(request)) {
    return errorResponse('Cross-origin request rejected.', 403);
  }

  const ip = getClientIp(request);
  const rl = await checkRateLimit(env.DB, `reg:${ip}`, 12, 15 * 60 * 1000, 15 * 60 * 1000);
  if (!rl.allowed) {
    return errorResponse(
      'Too many registration attempts. Please wait before trying again.',
      429,
      { retryAfterSeconds: rl.retryAfterSeconds },
      { 'Retry-After': String(rl.retryAfterSeconds) }
    );
  }

  let body: { email?: string; password?: string; displayName?: string };
  try {
    body = (await request.json()) as { email?: string; password?: string; displayName?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const rawName = typeof body.displayName === 'string' ? body.displayName.trim() : '';

  if (!isValidEmail(email)) {
    return errorResponse('Please enter a valid email address.', 400);
  }
  if (password.length < 6 || password.length > 128) {
    return errorResponse('Password must be between 6 and 128 characters.', 400);
  }

  const existing = await env.DB
    .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)')
    .bind(email)
    .first<{ id: string }>();

  if (existing) {
    return errorResponse('An account with this email already exists. Please sign in.', 409);
  }

  const userId = generateId('usr');
  const displayName = sanitizeDisplayName(rawName || email.split('@')[0] || 'Vault User');
  const username = await allocateUniqueUsername(env, displayName, userId);
  const passwordHash = await hashPasswordPBKDF2(password);
  const { storageLimitBytes } = getQuotaConfig(env);
  const nowIso = new Date().toISOString();

  await env.DB
    .prepare(
      `INSERT INTO users (
        id, email, password_hash, display_name, username, bio, photo_url,
        public_profile_enabled, theme, language, storage_quota_bytes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, '', '', 1, 'system', 'en', ?, ?, ?)`
    )
    .bind(userId, email, passwordHash, displayName, username, storageLimitBytes, nowIso, nowIso)
    .run();

  const userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first<DbUserRow>();
  if (!userRow) {
    return errorResponse('Failed to initialize user account.', 500);
  }

  const session = await issueSessionForUser(request, env, userId);
  const quota = await getStorageUsageSnapshot(env.DB, env);

  return jsonResponse(
    {
      user: toClientUserProfile(userRow),
      csrfToken: session.csrfToken,
      quota,
    },
    201,
    { 'Set-Cookie': session.cookieHeader }
  );
}

export async function handleLogin(request: Request, env: WorkerEnv): Promise<Response> {
  if (!verifyRequestOrigin(request)) {
    return errorResponse('Cross-origin request rejected.', 403);
  }

  let body: { email?: string; password?: string };
  try {
    body = (await request.json()) as { email?: string; password?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) {
    return errorResponse('Email and password are required.', 400);
  }

  const ip = getClientIp(request);
  const rateKey = `login:${ip}:${email.slice(0, 64)}`;
  const rl = await checkRateLimit(env.DB, rateKey, 8, 10 * 60 * 1000, 10 * 60 * 1000);
  if (!rl.allowed) {
    return errorResponse(
      `Too many sign-in attempts. Try again in ${Math.ceil(rl.retryAfterSeconds / 60)} minute(s).`,
      429,
      { retryAfterSeconds: rl.retryAfterSeconds },
      { 'Retry-After': String(rl.retryAfterSeconds) }
    );
  }

  const userRow = await env.DB
    .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
    .bind(email)
    .first<DbUserRow>();

  if (!userRow || !(await verifyPasswordPBKDF2(password, userRow.password_hash))) {
    return errorResponse('Invalid email or password.', 401);
  }

  await clearRateLimit(env.DB, rateKey);
  const session = await issueSessionForUser(request, env, userRow.id);
  const quota = await getStorageUsageSnapshot(env.DB, env);

  return jsonResponse(
    {
      user: toClientUserProfile(userRow),
      csrfToken: session.csrfToken,
      quota,
    },
    200,
    { 'Set-Cookie': session.cookieHeader }
  );
}

export async function handleLogout(request: Request, env: WorkerEnv): Promise<Response> {
  const auth = await authenticateSession(request, env);
  if (auth) {
    const csrfHeader = request.headers.get('x-csrf-token') || '';
    if (csrfHeader && !timingSafeEqualString(csrfHeader, auth.session.csrf_token)) {
      return errorResponse('Invalid CSRF token.', 403);
    }
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(auth.session.id).run().catch(() => undefined);
  }
  return jsonResponse(
    { signedOut: true },
    200,
    { 'Set-Cookie': buildClearSessionCookie(request) }
  );
}

export async function handleAuthMe(request: Request, env: WorkerEnv): Promise<Response> {
  const auth = await authenticateSession(request, env);
  const quota = await getStorageUsageSnapshot(env.DB, env);
  if (!auth) {
    return jsonResponse({ user: null, csrfToken: null, quota });
  }
  return jsonResponse({
    user: toClientUserProfile(auth.user),
    csrfToken: auth.session.csrf_token,
    quota,
  });
}

export async function handleUpdateAccountProfile(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;

  const { user } = check.auth;
  let body: { displayName?: string; photoURL?: string };
  try {
    body = (await request.json()) as { displayName?: string; photoURL?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const displayName =
    typeof body.displayName === 'string' && body.displayName.trim()
      ? sanitizeDisplayName(body.displayName)
      : user.display_name;
  const photoURL =
    typeof body.photoURL === 'string' ? body.photoURL.slice(0, 1024) : user.photo_url;
  const nowIso = new Date().toISOString();

  await env.DB
    .prepare('UPDATE users SET display_name = ?, photo_url = ?, updated_at = ? WHERE id = ?')
    .bind(displayName, photoURL, nowIso, user.id)
    .run();

  const updated = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first<DbUserRow>();
  return jsonResponse({ user: updated ? toClientUserProfile(updated) : toClientUserProfile(user) });
}

export async function handleUpdatePreferences(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;

  const { user } = check.auth;
  let body: { theme?: string; language?: string };
  try {
    body = (await request.json()) as { theme?: string; language?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const validThemes = new Set(['light', 'dark', 'system']);
  const validLangs = new Set(['en', 'es', 'fr', 'de', 'ja']);
  const theme = typeof body.theme === 'string' && validThemes.has(body.theme) ? body.theme : user.theme;
  const language =
    typeof body.language === 'string' && validLangs.has(body.language) ? body.language : user.language;
  const nowIso = new Date().toISOString();

  await env.DB
    .prepare('UPDATE users SET theme = ?, language = ?, updated_at = ? WHERE id = ?')
    .bind(theme, language, nowIso, user.id)
    .run();

  return jsonResponse({ updated: true, theme, language });
}

export async function handleDeleteAccount(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;

  const { user } = check.auth;

  // Abort any in-flight multipart uploads
  const uploads = await env.DB
    .prepare('SELECT storage_key, r2_upload_id FROM upload_sessions WHERE owner_id = ?')
    .bind(user.id)
    .all<{ storage_key: string; r2_upload_id: string }>();

  for (const up of uploads.results || []) {
    if (up.r2_upload_id && up.r2_upload_id !== 'empty') {
      try {
        const handle = env.VAULT_BUCKET.resumeMultipartUpload(buildR2Key(user.id, up.storage_key), up.r2_upload_id);
        await handle.abort();
      } catch {
        // ignore abort errors during account deletion
      }
    }
  }

  // Delete all physical R2 objects owned by user
  const files = await env.DB
    .prepare('SELECT storage_key FROM files WHERE owner_id = ?')
    .bind(user.id)
    .all<{ storage_key: string }>();

  const r2Keys = (files.results || []).map((f) => buildR2Key(user.id, f.storage_key));
  for (let i = 0; i < r2Keys.length; i += 100) {
    const chunk = r2Keys.slice(i, i + 100);
    if (chunk.length > 0) {
      await env.VAULT_BUCKET.delete(chunk).catch(() => undefined);
    }
  }

  // Cascade-deletes sessions, folders, files, shares, publications, secrets, analytics, upload_sessions
  await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();

  return jsonResponse(
    { deleted: true },
    200,
    { 'Set-Cookie': buildClearSessionCookie(request) }
  );
}
