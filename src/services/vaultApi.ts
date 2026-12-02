import { sanitizeInputName } from '../lib/fileUtils';
import type {
  FileCategory,
  FileRecord,
  FolderRecord,
  LanguageCode,
  PublicationStatus,
  ShareLinkRecord,
  SharePermission,
  ThemeMode,
  UserProfile,
} from '../types/storage';

export const DEFAULT_FREE_QUOTA_BYTES = 9 * 1024 * 1024 * 1024; // 9 GiB

export interface GlobalQuotaInfo {
  usedBytes: number;
  reservedBytes: number;
  remainingBytes: number;
  limitBytes: number;
}

// Held strictly in JS module memory (never localStorage) for CSRF defense
let inMemoryCsrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token || null;
}

export function getCsrfToken(): string | null {
  return inMemoryCsrfToken;
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (inMemoryCsrfToken && method !== 'GET' && method !== 'HEAD') {
    headers.set('X-CSRF-Token', inMemoryCsrfToken);
  }
  return fetch(input, {
    ...init,
    credentials: 'same-origin',
    headers,
  });
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // ignore JSON parse failure
  }
  return `${fallback} (${res.status})`;
}

// =========================================================================
// AUTHENTICATION & SESSION
// =========================================================================

export interface AuthSessionResult {
  user: UserProfile | null;
  csrfToken: string | null;
  quota?: GlobalQuotaInfo;
}

export async function fetchCurrentSession(): Promise<AuthSessionResult> {
  const res = await apiFetch('/api/auth/me', { method: 'GET' });
  if (!res.ok) {
    setCsrfToken(null);
    return { user: null, csrfToken: null };
  }
  const data = (await res.json()) as AuthSessionResult;
  setCsrfToken(data.csrfToken || null);
  return data;
}

export async function registerAccount(params: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{ user: UserProfile; csrfToken: string; quota?: GlobalQuotaInfo }> {
  const res = await apiFetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Registration failed'));
  }
  const data = (await res.json()) as { user: UserProfile; csrfToken: string; quota?: GlobalQuotaInfo };
  setCsrfToken(data.csrfToken);
  return data;
}

export async function loginAccount(params: {
  email: string;
  password: string;
}): Promise<{ user: UserProfile; csrfToken: string; quota?: GlobalQuotaInfo }> {
  const res = await apiFetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Sign in failed'));
  }
  const data = (await res.json()) as { user: UserProfile; csrfToken: string; quota?: GlobalQuotaInfo };
  setCsrfToken(data.csrfToken);
  return data;
}

export async function logoutAccount(): Promise<void> {
  await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  setCsrfToken(null);
}

export async function getGoogleAuthUrl(): Promise<{ url: string; callbackUrl: string }> {
  const originParam = encodeURIComponent(window.location.origin);
  const res = await apiFetch(`/api/auth/google/url?origin=${originParam}`, { method: 'GET' });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Google Sign-In is unavailable'));
  }
  return (await res.json()) as { url: string; callbackUrl: string };
}

export async function claimGoogleAuth(
  claimToken: string
): Promise<{ user: UserProfile; csrfToken: string; quota?: GlobalQuotaInfo }> {
  const res = await apiFetch('/api/auth/google/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ claimToken }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Failed to complete Google sign-in'));
  }
  const data = (await res.json()) as { user: UserProfile; csrfToken: string; quota?: GlobalQuotaInfo };
  setCsrfToken(data.csrfToken);
  return data;
}

export async function updateUserProfileInfo(
  _uid: string,
  displayName: string,
  photoURL: string
): Promise<UserProfile> {
  const res = await apiFetch('/api/auth/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      displayName: sanitizeInputName(displayName, 100),
      photoURL: photoURL.slice(0, 1024),
    }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to update profile'));
  const data = (await res.json()) as { user: UserProfile };
  return data.user;
}

export async function updateUserPublicProfileSettings(params: {
  uid: string;
  displayName: string;
  username: string;
  bio: string;
  photoURL: string;
  publicProfileEnabled: boolean;
}): Promise<{ username: string; displayName: string; bio: string; discoverable: boolean }> {
  const res = await apiFetch('/api/profiles/public', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: params.username,
      displayName: sanitizeInputName(params.displayName, 100),
      photoURL: params.photoURL,
      bio: params.bio,
      discoverable: params.publicProfileEnabled,
    }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to update public profile'));
  const data = (await res.json()) as {
    profile: { username: string; displayName: string; bio?: string; discoverable: boolean };
  };
  return {
    username: data.profile.username,
    displayName: data.profile.displayName,
    bio: data.profile.bio || '',
    discoverable: data.profile.discoverable,
  };
}

export async function updateUserPreferences(
  _uid: string,
  theme: ThemeMode,
  language: LanguageCode
): Promise<void> {
  const res = await apiFetch('/api/auth/preferences', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme, language }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to save preferences'));
}

