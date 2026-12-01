import type {
  FileAnalyticsPayload,
  FileCategory,
  FileRecord,
  GlobalDiscoveryResponse,
  GlobalSortOption,
  OwnerPublicationItem,
  PublicFileDetailsResponse,
  PublicProfilePayload,
  PublicSharePayload,
} from '../types/storage';
import { apiFetch, getCsrfToken } from './vaultApi';

export interface UploadResult {
  storageKey: string;
  size: number;
  mimeType: string;
  fileName: string;
  file?: FileRecord;
}

// Direct upload <= 10 MiB; > 10 MiB uses R2 multipart upload with mandatory >= 5 MiB non-final parts
const DIRECT_UPLOAD_THRESHOLD_BYTES = 10 * 1024 * 1024; // 10 MiB
const R2_CHUNK_SIZE_BYTES = 5 * 1024 * 1024; // 5 MiB (Cloudflare R2 minimum part size)

const ticketCache = new Map<string, { ticket: string; expiresAt: number }>();

export async function uploadFileToVault(
  file: File,
  options: {
    folderId?: string;
    onProgress: (uploadedBytes: number, totalBytes: number) => void;
    signal?: AbortSignal;
  }
): Promise<UploadResult> {
  const csrfToken = getCsrfToken();
  const folderId = options.folderId || 'root';

  if (file.size <= DIRECT_UPLOAD_THRESHOLD_BYTES) {
    return new Promise<UploadResult>((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(new DOMException('Upload cancelled', 'AbortError'));
        return;
      }

      const xhr = new XMLHttpRequest();
      const formData = new FormData();
      formData.append('fileName', file.name);
      formData.append('folderId', folderId);
      formData.append('file', file, file.name);

      const onAbort = () => {
        xhr.abort();
        reject(new DOMException('Upload cancelled', 'AbortError'));
      };

      options.signal?.addEventListener('abort', onAbort, { once: true });

      xhr.open('POST', '/api/upload', true);
      xhr.withCredentials = true;
      if (csrfToken) {
        xhr.setRequestHeader('X-CSRF-Token', csrfToken);
      }

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable) {
          options.onProgress(evt.loaded, evt.total);
        }
      };

      xhr.onload = () => {
        options.signal?.removeEventListener('abort', onAbort);
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const data = JSON.parse(xhr.responseText) as UploadResult;
            options.onProgress(file.size, file.size);
            resolve(data);
          } catch {
            reject(new Error('Invalid upload response from server.'));
          }
        } else {
          let message = `Upload failed (${xhr.status})`;
          try {
            const errJson = JSON.parse(xhr.responseText) as { error?: string };
            if (errJson.error) message = errJson.error;
          } catch {
            // ignore
          }
          reject(new Error(message));
        }
      };

      xhr.onerror = () => {
        options.signal?.removeEventListener('abort', onAbort);
        reject(new Error('Network error occurred while uploading file.'));
      };

      xhr.send(formData);
    });
  }

  // R2 Multipart Chunked Upload (> 10 MiB up to 500 MiB free-tier single-file limit)
  const initRes = await apiFetch('/api/upload/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      totalSize: file.size,
      folderId,
    }),
    signal: options.signal,
  });

  if (!initRes.ok) {
    const err = (await initRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to initialize upload (${initRes.status})`);
  }

  const { uploadId } = (await initRes.json()) as { uploadId: string };
  let offset = 0;
  let partNumber = 1;

  try {
    while (offset < file.size) {
      if (options.signal?.aborted) {
        throw new DOMException('Upload cancelled', 'AbortError');
      }
      const end = Math.min(offset + R2_CHUNK_SIZE_BYTES, file.size);
      const slice = file.slice(offset, end);

      let attempt = 0;
      let chunkDone = false;
      while (!chunkDone && attempt < 3) {
        attempt += 1;
        try {
          const chunkRes = await apiFetch(
            `/api/upload/chunk/${encodeURIComponent(uploadId)}?partNumber=${partNumber}`,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/octet-stream' },
              body: slice,
              signal: options.signal,
            }
          );
          if (!chunkRes.ok) {
            const err = (await chunkRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(err.error || `Chunk upload failed (${chunkRes.status})`);
          }
          chunkDone = true;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          if (attempt >= 3) throw err;
          await new Promise((r) => setTimeout(r, 400 * attempt));
        }
      }

      offset = end;
      partNumber += 1;
      options.onProgress(offset, file.size);
    }

    const completeRes = await apiFetch(`/api/upload/complete/${encodeURIComponent(uploadId)}`, {
      method: 'POST',
      signal: options.signal,
    });

    if (!completeRes.ok) {
      const err = (await completeRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Upload finalization failed (${completeRes.status})`);
    }

    return (await completeRes.json()) as UploadResult;
  } catch (err) {
    await apiFetch(`/api/upload/cancel/${encodeURIComponent(uploadId)}`, {
      method: 'DELETE',
    }).catch(() => undefined);
    throw err;
  }
}

export async function getSignedStreamUrl(
  storageKey: string,
  fileName: string,
  mimeType: string,
  download = false
): Promise<string> {
  const cacheKey = `${storageKey}:${fileName}`;
  const cached = ticketCache.get(cacheKey);
  let ticket = '';

  if (cached && cached.expiresAt > Date.now() + 15_000) {
    ticket = cached.ticket;
  } else {
    const res = await apiFetch('/api/files/ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storageKey, fileName, mimeType }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || 'Could not authorize file stream.');
    }
    const data = (await res.json()) as { ticket: string };
    ticket = data.ticket;
    ticketCache.set(cacheKey, { ticket, expiresAt: Date.now() + 240_000 });
  }

  return `/api/files/stream?ticket=${encodeURIComponent(ticket)}${download ? '&download=1' : ''}`;
}

