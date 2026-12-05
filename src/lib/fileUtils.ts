import type { FileCategory, FileRecord } from '../types/storage';

export function generateId(prefix = 'id'): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatRelativeOrDate(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatFullDate(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx <= 0 || idx === filename.length - 1) return '';
  return filename.slice(idx + 1).toLowerCase().slice(0, 32);
}

export function sanitizeInputName(name: string, maxLen = 255): string {
  return name.replace(/[\r\n\0<>:"/\\|?*]+/g, '_').trim().slice(0, maxLen) || 'untitled';
}

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'bmp', 'avif', 'ico']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus']);
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz']);
const SOFTWARE_EXTS = new Set([
  'exe', 'msi', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'ipa', 'appimage', 'iso', 'bin', 'dll', 'so', 'dylib',
]);
const CODE_EXTS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'json', 'html', 'css', 'scss', 'sass', 'less',
  'py', 'java', 'go', 'rs', 'c', 'cpp', 'cc', 'h', 'hpp', 'cs', 'rb', 'php', 'swift', 'kt',
  'sh', 'bash', 'zsh', 'ps1', 'yaml', 'yml', 'toml', 'xml', 'sql', 'graphql', 'vue', 'svelte',
]);
const DOC_EXTS = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'rtf', 'odt', 'log', 'ini', 'env',
]);

export function classifyCategory(filename: string, mimeType: string): FileCategory {
  const ext = getExtension(filename);
  const mime = (mimeType || '').toLowerCase();

  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) return 'images';
  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'videos';
  if (mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) return 'audio';
  if (ARCHIVE_EXTS.has(ext) || mime.includes('zip') || mime.includes('archive') || mime.includes('compressed')) {
    return 'archives';
  }
  if (
    SOFTWARE_EXTS.has(ext) ||
    mime.includes('x-msdownload') ||
    mime.includes('android.package-archive') ||
    mime.includes('apple-diskimage')
  ) {
    return 'software';
  }
  if (
    CODE_EXTS.has(ext) ||
    mime.includes('javascript') ||
    mime.includes('typescript') ||
    mime.includes('json') ||
    mime === 'text/html' ||
    mime === 'text/css' ||
    mime === 'text/x-python'
  ) {
    return 'code';
  }
  if (
    DOC_EXTS.has(ext) ||
    mime.startsWith('text/') ||
    mime === 'application/pdf' ||
    mime.includes('xml') ||
    mime.includes('document') ||
    mime.includes('spreadsheet') ||
    mime.includes('presentation')
  ) {
    return 'documents';
  }
  return 'other';
}

export function getPreviewKind(
  file: Pick<FileRecord, 'name' | 'extension' | 'mimeType'>
): 'image' | 'video' | 'audio' | 'pdf' | 'code' | 'zip' | 'unsupported' {
  const ext = (file.extension || getExtension(file.name)).toLowerCase();
  const mime = (file.mimeType || '').toLowerCase();

  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'bmp', 'avif'].includes(ext) || mime.startsWith('image/')) {
    return 'image';
  }
  if (ext === 'pdf' || mime === 'application/pdf') {
    return 'pdf';
  }
  if (['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext) || mime.startsWith('video/')) {
    return 'video';
  }
  if (['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'].includes(ext) || mime.startsWith('audio/')) {
    return 'audio';
  }
  if (ext === 'zip' || mime === 'application/zip' || mime === 'application/x-zip-compressed') {
    return 'zip';
  }
  if (
    CODE_EXTS.has(ext) ||
    ['txt', 'md', 'csv', 'log', 'ini', 'conf', 'svg', 'xml'].includes(ext) ||
    mime.startsWith('text/') ||
    mime.includes('json') ||
    mime.includes('xml') ||
    mime.includes('javascript')
  ) {
    return 'code';
  }
  return 'unsupported';
}

export function getShareUrl(shareToken: string): string {
  return `${window.location.origin}/s/${shareToken}`;
}

export function getFileInfoUrl(id: string): string {
  return `${window.location.origin}/file/${encodeURIComponent(id)}`;
}

export function getDirectDownloadUrl(id: string): string {
  return `${window.location.origin}/download/${encodeURIComponent(id)}`;
}

export function getPublicFileUrl(fileId: string): string {
  return `${window.location.origin}/f/${fileId}`;
}

export function getPublisherProfileUrl(identifier: string): string {
  return `${window.location.origin}/u/${encodeURIComponent(identifier)}`;
}

export function isImageThumbnailSupported(file: Pick<FileRecord, 'extension' | 'mimeType'>): boolean {
  const ext = file.extension.toLowerCase();
  return (
    ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'avif'].includes(ext) ||
    file.mimeType.startsWith('image/')
  );
}

export function formatCategoryLabel(category: FileCategory): string {
  const labels: Record<FileCategory, string> = {
    documents: 'Documents',
    images: 'Images',
    videos: 'Videos',
    audio: 'Audio',
    archives: 'Archives',
    software: 'Software',
    code: 'Code',
    other: 'Other',
  };
  return labels[category] || 'Other';
}
