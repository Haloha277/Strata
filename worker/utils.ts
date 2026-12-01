import type { FileCategoryType } from './types';

export const VALID_CATEGORIES = new Set<FileCategoryType>([
  'images',
  'videos',
  'documents',
  'audio',
  'archives',
  'software',
  'code',
  'other',
]);

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._-]{1,160}$/.test(value);
}

export function sanitizeFileName(name: string, maxLength = 255): string {
  const base = String(name || 'file').split(/[\\/]/).pop() || 'file';
  const cleaned = base.replace(/[\r\n\0<>:"/\\|?*]+/g, '_').trim();
  return (cleaned || 'untitled').slice(0, maxLength);
}

export function sanitizeDisplayName(name: string, maxLength = 100): string {
  const cleaned = String(name || '').replace(/[\r\n\0]+/g, ' ').trim();
  return (cleaned || 'Vault User').slice(0, maxLength);
}

export function normalizeUsername(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 32);
}

export function getExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0 || dot >= filename.length - 1) return '';
  return filename.slice(dot + 1).toLowerCase().slice(0, 32);
}

export function classifyCategory(filename: string, mimeType = ''): FileCategoryType {
  const ext = getExtension(filename);
  const mime = mimeType.toLowerCase();

  if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'heic'].includes(ext)) {
    return 'images';
  }
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'flv'].includes(ext)) {
    return 'videos';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a', 'opus'].includes(ext)) {
    return 'audio';
  }
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz'].includes(ext) || mime.includes('zip') || mime.includes('compressed')) {
    return 'archives';
  }
  if (['exe', 'msi', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'appimage', 'iso', 'bin'].includes(ext)) {
    return 'software';
  }
  if (
    [
      'js', 'jsx', 'ts', 'tsx', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'h', 'hpp',
      'cs', 'rb', 'php', 'swift', 'kt', 'html', 'css', 'scss', 'json', 'yaml', 'yml',
      'xml', 'sh', 'bash', 'sql', 'toml', 'ini', 'env',
    ].includes(ext)
  ) {
    return 'code';
  }
  if (
    mime.includes('pdf') ||
    mime.startsWith('text/') ||
    ['pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'csv', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods'].includes(ext)
  ) {
    return 'documents';
  }
  return 'other';
}

export function isImagePreviewable(mimeType: string, extension: string): boolean {
  const ext = extension.toLowerCase();
  return (
    ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'avif'].includes(ext) ||
    (mimeType || '').toLowerCase().startsWith('image/')
  );
}

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim().slice(0, 64);
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim().slice(0, 64);
  return 'local';
}

export function isHttpsRequest(request: Request): boolean {
  try {
    const url = new URL(request.url);
    if (url.protocol === 'https:') return true;
  } catch {
    // ignore
  }
  const forwardedProto = request.headers.get('x-forwarded-proto');
  return forwardedProto?.split(',')[0]?.trim().toLowerCase() === 'https';
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(data), { status, headers });
}

export function errorResponse(
  message: string,
  status = 400,
  extra?: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): Response {
  return jsonResponse({ error: message, ...(extra || {}) }, status, extraHeaders);
}

export function buildR2Key(ownerId: string, storageKey: string): string {
  return `users/${ownerId}/${storageKey}`;
}

export function parseHttpRange(
  rangeHeader: string | null,
  totalSize: number
): { invalid: true } | { invalid: false; start: number; end: number } | null {
  if (!rangeHeader || totalSize <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return { invalid: true };
  const start = match[1] ? parseInt(match[1], 10) : 0;
  const end = match[2] ? Math.min(parseInt(match[2], 10), totalSize - 1) : totalSize - 1;
  if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
    return { invalid: true };
  }
  return { invalid: false, start, end };
}