export function triggerDownloadUrl(url: string, filename?: string): void {
  const link = document.createElement('a');
  link.href = url;
  if (filename) link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function downloadSingleFile(
  storageKey: string,
  fileName: string,
  mimeType: string
): Promise<void> {
  const url = await getSignedStreamUrl(storageKey, fileName, mimeType, true);
  triggerDownloadUrl(url, fileName);
}

export async function downloadZipArchive(
  items: Array<{ storageKey: string; name: string }>,
  archiveName: string
): Promise<void> {
  const res = await apiFetch('/api/files/zip-ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items, archiveName }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to prepare ZIP archive.');
  }
  const { ticket } = (await res.json()) as { ticket: string };
  triggerDownloadUrl(`/api/files/zip?ticket=${encodeURIComponent(ticket)}`, archiveName);
}

export async function fetchPublicShare(shareToken: string): Promise<PublicSharePayload> {
  const res = await apiFetch(`/api/public/share/${encodeURIComponent(shareToken)}`, { method: 'GET' });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Shared resource unavailable.');
  }
  return (await res.json()) as PublicSharePayload;
}

// ============================================================================
// GLOBAL PUBLIC DISCOVERY, PUBLICATIONS, ANALYTICS, PROFILES & REPORTING
// ============================================================================

export async function fetchMyPublications(): Promise<OwnerPublicationItem[]> {
  const res = await apiFetch('/api/publications/mine', { method: 'GET' });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to load your publications.');
  }
  const data = (await res.json()) as { items: OwnerPublicationItem[] };
  return data.items || [];
}

export async function fetchFileAnalytics(fileId: string): Promise<FileAnalyticsPayload> {
  const res = await apiFetch(`/api/publications/${encodeURIComponent(fileId)}/analytics`, { method: 'GET' });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to load file analytics.');
  }
  return (await res.json()) as FileAnalyticsPayload;
}

export async function fetchGlobalDiscovery(params: {
  q?: string;
  category?: FileCategory | 'all';
  sort?: GlobalSortOption;
  page?: number;
  limit?: number;
  includeDiscovery?: boolean;
}): Promise<GlobalDiscoveryResponse> {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.category && params.category !== 'all') sp.set('category', params.category);
  if (params.sort) sp.set('sort', params.sort);
  if (params.page) sp.set('page', String(params.page));
  if (params.limit) sp.set('limit', String(params.limit));
  if (params.includeDiscovery) sp.set('includeDiscovery', '1');

  const res = await apiFetch(`/api/global/files?${sp.toString()}`, { method: 'GET' });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to load Global files.');
  }
  return (await res.json()) as GlobalDiscoveryResponse;
}

export async function fetchGlobalSuggestions(q: string): Promise<string[]> {
  if (!q.trim()) return [];
  const res = await apiFetch(`/api/global/suggestions?q=${encodeURIComponent(q.trim())}`, { method: 'GET' });
  if (!res.ok) return [];
  const data = (await res.json()) as { suggestions?: string[] };
  return data.suggestions || [];
}

export async function fetchPublicFileDetails(
  fileId: string,
  unlockToken?: string | null
): Promise<PublicFileDetailsResponse> {
  const headers: Record<string, string> = {};
  if (unlockToken) headers['x-unlock-token'] = unlockToken;
  const res = await apiFetch(`/api/public/files/${encodeURIComponent(fileId)}`, {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'File unavailable or private.');
  }
  return (await res.json()) as PublicFileDetailsResponse;
}

export async function unlockProtectedPublicFile(
  fileId: string,
  password: string
): Promise<{ unlocked: boolean; unlockToken: string; streamUrl: string; downloadUrl: string | null }> {
  const res = await apiFetch(`/api/public/files/${encodeURIComponent(fileId)}/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Invalid password.');
  }
  return (await res.json()) as {
    unlocked: boolean;
    unlockToken: string;
    streamUrl: string;
    downloadUrl: string | null;
  };
}

export async function recordPublicFileView(
  fileId: string,
  unlockToken?: string | null
): Promise<{ viewCount: number; downloadCount: number } | null> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (unlockToken) headers['x-unlock-token'] = unlockToken;
  const res = await apiFetch(`/api/public/files/${encodeURIComponent(fileId)}/view`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ unlockToken: unlockToken || '' }),
  });
  if (!res.ok) return null;
  return (await res.json()) as { viewCount: number; downloadCount: number };
}

export async function reportPublicFile(
  fileId: string,
  reason: string,
  details: string
): Promise<{ reported: boolean; reportId: string }> {
  const res = await apiFetch(`/api/public/files/${encodeURIComponent(fileId)}/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason, details }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Could not submit report.');
  }
  return (await res.json()) as { reported: boolean; reportId: string };
}

export async function fetchPublicPublisherProfile(identifier: string): Promise<PublicProfilePayload> {
  const res = await apiFetch(`/api/public/profiles/${encodeURIComponent(identifier)}`, {
    method: 'GET',
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Publisher profile unavailable.');
  }
  return (await res.json()) as PublicProfilePayload;
}
