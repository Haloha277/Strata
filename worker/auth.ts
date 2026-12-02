import {
  generateId,
  hashPasswordPBKDF2,
  randomHex,
  resolveSigningSecret,
  sha256Hex,
  signTicket,
  timingSafeEqualString,
  verifyPasswordPBKDF2,
  verifyTicket,
} from './crypto';
import { checkRateLimit, clearRateLimit, getQuotaConfig, getStorageUsageSnapshot } from './limits';
import type { AuthContext, DbSessionRow, DbUserRow, WorkerEnv } from './types';
import {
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
    const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
    if (forwardedHost && originUrl.host === forwardedHost) return true;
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

  // Cascade-deletes sessions, folders, files, file_chunks, shares, publications, secrets, analytics, upload_sessions
  await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();

  return jsonResponse(
    { deleted: true },
    200,
    { 'Set-Cookie': buildClearSessionCookie(request) }
  );
}

// =========================================================================
// GOOGLE OAUTH 2.0 ("CONTINUE WITH GOOGLE")
// =========================================================================

function resolveEffectiveRequestOrigin(request: Request): string {
  const reqUrl = new URL(request.url);
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (forwardedHost && (forwardedProto === 'http' || forwardedProto === 'https')) {
    try {
      return new URL(`${forwardedProto}://${forwardedHost}`).origin;
    } catch {
      // fall back to reqUrl.origin
    }
  }
  return reqUrl.origin;
}

export function resolveGoogleRedirectUri(request: Request, env: WorkerEnv): string {
  const rawAppUrl = env.APP_URL?.trim();
  const reqUrl = new URL(request.url);
  const effectiveOrigin = resolveEffectiveRequestOrigin(request);
  const isLocalReq =
    reqUrl.hostname === 'localhost' ||
    reqUrl.hostname === '127.0.0.1' ||
    effectiveOrigin.includes('localhost') ||
    effectiveOrigin.includes('127.0.0.1');

  if (rawAppUrl && rawAppUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(rawAppUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        if (!isLocalReq || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
          return `${parsed.origin}/api/auth/google/callback`;
        }
      }
    } catch {
      // Fall back to request URL origin
    }
  }
  return `${effectiveOrigin}/api/auth/google/callback`;
}

function isAllowedOpenerOrigin(candidate: string | null): string | null {
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function sanitizeAvatarUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:') {
      return parsed.toString().slice(0, 1024);
    }
  } catch {
    // ignore invalid URL
  }
  return '';
}

