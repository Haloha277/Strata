import { auth } from '../lib/firebase';
import type {
  FileAnalyticsPayload,
  FileCategory,
  GlobalDiscoveryResponse,
  GlobalSortOption,
  OwnerPublicationItem,
  PublicationStatus,
  PublicFileDetailsResponse,
  PublicProfilePayload,
  PublicSharePayload,
  SharePermission,
} from '../types/storage';

async function getIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in to perform this action.');
  return user.getIdToken();
}

async function getOptionalIdToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export interface UploadResult {
  storageKey: string;
  size: number;
  mimeType: string;
  fileName: string;
}

const CHUNK_THRESHOLD_BYTES = 2 * 1024 * 1024; // 2 MB
const CHUNK_SIZE_BYTES = 1024 * 1024; // 1 MB

const ticketCache = new Map<string, { ticket: string; expiresAt: number }>();

export async function uploadFileToVault(
  file: File,
  options: {
    onProgress: (uploadedBytes: number, totalBytes: number) => void;
    signal?: AbortSignal;
  }
): Promise<UploadResult> {
  const token = await getIdToken();

  if (file.size <= CHUNK_THRESHOLD_BYTES) {
    return new Promise<UploadResult>((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(new DOMException('Upload cancelled', 'AbortError'));
        return;
      }

      const xhr = new XMLHttpRequest();
      const formData = new FormData();
      formData.append('fileName', file.name);
      formData.append('file', file, file.name);

      const onAbort = () => {
        xhr.abort();
        reject(new DOMException('Upload cancelled', 'AbortError'));
      };

      options.signal?.addEventListener('abort', onAbort, { once: true });

      xhr.open('POST', '/api/upload', true);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);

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
          } catch { /* ignore */ }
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

  // Chunked resumable upload for files > 2 MB
  const initRes = await fetch('/api/upload/init', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      totalSize: file.size,
    }),
    signal: options.signal,
  });

  if (!initRes.ok) {
    const err = (await initRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to initialize upload (${initRes.status})`);
  }

  const { uploadId } = (await initRes.json()) as { uploadId: string };
  let offset = 0;

  try {
    while (offset < file.size) {
      if (options.signal?.aborted) {
        throw new DOMException('Upload cancelled', 'AbortError');
      }
      const end = Math.min(offset + CHUNK_SIZE_BYTES, file.size);
      const slice = file.slice(offset, end);

      let attempt = 0;
      let chunkDone = false;
      while (!chunkDone && attempt < 3) {
        attempt += 1;
        try {
          const freshToken = await getIdToken();
          const chunkRes = await fetch(`/api/upload/chunk/${encodeURIComponent(uploadId)}?offset=${offset}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/octet-stream',
              Authorization: `Bearer ${freshToken}`,
            },
            body: slice,
            signal: options.signal,
          });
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
      options.onProgress(offset, file.size);
    }

    const freshToken = await getIdToken();
    const completeRes = await fetch(`/api/upload/complete/${encodeURIComponent(uploadId)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${freshToken}`,
      },
      signal: options.signal,
    });

    if (!completeRes.ok) {
      const err = (await completeRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Upload finalization failed (${completeRes.status})`);
    }

    return (await completeRes.json()) as UploadResult;
  } catch (err) {
    // Cleanup partial upload on cancel or error
    try {
      const freshToken = await getIdToken();
      await fetch(`/api/upload/cancel/${encodeURIComponent(uploadId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${freshToken}` },
      });
    } catch { /* ignore cleanup errors */ }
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
    const token = await getIdToken();
    const res = await fetch('/api/files/ticket', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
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
  const token = await getIdToken();
  const res = await fetch('/api/files/zip-ticket', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ items, archiveName }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to prepare ZIP archive.');
  }
  const { ticket } = (await res.json()) as { ticket: string };
  triggerDownloadUrl(`/api/files/zip?ticket=${encodeURIComponent(ticket)}`, archiveName);
}

export async function renameBlobMetaOnServer(
  storageKey: string,
  fileName: string,
  category?: FileCategory
): Promise<void> {
  const token = await getIdToken();
  const res = await fetch(`/api/files/${encodeURIComponent(storageKey)}/meta`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ fileName, category }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to rename file on server.');
  }
}

export async function copyBlobOnServer(sourceStorageKey: string, fileName: string): Promise<string> {
  const token = await getIdToken();
  const res = await fetch('/api/files/copy-blob', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ sourceStorageKey, fileName }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to copy file object.');
  }
  const data = (await res.json()) as { storageKey: string };
  return data.storageKey;
}

export async function deleteBlobOnServer(storageKey: string): Promise<void> {
  const token = await getIdToken();
  const res = await fetch(`/api/files/${encodeURIComponent(storageKey)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to remove file from cloud storage.');
  }
}

export async function syncShareToServer(payload: {
  shareToken: string;
  resourceType: 'file' | 'folder' | 'collection';
  resourceId: string;
  title: string;
  permission: SharePermission;
  enabled: boolean;
  expiresAt: string;
  items: Array<{
    fileId: string;
    storageKey: string;
    name: string;
    mimeType: string;
    size: number;
    extension: string;
    category: FileCategory;
  }>;
}): Promise<void> {
  const token = await getIdToken();
  const res = await fetch('/api/shares', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to publish share configuration.');
  }
}

export async function revokeShareOnServer(shareToken: string): Promise<void> {
  const token = await getIdToken();
  await fetch(`/api/shares/${encodeURIComponent(shareToken)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function purgeUserVaultOnServer(): Promise<void> {
  const token = await getIdToken();
  const res = await fetch('/api/account/vault', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to purge cloud vault files.');
  }
}

export async function fetchPublicShare(shareToken: string): Promise<PublicSharePayload> {
  const res = await fetch(`/api/public/share/${encodeURIComponent(shareToken)}`);
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Shared resource unavailable.');
  }
  return (await res.json()) as PublicSharePayload;
}

// ============================================================================
// GLOBAL PUBLIC DISCOVERY, PUBLICATIONS, ANALYTICS, PROFILES & REPORTING
// ============================================================================

export async function syncPublicationOnServer(payload: {
  fileId: string;
  storageKey: string;
  name: string;
  extension: string;
  mimeType: string;
  category: FileCategory;
  size: number;
  description: string;
  publicationStatus: PublicationStatus;
  allowDownload: boolean;
  passwordAction: 'keep' | 'set' | 'remove';
  password?: string;
  publisherDisplayName?: string;
  publisherPhotoURL?: string;
}): Promise<{ publication: OwnerPublicationItem }> {
  const token = await getIdToken();
  const res = await fetch('/api/publications/sync', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to update publication settings.');
  }
  return (await res.json()) as { publication: OwnerPublicationItem };
}

export async function bulkUpdatePublicationsOnServer(payload: {
  items: Array<{
    fileId: string;
    storageKey: string;
    name: string;
    extension: string;
    mimeType: string;
    category: FileCategory;
  }>;
  publicationStatus: PublicationStatus;
  allowDownload?: boolean;
  passwordAction?: 'keep' | 'remove';
  publisherDisplayName?: string;
  publisherPhotoURL?: string;
}): Promise<{ updatedCount: number }> {
  const token = await getIdToken();
  const res = await fetch('/api/publications/bulk-status', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to update publication statuses.');
  }
  return (await res.json()) as { updatedCount: number };
}

export async function fetchMyPublications(): Promise<OwnerPublicationItem[]> {
  const token = await getIdToken();
  const res = await fetch('/api/publications/mine', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to load your publications.');
  }
  const data = (await res.json()) as { items: OwnerPublicationItem[] };
  return data.items || [];
}

export async function fetchFileAnalytics(fileId: string): Promise<FileAnalyticsPayload> {
  const token = await getIdToken();
  const res = await fetch(`/api/publications/${encodeURIComponent(fileId)}/analytics`, {
    headers: { Authorization: `Bearer ${token}` },
  });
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

  const res = await fetch(`/api/global/files?${sp.toString()}`);
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to load Global files.');
  }
  return (await res.json()) as GlobalDiscoveryResponse;
}

export async function fetchGlobalSuggestions(q: string): Promise<string[]> {
  if (!q.trim()) return [];
  const res = await fetch(`/api/global/suggestions?q=${encodeURIComponent(q.trim())}`);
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
  const res = await fetch(`/api/public/files/${encodeURIComponent(fileId)}`, { headers });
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
  const res = await fetch(`/api/public/files/${encodeURIComponent(fileId)}/unlock`, {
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
  const token = await getOptionalIdToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (unlockToken) headers['x-unlock-token'] = unlockToken;
  const res = await fetch(`/api/public/files/${encodeURIComponent(fileId)}/view`, {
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
  const token = await getOptionalIdToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api/public/files/${encodeURIComponent(fileId)}/report`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ reason, details }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Could not submit report.');
  }
  return (await res.json()) as { reported: boolean; reportId: string };
}

export async function updatePublicPublisherProfileOnServer(payload: {
  username: string;
  displayName: string;
  photoURL: string;
  bio: string;
  discoverable: boolean;
}): Promise<{ profile: PublicProfilePayload['profile'] }> {
  const token = await getIdToken();
  const res = await fetch('/api/profiles/public', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to update public profile.');
  }
  return (await res.json()) as { profile: PublicProfilePayload['profile'] };
}

export async function fetchPublicPublisherProfile(identifier: string): Promise<PublicProfilePayload> {
  const token = await getOptionalIdToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api/public/profiles/${encodeURIComponent(identifier)}`, { headers });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Publisher profile unavailable.');
  }
  return (await res.json()) as PublicProfilePayload;
}

