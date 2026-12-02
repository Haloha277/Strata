import { zipSync } from 'fflate';
import {
  Bytes,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { classifyCategory, generateId, getExtension, sanitizeInputName } from '../lib/fileUtils';
import type {
  FileAnalyticsPayload,
  FileCategory,
  FileRecord,
  GlobalDiscoveryResponse,
  GlobalSortOption,
  OwnerPublicationItem,
  PublicFileCard,
  PublicFileDetailsResponse,
  PublicProfilePayload,
  PublicPublisherSummary,
  PublicSharePayload,
} from '../types/storage';
import { hashPublicationPassword, mapFileDoc, toIsoString } from './vaultApi';

export interface UploadResult {
  storageKey: string;
  size: number;
  mimeType: string;
  fileName: string;
  file?: FileRecord;
}

const FIRESTORE_CHUNK_SIZE_BYTES = 450 * 1024; // 450 KiB (safely below Firestore 1 MiB document ceiling)
const MAX_FREE_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MiB per file
const MAX_ZIP_FILES = 50;
const MAX_ZIP_TOTAL_BYTES = 35 * 1024 * 1024;

const blobUrlCache = new Map<string, string>();
const unlockedFileSessionTokens = new Map<string, string>();

async function readFileBytesFromFirestore(fileId: string): Promise<Uint8Array> {
  if (!fileId || fileId.startsWith('blob_')) {
    throw new Error('Preview and download are unavailable because this legacy file has no Firestore cloud chunks. You can delete and re-upload it.');
  }

  let fileSnap;
  try {
    fileSnap = await getDoc(doc(db, 'files', fileId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `files/${fileId}`);
  }

  if (!fileSnap.exists()) {
    throw new Error('File no longer exists or is unavailable.');
  }

  const fileMeta = fileSnap.exists() ? (fileSnap.data() as Record<string, unknown>) : null;
  const declaredChunkCount = Number(fileMeta?.chunkCount || 0);

  let ordered: Array<{ index: number; bytes: Uint8Array }> = [];

  if (declaredChunkCount > 0) {
    const chunkSnaps = await Promise.all(
      Array.from({ length: declaredChunkCount }, (_, i) => {
        const chunkDocId = `chk_${String(i).padStart(4, '0')}`;
        return getDoc(doc(db, 'files', fileId, 'chunks', chunkDocId)).catch((err) =>
          handleFirestoreError(err, OperationType.GET, `files/${fileId}/chunks/${chunkDocId}`)
        );
      })
    );

    ordered = chunkSnaps
      .filter((s) => s.exists())
      .map((s) => {
        const raw = s.data() as { index?: number; data?: Bytes | Uint8Array };
        const bytes =
          raw.data && typeof (raw.data as Bytes).toUint8Array === 'function'
            ? (raw.data as Bytes).toUint8Array()
            : raw.data instanceof Uint8Array
            ? raw.data
            : new Uint8Array(0);
        return { index: Number(raw.index || 0), bytes };
      })
      .sort((a, b) => a.index - b.index);
  } else if (String(fileMeta?.storageKey || '').startsWith('blob_')) {
    ordered = [];
  } else {
    let chunksSnap = null;
    try {
      chunksSnap = await getDocs(collection(db, 'files', fileId, 'chunks'));
    } catch {
      chunksSnap = null;
    }

    if (chunksSnap) {
      ordered = chunksSnap.docs
        .map((d) => {
          const raw = d.data() as { index?: number; data?: Bytes | Uint8Array };
          const bytes =
            raw.data && typeof (raw.data as Bytes).toUint8Array === 'function'
              ? (raw.data as Bytes).toUint8Array()
              : raw.data instanceof Uint8Array
              ? raw.data
              : new Uint8Array(0);
          return { index: Number(raw.index || 0), bytes };
        })
        .sort((a, b) => a.index - b.index);
    }
  }

  const declaredSize = Number(fileMeta?.size || 0);
  if (ordered.length === 0 && declaredSize > 0) {
    throw new Error('File content is not stored in Firestore chunks for this legacy item.');
  }

  let totalLen = 0;
  for (const c of ordered) totalLen += c.bytes.length;
  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of ordered) {
    combined.set(c.bytes, offset);
    offset += c.bytes.length;
  }
  return combined;
}

async function getBlobUrlForFile(fileId: string, mimeType: string): Promise<string> {
  const cached = blobUrlCache.get(fileId);
  if (cached) return cached;

  const bytes = await readFileBytesFromFirestore(fileId);
  const safeBytes = new Uint8Array(bytes.byteLength);
  safeBytes.set(bytes);
  const blob = new Blob([safeBytes], { type: mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(fileId, url);
  return url;
}

export async function uploadFileToVault(
  file: File,
  options: {
    folderId?: string;
    onProgress: (uploadedBytes: number, totalBytes: number) => void;
    signal?: AbortSignal;
  }
): Promise<UploadResult> {
  const current = auth.currentUser;
  if (!current) {
    throw new Error('Authentication required. Please sign in with Google.');
  }
  if (file.size > MAX_FREE_FILE_SIZE_BYTES) {
    throw new Error('File exceeds the 10 MB per-file free-tier limit.');
  }
  if (options.signal?.aborted) {
    throw new DOMException('Upload cancelled', 'AbortError');
  }

  const fileId = generateId('fil');
  const cleanName = sanitizeInputName(file.name, 255);
  const ext = getExtension(cleanName);
  const mimeType = (file.type || 'application/octet-stream').slice(0, 160);
  const category = classifyCategory(cleanName, mimeType);
  const folderId = options.folderId || 'root';

  const arrayBuffer = await file.arrayBuffer();
  const fullBytes = new Uint8Array(arrayBuffer);
  const chunkCount = Math.max(1, Math.ceil(fullBytes.length / FIRESTORE_CHUNK_SIZE_BYTES));

  let publisherDisplayName = current.displayName || 'Vault User';
  let publisherUsername = '';
  let publisherPhotoURL = current.photoURL || '';
  try {
    const userSnap = await getDoc(doc(db, 'users', current.uid));
    if (userSnap.exists()) {
      const u = userSnap.data();
      publisherDisplayName = String(u.displayName || publisherDisplayName);
      publisherUsername = String(u.username || '');
      publisherPhotoURL = String(u.photoURL || publisherPhotoURL);
    }
  } catch {
    // ignore fallback
  }

  const nowIso = new Date().toISOString();

  try {
    await setDoc(doc(db, 'files', fileId), {
      id: fileId,
      ownerId: current.uid,
      folderId,
      name: cleanName,
      extension: ext,
      mimeType,
      category,
      size: fullBytes.length,
      storageKey: fileId,
      chunkCount,
      isFavorite: false,
      isShared: false,
      shareToken: '',
      description: '',
      publicationStatus: 'private',
      passwordProtected: false,
      allowDownload: true,
      publishedAt: '',
      viewCount: 0,
      downloadCount: 0,
      publisherDisplayName: publisherDisplayName.slice(0, 100),
      publisherUsername: publisherUsername.slice(0, 40),
      publisherPhotoURL: publisherPhotoURL.slice(0, 1024),
      lastAccessedAt: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `files/${fileId}`);
  }

  try {
    for (let i = 0; i < chunkCount; i += 1) {
      if (options.signal?.aborted) {
        throw new DOMException('Upload cancelled', 'AbortError');
      }
      const start = i * FIRESTORE_CHUNK_SIZE_BYTES;
      const end = Math.min(fullBytes.length, start + FIRESTORE_CHUNK_SIZE_BYTES);
      const slice = fullBytes.subarray(start, end);
      const chunkDocId = `chk_${String(i).padStart(4, '0')}`;

      await setDoc(doc(db, 'files', fileId, 'chunks', chunkDocId), {
        ownerId: current.uid,
        index: i,
        data: Bytes.fromUint8Array(slice),
      });

      options.onProgress(end, Math.max(1, fullBytes.length));
    }
  } catch (err) {
    // Roll back partial file on failure/abort
    await deleteDoc(doc(db, 'files', fileId)).catch(() => undefined);
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    handleFirestoreError(err, OperationType.CREATE, `files/${fileId}/chunks`);
  }

  options.onProgress(file.size, file.size);

  return {
    storageKey: fileId,
    size: fullBytes.length,
    mimeType,
    fileName: cleanName,
    file: {
      id: fileId,
      ownerId: current.uid,
      folderId,
      name: cleanName,
      extension: ext,
      mimeType,
      category,
      size: fullBytes.length,
      storageKey: fileId,
      isFavorite: false,
      isShared: false,
      shareToken: '',
      description: '',
      publicationStatus: 'private',
      passwordProtected: false,
      allowDownload: true,
      publishedAt: '',
      lastAccessedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  };
}

export async function getSignedStreamUrl(
  storageKey: string,
  _fileName: string,
  mimeType: string,
  _download = false
): Promise<string> {
  return getBlobUrlForFile(storageKey, mimeType);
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
  const url = await getBlobUrlForFile(storageKey, mimeType);
  triggerDownloadUrl(url, fileName);
}

export async function downloadZipArchive(
  items: Array<{ storageKey: string; name: string }>,
  archiveName: string
): Promise<void> {
  if (items.length === 0) throw new Error('No files selected.');
  if (items.length > MAX_ZIP_FILES) {
    throw new Error(`ZIP archive is limited to ${MAX_ZIP_FILES} files at once.`);
  }

  const zipInput: Record<string, Uint8Array> = {};
  const usedNames = new Map<string, number>();
  let totalBytes = 0;

  for (const item of items) {
    const bytes = await readFileBytesFromFirestore(item.storageKey);
    totalBytes += bytes.length;
    if (totalBytes > MAX_ZIP_TOTAL_BYTES) {
      throw new Error('Selected files exceed the 35 MB ZIP archive ceiling.');
    }

    let entryName = sanitizeInputName(item.name, 180);
    const seenCount = usedNames.get(entryName) || 0;
    usedNames.set(entryName, seenCount + 1);
    if (seenCount > 0) {
      entryName = `${seenCount + 1}_${entryName}`;
    }
    zipInput[entryName] = bytes;
  }

  const zipped = zipSync(zipInput, { level: 0 });
  const zipBytes = new Uint8Array(zipped.byteLength);
  zipBytes.set(zipped);
  const blobUrl = URL.createObjectURL(new Blob([zipBytes], { type: 'application/zip' }));
  triggerDownloadUrl(blobUrl, archiveName.endsWith('.zip') ? archiveName : `${archiveName}.zip`);
}

export async function fetchPublicShare(shareToken: string): Promise<PublicSharePayload> {
  let snap;
  try {
    snap = await getDoc(doc(db, 'shares', shareToken));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `shares/${shareToken}`);
  }

  if (!snap.exists()) {
    throw new Error('Share link does not exist or has been revoked.');
  }

  const data = snap.data() as Record<string, unknown>;
  if (!data.enabled) {
    throw new Error('This share link is currently disabled.');
  }
  const expiresAt = String(data.expiresAt || '');
  if (expiresAt && !Number.isNaN(Date.parse(expiresAt)) && Date.parse(expiresAt) < Date.now()) {
    throw new Error('This share link has expired.');
  }

  const items = Array.isArray(data.items)
    ? (data.items as Array<Record<string, unknown>>).map((item) => ({
        fileId: String(item.fileId || ''),
        storageKey: String(item.storageKey || item.fileId || ''),
        name: String(item.name || 'file'),
        mimeType: String(item.mimeType || 'application/octet-stream'),
        size: Number(item.size || 0),
        extension: String(item.extension || ''),
        category: (item.category as FileCategory) || 'other',
      }))
    : [];

  return {
    shareToken,
    resourceType: (data.resourceType as 'file' | 'folder' | 'collection') || 'file',
    title: String(data.title || 'Shared Files'),
    permission: data.permission === 'view' ? 'view' : 'download',
    expiresAt,
    updatedAt: toIsoString(data.updatedAt),
    items,
  };
}

export async function getShareFileStreamUrl(
  storageKey: string,
  mimeType: string
): Promise<string> {
  return getBlobUrlForFile(storageKey, mimeType);
}

// ============================================================================
// GLOBAL PUBLIC DISCOVERY, PUBLICATIONS, ANALYTICS, PROFILES & REPORTING
// ============================================================================

function toPublicCard(id: string, data: Record<string, unknown>): PublicFileCard {
  const username = String(data.publisherUsername || '');
  const displayName = String(data.publisherDisplayName || 'Creator');
  const photoURL = String(data.publisherPhotoURL || '');

  return {
    fileId: id,
    ownerId: String(data.ownerId || ''),
    name: String(data.name || 'file'),
    extension: String(data.extension || ''),
    mimeType: String(data.mimeType || 'application/octet-stream'),
    category: (data.category as FileCategory) || 'other',
    size: Number(data.size || 0),
    description: String(data.description || ''),
    publicationStatus: (data.publicationStatus as 'private' | 'unlisted' | 'public') || 'private',
    passwordProtected: Boolean(data.passwordProtected),
    allowDownload: Boolean(data.allowDownload ?? true),
    publishedAt: String(data.publishedAt || toIsoString(data.createdAt)),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
    viewCount: Number(data.viewCount || 0),
    downloadCount: Number(data.downloadCount || 0),
    publisher: {
      uid: String(data.ownerId || ''),
      username: username || String(data.ownerId || '').slice(0, 12),
      displayName,
      photoURL,
      discoverable: true,
    },
    thumbnailUrl: null,
  };
}

export async function fetchMyPublications(): Promise<OwnerPublicationItem[]> {
  const current = auth.currentUser;
  if (!current) throw new Error('Authentication required.');

  let snap;
  try {
    snap = await getDocs(query(collection(db, 'files'), where('ownerId', '==', current.uid)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'files/mine');
  }

  return snap.docs
    .map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        fileId: d.id,
        ownerId: String(data.ownerId || ''),
        storageKey: String(data.storageKey || d.id),
        name: String(data.name || 'file'),
        extension: String(data.extension || ''),
        mimeType: String(data.mimeType || 'application/octet-stream'),
        category: (data.category as FileCategory) || 'other',
        size: Number(data.size || 0),
        description: String(data.description || ''),
        publicationStatus: (data.publicationStatus as 'private' | 'unlisted' | 'public') || 'private',
        passwordProtected: Boolean(data.passwordProtected),
        allowDownload: Boolean(data.allowDownload ?? true),
        publishedAt: String(data.publishedAt || ''),
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
        viewCount: Number(data.viewCount || 0),
        downloadCount: Number(data.downloadCount || 0),
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function fetchFileAnalytics(fileId: string): Promise<FileAnalyticsPayload> {
  let snap;
  try {
    snap = await getDoc(doc(db, 'files', fileId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `files/${fileId}`);
  }
  if (!snap.exists()) throw new Error('File not found.');
  const data = snap.data() as Record<string, unknown>;
  const totalViews = Number(data.viewCount || 0);
  const totalDownloads = Number(data.downloadCount || 0);
  const conversionRate = totalViews > 0 ? Math.round((totalDownloads / totalViews) * 100) : 0;

  return {
    fileId,
    fileName: String(data.name || 'File'),
    publicationStatus: (data.publicationStatus as 'private' | 'unlisted' | 'public') || 'private',
    totalViews,
    totalDownloads,
    conversionRate,
    recentActivity: [],
    dailyTrends: [],
  };
}

export async function fetchGlobalDiscovery(params: {
  q?: string;
  category?: FileCategory | 'all';
  sort?: GlobalSortOption;
  page?: number;
  limit?: number;
  includeDiscovery?: boolean;
}): Promise<GlobalDiscoveryResponse> {
  let snap;
  try {
    snap = await getDocs(query(collection(db, 'files'), where('publicationStatus', '==', 'public')));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'files/public');
  }

  const allPublic = snap.docs.map((d) => toPublicCard(d.id, d.data() as Record<string, unknown>));

  const qLower = (params.q || '').trim().toLowerCase();
  const filtered = allPublic.filter((item) => {
    if (params.category && params.category !== 'all' && item.category !== params.category) {
      return false;
    }
    if (qLower) {
      const hay = `${item.name} ${item.description} ${item.publisher.displayName} ${item.category}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const sortBy = params.sort || 'recent_published';
  filtered.sort((a, b) => {
    if (sortBy === 'most_downloaded') return b.downloadCount - a.downloadCount;
    if (sortBy === 'most_popular') return b.viewCount + b.downloadCount * 2 - (a.viewCount + a.downloadCount * 2);
    if (sortBy === 'recent_updated') return b.updatedAt.localeCompare(a.updatedAt);
    if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
    if (sortBy === 'name_desc') return b.name.localeCompare(a.name);
    return (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt);
  });

  const page = Math.max(1, params.page || 1);
  const limit = Math.max(1, params.limit || 24);
  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit);
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const response: GlobalDiscoveryResponse = {
    items,
    total,
    page,
    limit,
    totalPages,
    hasMore: page < totalPages,
  };

  if (params.includeDiscovery) {
    const trending = [...allPublic]
      .sort((a, b) => b.viewCount + b.downloadCount * 2 - (a.viewCount + a.downloadCount * 2))
      .slice(0, 6);
    const recentlyPublished = [...allPublic]
      .sort((a, b) => (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt))
      .slice(0, 6);
    const popular = [...allPublic]
      .sort((a, b) => b.downloadCount - a.downloadCount)
      .slice(0, 6);
    const recentlyUpdated = [...allPublic]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 6);

    response.discovery = {
      trending,
      recentlyPublished,
      popular,
      recentlyUpdated,
      featuredCategories: [],
      totalPublicFiles: allPublic.length,
    };
  }

  return response;
}

export async function fetchGlobalSuggestions(q: string): Promise<string[]> {
  if (!q.trim()) return [];
  const res = await fetchGlobalDiscovery({ q, limit: 8 });
  return Array.from(new Set(res.items.map((i) => i.name))).slice(0, 8);
}

export async function fetchPublicFileDetails(
  fileId: string,
  unlockToken?: string | null
): Promise<PublicFileDetailsResponse> {
  let snap;
  try {
    snap = await getDoc(doc(db, 'files', fileId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `files/${fileId}`);
  }

  if (!snap.exists()) {
    throw new Error('File unavailable or private.');
  }

  const card = toPublicCard(snap.id, snap.data() as Record<string, unknown>);
  const isOwner = Boolean(auth.currentUser && auth.currentUser.uid === card.ownerId);
  const sessionToken = unlockedFileSessionTokens.get(fileId);
  const unlocked =
    !card.passwordProtected ||
    isOwner ||
    Boolean(unlockToken && sessionToken && unlockToken === sessionToken);

  let streamUrl: string | null = null;
  let downloadUrl: string | null = null;
  if (unlocked) {
    try {
      streamUrl = await getBlobUrlForFile(fileId, card.mimeType);
      if (card.allowDownload) {
        downloadUrl = streamUrl;
      }
    } catch {
      streamUrl = null;
      downloadUrl = null;
    }
  }

  return {
    file: card,
    requiresPassword: card.passwordProtected && !isOwner,
    unlocked,
    streamUrl,
    downloadUrl,
  };
}

export async function unlockProtectedPublicFile(
  fileId: string,
  password: string
): Promise<{ unlocked: boolean; unlockToken: string; streamUrl: string; downloadUrl: string | null }> {
  let secretSnap;
  try {
    secretSnap = await getDoc(doc(db, 'publicationSecrets', fileId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `publicationSecrets/${fileId}`);
  }

  if (!secretSnap.exists()) {
    throw new Error('Password protection configuration was not found.');
  }

  const secretData = secretSnap.data() as { salt?: string; hash?: string };
  const candidate = await hashPublicationPassword(secretData.salt || '', password);
  if (candidate !== secretData.hash) {
    throw new Error('Incorrect password.');
  }

  const token = `unl_${crypto.randomUUID()}`;
  unlockedFileSessionTokens.set(fileId, token);

  const fileSnap = await getDoc(doc(db, 'files', fileId));
  const fileData = (fileSnap.data() || {}) as Record<string, unknown>;
  const streamUrl = await getBlobUrlForFile(fileId, String(fileData.mimeType || 'application/octet-stream'));

  return {
    unlocked: true,
    unlockToken: token,
    streamUrl,
    downloadUrl: fileData.allowDownload !== false ? streamUrl : null,
  };
}

export async function getPublicFileStreamUrl(fileId: string, mimeType: string): Promise<string> {
  return getBlobUrlForFile(fileId, mimeType);
}

export async function recordPublicFileView(
  fileId: string,
  _unlockToken?: string | null
): Promise<{ viewCount: number; downloadCount: number } | null> {
  if (!auth.currentUser?.emailVerified) return null;
  try {
    await updateDoc(doc(db, 'files', fileId), {
      viewCount: increment(1),
    });
    const snap = await getDoc(doc(db, 'files', fileId));
    const data = (snap.data() || {}) as Record<string, unknown>;
    return {
      viewCount: Number(data.viewCount || 0),
      downloadCount: Number(data.downloadCount || 0),
    };
  } catch {
    return null;
  }
}

export async function recordPublicFileDownload(fileId: string): Promise<void> {
  if (!auth.currentUser?.emailVerified) return;
  await updateDoc(doc(db, 'files', fileId), {
    downloadCount: increment(1),
  }).catch(() => undefined);
}

export async function reportPublicFile(
  fileId: string,
  reason: string,
  details: string
): Promise<{ reported: boolean; reportId: string }> {
  const current = auth.currentUser;
  if (!current) {
    throw new Error('Please sign in with Google to submit a file report.');
  }
  const reportId = generateId('rpt');
  try {
    await setDoc(doc(db, 'reports', reportId), {
      id: reportId,
      fileId,
      reporterUid: current.uid,
      reason: sanitizeInputName(reason, 100),
      details: details.slice(0, 1000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `reports/${reportId}`);
  }
  return { reported: true, reportId };
}

export async function fetchPublicPublisherProfile(identifier: string): Promise<PublicProfilePayload> {
  let profileDoc: PublicPublisherSummary | null = null;

  try {
    const byUid = await getDoc(doc(db, 'publicProfiles', identifier));
    if (byUid.exists()) {
      const d = byUid.data() as Record<string, unknown>;
      profileDoc = {
        uid: byUid.id,
        username: String(d.username || ''),
        displayName: String(d.displayName || 'Creator'),
        photoURL: String(d.photoURL || ''),
        bio: String(d.bio || ''),
        discoverable: Boolean(d.discoverable ?? true),
      };
    } else {
      const byUsernameSnap = await getDocs(
        query(collection(db, 'publicProfiles'), where('discoverable', '==', true))
      );
      const matched = byUsernameSnap.docs.find(
        (d) => String(d.data().username || '').toLowerCase() === identifier.toLowerCase()
      );
      if (matched) {
        const d = matched.data() as Record<string, unknown>;
        profileDoc = {
          uid: matched.id,
          username: String(d.username || ''),
          displayName: String(d.displayName || 'Creator'),
          photoURL: String(d.photoURL || ''),
          bio: String(d.bio || ''),
          discoverable: Boolean(d.discoverable ?? true),
        };
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `publicProfiles/${identifier}`);
  }

  if (!profileDoc) {
    throw new Error('Publisher profile unavailable.');
  }

  let filesSnap;
  try {
    filesSnap = await getDocs(
      query(collection(db, 'files'), where('publicationStatus', '==', 'public'))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'files/public-by-publisher');
  }

  const pubFiles = filesSnap.docs
    .map((d) => toPublicCard(d.id, d.data() as Record<string, unknown>))
    .filter((f) => f.ownerId === profileDoc!.uid)
    .sort((a, b) => (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt));

  return {
    profile: profileDoc,
    stats: {
      publicFileCount: pubFiles.length,
      totalDownloads: pubFiles.reduce((acc, f) => acc + f.downloadCount, 0),
      totalViews: pubFiles.reduce((acc, f) => acc + f.viewCount, 0),
    },
    files: pubFiles,
  };
}