function renderOAuthPopupHtml(params: {
  ok: boolean;
  claimToken?: string;
  error?: string;
  targetOrigin?: string;
  cookieHeader?: string;
}): Response {
  const payloadJson = JSON.stringify(
    params.ok
      ? { type: 'OAUTH_AUTH_SUCCESS', claimToken: params.claimToken || '' }
      : { type: 'OAUTH_AUTH_ERROR', error: params.error || 'Google authentication failed.' }
  ).replace(/</g, '\\u003c');

  const errorRedirectUrl = params.error
    ? `/?oauth_error=${encodeURIComponent(params.error)}`
    : '/';

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>StrataVault — Google Sign-In</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
      .card { max-width: 380px; background: #1e293b; border: 1px solid #334155; border-radius: 16px; padding: 24px; }
      p { font-size: 14px; color: #cbd5e1; line-height: 1.5; margin: 8px 0 0; }
    </style>
  </head>
  <body>
    <div class="card">
      <strong>${params.ok ? 'Sign-in complete' : 'Sign-in could not be completed'}</strong>
      <p>${params.ok ? 'Returning to StrataVault...' : 'You can close this window and return to StrataVault.'}</p>
    </div>
    <script>
      (function () {
        var data = ${payloadJson};
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(data, '*');
            window.close();
            return;
          }
        } catch (e) {}
        window.location.replace(${JSON.stringify(params.ok ? '/' : errorRedirectUrl).replace(/</g, '\\u003c')});
      })();
    </script>
  </body>
</html>`;

  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Referrer-Policy': 'no-referrer',
  });
  if (params.cookieHeader) {
    headers.set('Set-Cookie', params.cookieHeader);
  }
  return new Response(html, { status: params.ok ? 200 : 400, headers });
}

export async function handleGoogleAuthUrl(request: Request, env: WorkerEnv): Promise<Response> {
  const callbackUrl = resolveGoogleRedirectUri(request, env);
  const clientId = env.GOOGLE_CLIENT_ID?.trim() || '';
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() || '';

  if (!clientId || !clientSecret) {
    return errorResponse(
      'Google Sign-In is not configured yet on the server. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.',
      503,
      { code: 'GOOGLE_OAUTH_NOT_CONFIGURED', callbackUrl }
    );
  }

  const reqUrl = new URL(request.url);
  const openerOrigin =
    isAllowedOpenerOrigin(reqUrl.searchParams.get('origin')) || new URL(callbackUrl).origin;

  const secret = await resolveSigningSecret(env, env.DB);
  const state = await signTicket(
    secret,
    { kind: 'google_oauth', nonce: randomHex(16), openerOrigin },
    600
  );

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
    access_type: 'online',
  });

  return jsonResponse({
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    callbackUrl,
  });
}

export async function handleGoogleCallback(request: Request, env: WorkerEnv): Promise<Response> {
  const ip = getClientIp(request);
  const rl = await checkRateLimit(env.DB, `gcb:${ip}`, 30, 10 * 60 * 1000, 10 * 60 * 1000);
  if (!rl.allowed) {
    return renderOAuthPopupHtml({
      ok: false,
      error: 'Too many Google sign-in attempts. Please wait a few minutes and try again.',
    });
  }

  const url = new URL(request.url);
  const oauthError = url.searchParams.get('error');
  if (oauthError) {
    const msg =
      oauthError === 'access_denied'
        ? 'Google sign-in was cancelled.'
        : `Google sign-in failed (${oauthError}).`;
    return renderOAuthPopupHtml({ ok: false, error: msg });
  }

  const code = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';
  if (!code || !state) {
    return renderOAuthPopupHtml({ ok: false, error: 'Missing authorization code or state from Google.' });
  }

  const secret = await resolveSigningSecret(env, env.DB);
  const decodedState = await verifyTicket<{ kind: string; nonce: string; openerOrigin: string }>(secret, state);
  if (!decodedState || decodedState.kind !== 'google_oauth') {
    return renderOAuthPopupHtml({ ok: false, error: 'Google sign-in session expired. Please try again.' });
  }

  const clientId = env.GOOGLE_CLIENT_ID?.trim() || '';
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() || '';
  if (!clientId || !clientSecret) {
    return renderOAuthPopupHtml({ ok: false, error: 'Google OAuth credentials are not configured on the server.' });
  }

  const redirectUri = resolveGoogleRedirectUri(request, env);

  // Exchange authorization code for access token directly with Google
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }).toString(),
  });

  if (!tokenRes.ok) {
    return renderOAuthPopupHtml({
      ok: false,
      error: 'Failed to exchange Google authorization code. Verify your redirect URI matches Google Cloud settings.',
    });
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    return renderOAuthPopupHtml({ ok: false, error: 'Google did not return an access token.' });
  }

  // Fetch authoritative OpenID user profile
  const userInfoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!userInfoRes.ok) {
    return renderOAuthPopupHtml({ ok: false, error: 'Failed to retrieve your Google account profile.' });
  }

  const profileData = (await userInfoRes.json()) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };

  const email = typeof profileData.email === 'string' ? profileData.email.trim().toLowerCase() : '';
  if (!isValidEmail(email) || profileData.email_verified !== true) {
    return renderOAuthPopupHtml({
      ok: false,
      error: 'A verified Google email address is required to continue.',
    });
  }

  const nowIso = new Date().toISOString();
  const googleDisplayName = sanitizeDisplayName(
    (typeof profileData.name === 'string' && profileData.name.trim()) || email.split('@')[0] || 'Vault User'
  );
  const googlePhotoUrl = sanitizeAvatarUrl(profileData.picture);

  let userRow = await env.DB
    .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
    .bind(email)
    .first<DbUserRow>();

  if (!userRow) {
    const userId = generateId('usr');
    const username = await allocateUniqueUsername(env, googleDisplayName, userId);
    const { storageLimitBytes } = getQuotaConfig(env);

    await env.DB
      .prepare(
        `INSERT INTO users (
          id, email, password_hash, display_name, username, bio, photo_url,
          public_profile_enabled, theme, language, storage_quota_bytes, created_at, updated_at
        ) VALUES (?, ?, 'oauth_google_disabled', ?, ?, '', ?, 1, 'system', 'en', ?, ?, ?)`
      )
      .bind(userId, email, googleDisplayName, username, googlePhotoUrl, storageLimitBytes, nowIso, nowIso)
      .run();

    userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first<DbUserRow>();
  } else if (!userRow.photo_url && googlePhotoUrl) {
    await env.DB
      .prepare('UPDATE users SET photo_url = ?, updated_at = ? WHERE id = ?')
      .bind(googlePhotoUrl, nowIso, userRow.id)
      .run();
    userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userRow.id).first<DbUserRow>();
  }

  if (!userRow) {
    return renderOAuthPopupHtml({ ok: false, error: 'Failed to provision user account.' });
  }

  // Issue session cookie directly for standalone mobile/redirect flows,
  // AND issue a short-lived single-use claim token so iframe popups can bind the cookie cleanly.
  const session = await issueSessionForUser(request, env, userRow.id);
  const claimToken = await signTicket(
    secret,
    {
      kind: 'google_claim',
      claimId: generateId('gcl'),
      uid: userRow.id,
    },
    60
  );

  return renderOAuthPopupHtml({
    ok: true,
    claimToken,
    targetOrigin: decodedState.openerOrigin,
    cookieHeader: session.cookieHeader,
  });
}

export async function handleGoogleClaim(request: Request, env: WorkerEnv): Promise<Response> {
  if (!verifyRequestOrigin(request)) {
    return errorResponse('Cross-origin request rejected.', 403);
  }

  const ip = getClientIp(request);
  const rl = await checkRateLimit(env.DB, `gclaim_ip:${ip}`, 30, 10 * 60 * 1000, 10 * 60 * 1000);
  if (!rl.allowed) {
    return errorResponse('Too many sign-in claim attempts. Please wait and try again.', 429);
  }

  let body: { claimToken?: string };
  try {
    body = (await request.json()) as { claimToken?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const claimToken = typeof body.claimToken === 'string' ? body.claimToken.trim() : '';
  if (!claimToken) {
    return errorResponse('Missing OAuth claim token.', 400);
  }

  const secret = await resolveSigningSecret(env, env.DB);
  const decoded = await verifyTicket<{ kind: string; claimId: string; uid: string }>(secret, claimToken);
  if (!decoded || decoded.kind !== 'google_claim' || !decoded.claimId || !decoded.uid) {
    return errorResponse('Invalid or expired Google sign-in token. Please try again.', 401);
  }

  // Enforce atomic single-use consumption of the claim ID
  const claimKey = `used_gcl:${decoded.claimId}`;
  const consumeRes = await env.DB
    .prepare('INSERT OR IGNORE INTO rate_limits (rate_key, count, window_start, locked_until) VALUES (?, 1, ?, 0)')
    .bind(claimKey, Date.now())
    .run();

  if (!consumeRes.meta || Number(consumeRes.meta.changes || 0) !== 1) {
    return errorResponse('Google sign-in token has already been used.', 401);
  }

  const userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(decoded.uid).first<DbUserRow>();
  if (!userRow) {
    return errorResponse('User account not found.', 404);
  }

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

