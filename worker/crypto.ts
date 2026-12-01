import type { D1DatabaseLike, WorkerEnv } from './types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function randomHex(byteCount = 16): string {
  return bytesToHex(randomBytes(byteCount));
}

export function generateId(prefix: string): string {
  return `${prefix}_${randomHex(10)}`;
}

export function base64UrlEncode(data: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < data.length; i += chunkSize) {
    binary += String.fromCharCode(...data.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecode(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function timingSafeEqualString(a: string, b: string): boolean {
  return timingSafeEqualBytes(encoder.encode(a), encoder.encode(b));
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return bytesToHex(new Uint8Array(digest));
}

// PBKDF2-HMAC-SHA256 at 100,000 iterations (supported natively in Cloudflare Workers WebCrypto)
const PBKDF2_ITERATIONS = 100_000;

export async function hashPasswordPBKDF2(password: string): Promise<string> {
  const salt = randomBytes(16);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derived))}`;
}

export async function verifyPasswordPBKDF2(password: string, stored: string): Promise<boolean> {
  try {
    const parts = stored.split('$');
    if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
    const iterations = parseInt(parts[1], 10);
    if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 500_000) return false;
    const salt = hexToBytes(parts[2]);
    const expected = hexToBytes(parts[3]);
    if (!salt || !expected) return false;

    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const derived = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: salt as BufferSource,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      expected.length * 8
    );
    return timingSafeEqualBytes(new Uint8Array(derived), expected);
  } catch {
    return false;
  }
}

let cachedAutoSecret: string | null = null;

export async function resolveSigningSecret(env: WorkerEnv, db: D1DatabaseLike): Promise<string> {
  const envSecret = env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (cachedAutoSecret) {
    return cachedAutoSecret;
  }
  // Auto-provision a cryptographically random secret persisted in D1 app_config if SESSION_SECRET env var isn't configured yet.
  const existing = await db
    .prepare('SELECT value FROM app_config WHERE key = ?')
    .bind('hmac_signing_secret')
    .first<{ value: string }>();
  if (existing?.value && existing.value.length >= 32) {
    cachedAutoSecret = existing.value;
    return existing.value;
  }
  const generated = randomHex(32);
  const now = new Date().toISOString();
  await db
    .prepare(
      'INSERT OR IGNORE INTO app_config (key, value, updated_at) VALUES (?, ?, ?)'
    )
    .bind('hmac_signing_secret', generated, now)
    .run();
  const persisted = await db
    .prepare('SELECT value FROM app_config WHERE key = ?')
    .bind('hmac_signing_secret')
    .first<{ value: string }>();
  cachedAutoSecret = persisted?.value || generated;
  return cachedAutoSecret;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signTicket(
  secret: string,
  payload: Record<string, unknown>,
  ttlSeconds = 300
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const bodyBytes = encoder.encode(JSON.stringify({ ...payload, exp }));
  const bodyB64 = base64UrlEncode(bodyBytes);
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(bodyB64));
  return `${bodyB64}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export async function verifyTicket<T extends Record<string, unknown>>(
  secret: string,
  token: string
): Promise<(T & { exp: number }) | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [bodyB64, sigB64] = parts;
    const sigBytes = base64UrlDecode(sigB64);
    const bodyBytes = base64UrlDecode(bodyB64);
    if (!sigBytes || !bodyBytes) return null;

    const key = await importHmacKey(secret);
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes as BufferSource,
      encoder.encode(bodyB64)
    );
    if (!ok) return null;

    const decoded = JSON.parse(decoder.decode(bodyBytes)) as T & { exp: number };
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}