export async function deleteAccountDataAndVault(): Promise<void> {
  const res = await apiFetch('/api/auth/account', { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to delete account'));
  setCsrfToken(null);
}

// =========================================================================
// VAULT STATE, FOLDERS, FILES & SHARES
// =========================================================================

export interface VaultStatePayload {
  profile: UserProfile;
  folders: FolderRecord[];
  files: FileRecord[];
  shares: ShareLinkRecord[];
  quota: GlobalQuotaInfo;
}

export async function fetchVaultState(): Promise<VaultStatePayload> {
  const res = await apiFetch('/api/vault/state', { method: 'GET' });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to load vault state'));
  return (await res.json()) as VaultStatePayload;
}

export async function createFolderRecord(
  _ownerId: string,
  name: string,
  parentId = 'root',
  color = '#2563EB'
): Promise<FolderRecord> {
  const res = await apiFetch('/api/folders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: sanitizeInputName(name, 200),
      parentId: parentId || 'root',
      color: color.slice(0, 32),
    }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to create folder'));
  const data = (await res.json()) as { folder: FolderRecord };
  return data.folder;
}

export async function renameFolderRecord(
  folderId: string,
  name: string,
  color?: string,
  existingColor = '#2563EB'
): Promise<void> {
  const res = await apiFetch(`/api/folders/${encodeURIComponent(folderId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: sanitizeInputName(name, 200),
      color: (color || existingColor).slice(0, 32),
    }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to rename folder'));
}

export async function moveFolderRecord(folderId: string, targetParentId: string): Promise<void> {
  const res = await apiFetch(`/api/folders/${encodeURIComponent(folderId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parentId: targetParentId }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to move folder'));
}

export async function copyFolderCascade(
  _ownerId: string,
  sourceFolder: FolderRecord,
  targetParentId: string
): Promise<void> {
  const res = await apiFetch(`/api/folders/${encodeURIComponent(sourceFolder.id)}/copy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetParentId }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to copy folder'));
}

export async function deleteFolderCascade(folder: FolderRecord): Promise<void> {
  const res = await apiFetch(`/api/folders/${encodeURIComponent(folder.id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to delete folder'));
}

export async function renameFileRecord(file: FileRecord, newName: string): Promise<void> {
  const res = await apiFetch(`/api/files/${encodeURIComponent(file.storageKey)}/meta`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: sanitizeInputName(newName, 255) }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to rename file'));
}

export async function moveFilesBatch(fileIds: string[], targetFolderId: string): Promise<void> {
  const res = await apiFetch('/api/files/bulk-move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileIds, targetFolderId }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to move files'));
}

export async function copyFilesBatch(
  _ownerId: string,
  files: FileRecord[],
  targetFolderId: string
): Promise<void> {
  const res = await apiFetch('/api/files/bulk-copy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileIds: files.map((f) => f.id), targetFolderId }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to copy files'));
}

export async function toggleFavoriteFilesBatch(files: FileRecord[], isFavorite: boolean): Promise<void> {
  const res = await apiFetch('/api/files/bulk-favorite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileIds: files.map((f) => f.id), isFavorite }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to update favorites'));
}

export async function touchFileLastAccessed(fileId: string): Promise<void> {
  await apiFetch(`/api/files/${encodeURIComponent(fileId)}/touch`, { method: 'POST' }).catch(() => undefined);
}

export async function deleteFilesBatch(files: FileRecord[]): Promise<void> {
  for (const file of files) {
    const res = await apiFetch(`/api/files/${encodeURIComponent(file.storageKey)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, `Failed to delete ${file.name}`));
  }
}

export async function updateFilePublicationSettings(params: {
  file: FileRecord;
  name?: string;
  description: string;
  category: FileCategory;
  publicationStatus: PublicationStatus;
  allowDownload: boolean;
  passwordAction: 'keep' | 'set' | 'remove';
  password?: string;
  publisherDisplayName?: string;
  publisherPhotoURL?: string;
}): Promise<void> {
  const res = await apiFetch('/api/publications/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileId: params.file.id,
      storageKey: params.file.storageKey,
      name: params.name ? sanitizeInputName(params.name, 255) : params.file.name,
      extension: params.file.extension,
      mimeType: params.file.mimeType,
      category: params.category,
      size: params.file.size,
      description: params.description.slice(0, 2000),
      publicationStatus: params.publicationStatus,
      allowDownload: params.allowDownload,
      passwordAction: params.passwordAction,
      password: params.password,
    }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to save publication settings'));
}

export async function bulkUpdateFilePublicationStatus(params: {
  files: FileRecord[];
  publicationStatus: PublicationStatus;
  allowDownload?: boolean;
  passwordAction?: 'keep' | 'remove';
  publisherDisplayName?: string;
  publisherPhotoURL?: string;
}): Promise<void> {
  if (params.files.length === 0) return;
  const res = await apiFetch('/api/publications/bulk-status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: params.files.map((f) => ({ fileId: f.id, storageKey: f.storageKey })),
      publicationStatus: params.publicationStatus,
      allowDownload: params.allowDownload,
      passwordAction: params.passwordAction,
    }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to update publication statuses'));
}

export async function createOrUpdateShareLink(params: {
  ownerId: string;
  existingToken?: string;
  resourceType: 'file' | 'folder' | 'collection';
  resourceId: string;
  title: string;
  permission: SharePermission;
  enabled: boolean;
  expiresAt: string;
  files: FileRecord[];
}): Promise<string> {
  const res = await apiFetch('/api/shares', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      shareToken: params.existingToken,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      title: sanitizeInputName(params.title, 255),
      permission: params.permission,
      enabled: params.enabled,
      expiresAt: params.expiresAt,
      items: params.files.map((f) => ({
        fileId: f.id,
        storageKey: f.storageKey,
        name: f.name,
        mimeType: f.mimeType,
        size: f.size,
        extension: f.extension,
        category: f.category,
      })),
    }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to save share link'));
  const data = (await res.json()) as { shareToken: string };
  return data.shareToken;
}

export async function revokeAndDeleteShare(share: ShareLinkRecord): Promise<void> {
  const res = await apiFetch(`/api/shares/${encodeURIComponent(share.shareToken)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to revoke share link'));
}
