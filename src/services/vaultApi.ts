import { signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { classifyCategory, generateId, getExtension, sanitizeInputName } from '../lib/fileUtils';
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

export interface AuthSessionResult {
  user: UserProfile | null;
  quota?: GlobalQuotaInfo;
}

export interface VaultStatePayload {
  profile: UserProfile;
  folders: FolderRecord[];
  files: FileRecord[];
  shares: ShareLinkRecord[];
  quota: GlobalQuotaInfo;
}

export function toIsoString(value: unknown, fallback = new Date().toISOString()): string {
  if (!value) return fallback;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof (value as { toDate?: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return fallback;
}

function normalizeUsername(raw: string, uid: string): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 26);
  const suffix = uid.slice(0, 6).toLowerCase().replace(/[^a-z0-9]/g, 'u');
  return `${cleaned || 'creator'}_${suffix}`.slice(0, 40);
}

function sanitizeDisplayName(raw: string): string {
  const cleaned = String(raw || '').replace(/[\r\n\0]+/g, ' ').trim();
  return (cleaned || 'Vault User').slice(0, 100);
}

function randomHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashPublicationPassword(salt: string, password: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function mapUserDoc(uid: string, data: Record<string, unknown>): UserProfile {
  return {
    uid,
    email: String(data.email || ''),
    displayName: String(data.displayName || 'Vault User'),
    username: String(data.username || normalizeUsername('user', uid)),
    bio: String(data.bio || ''),
    publicProfileEnabled: Boolean(data.publicProfileEnabled ?? true),
    photoURL: String(data.photoURL || ''),
    theme: (data.theme as ThemeMode) || 'system',
    language: (data.language as LanguageCode) || 'en',
    storageQuotaBytes: Number(data.storageQuotaBytes || DEFAULT_FREE_QUOTA_BYTES),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

export function mapFolderDoc(id: string, data: Record<string, unknown>): FolderRecord {
  return {
    id,
    ownerId: String(data.ownerId || ''),
    name: String(data.name || 'Untitled Folder'),
    parentId: String(data.parentId || 'root'),
    color: String(data.color || '#2563EB'),
    isShared: Boolean(data.isShared),
    shareToken: String(data.shareToken || ''),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

export function mapFileDoc(id: string, data: Record<string, unknown>): FileRecord {
  return {
    id,
    ownerId: String(data.ownerId || ''),
    folderId: String(data.folderId || 'root'),
    name: String(data.name || 'file'),
    extension: String(data.extension || ''),
    mimeType: String(data.mimeType || 'application/octet-stream'),
    category: (data.category as FileCategory) || 'other',
    size: Number(data.size || 0),
    storageKey: String(data.storageKey || id),
    isFavorite: Boolean(data.isFavorite),
    isShared: Boolean(data.isShared),
    shareToken: String(data.shareToken || ''),
    description: String(data.description || ''),
    publicationStatus: (data.publicationStatus as PublicationStatus) || 'private',
    passwordProtected: Boolean(data.passwordProtected),
    allowDownload: Boolean(data.allowDownload ?? true),
    publishedAt: String(data.publishedAt || ''),
    lastAccessedAt: toIsoString(data.lastAccessedAt, toIsoString(data.createdAt)),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapShareDoc(shareToken: string, data: Record<string, unknown>): ShareLinkRecord {
  return {
    shareToken,
    ownerId: String(data.ownerId || ''),
    resourceType: (data.resourceType as 'file' | 'folder' | 'collection') || 'file',
    resourceId: String(data.resourceId || ''),
    resourceIds: Array.isArray(data.resourceIds) ? data.resourceIds.map(String) : [],
    title: String(data.title || 'Shared Collection'),
    permission: data.permission === 'view' ? 'view' : 'download',
    enabled: Boolean(data.enabled),
    expiresAt: String(data.expiresAt || ''),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

// =========================================================================
// AUTHENTICATION & SESSION (FIREBASE AUTH + PERSISTENCE)
// =========================================================================

export interface SignupProfileOverrides {
  displayName?: string;
  username?: string;
}

export async function ensureUserProfile(
  firebaseUser: User,
  overrides?: SignupProfileOverrides
): Promise<UserProfile> {
  const userRef = doc(db, 'users', firebaseUser.uid);
  const publicRef = doc(db, 'publicProfiles', firebaseUser.uid);

  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
  }

  if (snap.exists()) {
    return mapUserDoc(firebaseUser.uid, snap.data() as Record<string, unknown>);
  }

  const displayName = sanitizeDisplayName(
    overrides?.displayName?.trim() ||
      firebaseUser.displayName ||
      firebaseUser.email?.split('@')[0] ||
      'Vault User'
  );
  const requestedHandle = overrides?.username
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 40);
  const username =
    requestedHandle && requestedHandle.length >= 2
      ? requestedHandle
      : normalizeUsername(displayName, firebaseUser.uid);
  const photoURL = (firebaseUser.photoURL || '').slice(0, 1024);
  const email = (firebaseUser.email || '').slice(0, 254);

  const userPayload = {
    uid: firebaseUser.uid,
    email,
    displayName,
    username,
    bio: '',
    publicProfileEnabled: true,
    photoURL,
    theme: 'system',
    language: 'en',
    storageQuotaBytes: DEFAULT_FREE_QUOTA_BYTES,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const publicPayload = {
    uid: firebaseUser.uid,
    username,
    displayName,
    photoURL,
    bio: '',
    discoverable: true,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(userRef, userPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${firebaseUser.uid}`);
  }

  try {
    await setDoc(publicRef, publicPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `publicProfiles/${firebaseUser.uid}`);
  }

  const nowIso = new Date().toISOString();
  return {
    uid: firebaseUser.uid,
    email,
    displayName,
    username,
    bio: '',
    publicProfileEnabled: true,
    photoURL,
    theme: 'system',
    language: 'en',
    storageQuotaBytes: DEFAULT_FREE_QUOTA_BYTES,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function signInWithGoogleFirebase(
  overrides?: SignupProfileOverrides
): Promise<{ user: UserProfile; quota?: GlobalQuotaInfo }> {
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    if (!credential.user.emailVerified) {
      throw new Error('A verified Google email address is required to access StrataVault.');
    }
    const profile = await ensureUserProfile(credential.user, overrides);
    return {
      user: profile,
      quota: {
        usedBytes: 0,
        reservedBytes: 0,
        remainingBytes: profile.storageQuotaBytes,
        limitBytes: profile.storageQuotaBytes,
      },
    };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/unauthorized-domain') {
      throw new Error(
        `Domain "${window.location.hostname}" is not authorized yet in Firebase Authentication. Add "${window.location.hostname}" in Firebase Console -> Authentication -> Settings -> Authorized domains.`
      );
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('Sign-in popup was blocked by your browser. Please allow popups for this site and tap Continue with Google again.');
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Google sign-in was cancelled.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Google Sign-In provider is not enabled yet in Firebase Console -> Authentication -> Sign-in method.'
      );
    }
    throw err instanceof Error ? err : new Error('Failed to sign in with Google.');
  }
}

export async function logoutAccount(): Promise<void> {
  await signOut(auth);
}

export async function updateUserProfileInfo(
  uid: string,
  displayName: string,
  photoURL: string
): Promise<UserProfile> {
  const cleanName = sanitizeInputName(displayName, 100);
  const cleanPhoto = photoURL.slice(0, 1024);
  const userRef = doc(db, 'users', uid);

  try {
    await updateDoc(userRef, {
      displayName: cleanName,
      photoURL: cleanPhoto,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }

  try {
    const pubRef = doc(db, 'publicProfiles', uid);
    const pubSnap = await getDoc(pubRef);
    if (pubSnap.exists()) {
      await updateDoc(pubRef, {
        displayName: cleanName,
        photoURL: cleanPhoto,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `publicProfiles/${uid}`);
  }

  const updated = await getDoc(userRef);
  return mapUserDoc(uid, (updated.data() || {}) as Record<string, unknown>);
}

export async function updateUserPublicProfileSettings(params: {
  uid: string;
  displayName: string;
  username: string;
  bio: string;
  photoURL: string;
  publicProfileEnabled: boolean;
}): Promise<{ username: string; displayName: string; bio: string; discoverable: boolean }> {
  const cleanName = sanitizeInputName(params.displayName, 100);
  const cleanUsername =
    params.username
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 40) || normalizeUsername(cleanName, params.uid);
  const cleanBio = params.bio.slice(0, 500);
  const cleanPhoto = params.photoURL.slice(0, 1024);

  try {
    await updateDoc(doc(db, 'users', params.uid), {
      displayName: cleanName,
      username: cleanUsername,
      bio: cleanBio,
      photoURL: cleanPhoto,
      publicProfileEnabled: params.publicProfileEnabled,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${params.uid}`);
  }

  try {
    await setDoc(doc(db, 'publicProfiles', params.uid), {
      uid: params.uid,
      username: cleanUsername,
      displayName: cleanName,
      photoURL: cleanPhoto,
      bio: cleanBio,
      discoverable: params.publicProfileEnabled,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `publicProfiles/${params.uid}`);
  }

  return {
    username: cleanUsername,
    displayName: cleanName,
    bio: cleanBio,
    discoverable: params.publicProfileEnabled,
  };
}

export async function updateUserPreferences(
  uid: string,
  theme: ThemeMode,
  language: LanguageCode
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      theme,
      language,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

const FIRESTORE_BATCH_LIMIT = 400;

async function deleteRefsInBatches(refs: Array<ReturnType<typeof doc>>): Promise<void> {
  for (let i = 0; i < refs.length; i += FIRESTORE_BATCH_LIMIT) {
    const batch = writeBatch(db);
    const slice = refs.slice(i, i + FIRESTORE_BATCH_LIMIT);
    for (const ref of slice) {
      batch.delete(ref);
    }
    await batch.commit();
  }
}

export async function getUserStorageUsage(uid: string): Promise<{
  usedBytes: number;
  quotaBytes: number;
  remainingBytes: number;
}> {
  let userSnap;
  let filesSnap;
  try {
    [userSnap, filesSnap] = await Promise.all([
      getDoc(doc(db, 'users', uid)),
      getDocs(query(collection(db, 'files'), where('ownerId', '==', uid))),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `quota/${uid}`);
  }

  const userData = userSnap.exists() ? (userSnap.data() as Record<string, unknown>) : null;
  const quotaBytes = Number(userData?.storageQuotaBytes || DEFAULT_FREE_QUOTA_BYTES);
  const usedBytes = filesSnap.docs.reduce(
    (acc, d) => acc + Number((d.data() as Record<string, unknown>).size || 0),
    0
  );

  return {
    usedBytes,
    quotaBytes,
    remainingBytes: Math.max(0, quotaBytes - usedBytes),
  };
}

async function deleteFileChunksAndSecrets(fileId: string): Promise<void> {
  const currentUid = auth.currentUser?.uid || '';
  let fileData: Record<string, unknown> | null = null;
  try {
    const fileSnap = await getDoc(doc(db, 'files', fileId));
    if (!fileSnap.exists()) return;
    fileData = fileSnap.data() as Record<string, unknown>;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `files/${fileId}`);
  }

  const ownerId = currentUid || String(fileData?.ownerId || '');
  const declaredChunkCount = Number(fileData?.chunkCount || 0);

  // 1. Delete chunks in <=400-op batches while parent files/{fileId} still exists
  if (declaredChunkCount > 0) {
    const chunkRefs = Array.from({ length: declaredChunkCount }, (_, i) => {
      const chunkDocId = `chk_${String(i).padStart(4, '0')}`;
      return doc(db, 'files', fileId, 'chunks', chunkDocId);
    });
    try {
      await deleteRefsInBatches(chunkRefs);
    } catch {
      // Fallback to bounded parallel individual chunk deletes if some chunk IDs differ
      const concurrency = 8;
      let cursor = 0;
      await Promise.all(
        Array.from({ length: Math.min(concurrency, chunkRefs.length) }, async () => {
          while (cursor < chunkRefs.length) {
            const idx = cursor;
            cursor += 1;
            await deleteDoc(chunkRefs[idx]).catch(() => undefined);
          }
        })
      );
    }
  } else if (ownerId) {
    try {
      const chunksSnap = await getDocs(
        query(collection(db, 'files', fileId, 'chunks'), where('ownerId', '==', ownerId))
      );
      if (!chunksSnap.empty) {
        await deleteRefsInBatches(chunksSnap.docs.map((d) => d.ref));
      }
    } catch {
      // Legacy files with no chunks subcollection do not block file deletion
    }
  }

  // 2. Only delete publicationSecrets/{fileId} if it actually exists
  try {
    const secretRef = doc(db, 'publicationSecrets', fileId);
    const secretSnap = await getDoc(secretRef);
    if (secretSnap.exists()) {
      await deleteDoc(secretRef);
    }
  } catch {
    // Do not block deleting the file if secret doc is absent
  }

  // 3. Delete the file metadata document itself
  try {
    await deleteDoc(doc(db, 'files', fileId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `files/${fileId}`);
  }
}

export async function deleteAccountDataAndVault(): Promise<void> {
  const current = auth.currentUser;
  if (!current) throw new Error('Not authenticated.');
  const uid = current.uid;

  const [filesSnap, foldersSnap, sharesSnap] = await Promise.all([
    getDocs(query(collection(db, 'files'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'folders'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'shares'), where('ownerId', '==', uid))),
  ]);

  for (const f of filesSnap.docs) {
    await deleteFileChunksAndSecrets(f.id);
  }
  await deleteRefsInBatches([
    ...foldersSnap.docs.map((d) => d.ref),
    ...sharesSnap.docs.map((d) => d.ref),
    doc(db, 'publicProfiles', uid),
    doc(db, 'users', uid),
  ]);

  await signOut(auth);
}

// =========================================================================
// VAULT STATE, FOLDERS, FILES & SHARES
// =========================================================================

export async function fetchVaultState(): Promise<VaultStatePayload> {
  const current = auth.currentUser;
  if (!current) {
    throw new Error('Authentication required.');
  }
  const uid = current.uid;
  const profile = await ensureUserProfile(current);

  let foldersSnap;
  let filesSnap;
  let sharesSnap;

  try {
    [foldersSnap, filesSnap, sharesSnap] = await Promise.all([
      getDocs(query(collection(db, 'folders'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'files'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'shares'), where('ownerId', '==', uid))),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `vault/${uid}`);
  }

  const folders = foldersSnap.docs
    .map((d) => mapFolderDoc(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const files = filesSnap.docs
    .map((d) => mapFileDoc(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const shares = sharesSnap.docs
    .map((d) => mapShareDoc(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const usedBytes = files.reduce((acc, f) => acc + f.size, 0);
  const limitBytes = profile.storageQuotaBytes || DEFAULT_FREE_QUOTA_BYTES;

  return {
    profile,
    folders,
    files,
    shares,
    quota: {
      usedBytes,
      reservedBytes: 0,
      remainingBytes: Math.max(0, limitBytes - usedBytes),
      limitBytes,
    },
  };
}

export async function createFolderRecord(
  ownerId: string,
  name: string,
  parentId = 'root',
  color = '#2563EB'
): Promise<FolderRecord> {
  const folderId = generateId('fld');
  const cleanName = sanitizeInputName(name, 200);
  const cleanColor = color.slice(0, 32);
  const cleanParent = parentId || 'root';

  try {
    await setDoc(doc(db, 'folders', folderId), {
      id: folderId,
      ownerId,
      name: cleanName,
      parentId: cleanParent,
      color: cleanColor,
      isShared: false,
      shareToken: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `folders/${folderId}`);
  }

  const nowIso = new Date().toISOString();
  return {
    id: folderId,
    ownerId,
    name: cleanName,
    parentId: cleanParent,
    color: cleanColor,
    isShared: false,
    shareToken: '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function renameFolderRecord(
  folderId: string,
  name: string,
  color?: string,
  existingColor = '#2563EB'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'folders', folderId), {
      name: sanitizeInputName(name, 200),
      color: (color || existingColor).slice(0, 32),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `folders/${folderId}`);
  }
}

export async function moveFolderRecord(folderId: string, targetParentId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'folders', folderId), {
      parentId: targetParentId || 'root',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `folders/${folderId}`);
  }
}

export async function copyFolderCascade(
  ownerId: string,
  sourceFolder: FolderRecord,
  targetParentId: string
): Promise<void> {
  const [foldersSnap, filesSnap] = await Promise.all([
    getDocs(query(collection(db, 'folders'), where('ownerId', '==', ownerId))),
    getDocs(query(collection(db, 'files'), where('ownerId', '==', ownerId))),
  ]);

  const allFolders = foldersSnap.docs.map((d) => mapFolderDoc(d.id, d.data() as Record<string, unknown>));
  const allFiles = filesSnap.docs.map((d) => mapFileDoc(d.id, d.data() as Record<string, unknown>));

  const copyTree = async (src: FolderRecord, destParent: string, isTop: boolean): Promise<void> => {
    const newName = isTop ? `${src.name} (Copy)` : src.name;
    const created = await createFolderRecord(ownerId, newName, destParent, src.color);
    const childFiles = allFiles.filter((f) => f.folderId === src.id);
    if (childFiles.length > 0) {
      await copyFilesBatch(ownerId, childFiles, created.id);
    }
    const childFolders = allFolders.filter((f) => f.parentId === src.id);
    for (const child of childFolders) {
      await copyTree(child, created.id, false);
    }
  };

  await copyTree(sourceFolder, targetParentId || 'root', true);
}

export async function deleteFolderCascade(folder: FolderRecord): Promise<void> {
  const uid = auth.currentUser?.uid || folder.ownerId;
  const [foldersSnap, filesSnap] = await Promise.all([
    getDocs(query(collection(db, 'folders'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'files'), where('ownerId', '==', uid))),
  ]);

  const allFolders = foldersSnap.docs.map((d) => mapFolderDoc(d.id, d.data() as Record<string, unknown>));
  const allFiles = filesSnap.docs.map((d) => mapFileDoc(d.id, d.data() as Record<string, unknown>));

  const folderIds = new Set<string>([folder.id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const fld of allFolders) {
      if (folderIds.has(fld.parentId) && !folderIds.has(fld.id)) {
        folderIds.add(fld.id);
        changed = true;
      }
    }
  }

  for (const file of allFiles) {
    if (folderIds.has(file.folderId)) {
      await deleteFileChunksAndSecrets(file.id);
      if (file.shareToken && file.shareToken !== folder.shareToken) {
        await detachDeletedFileFromShare(file.id, file.shareToken);
      }
    }
  }

  const refsToDelete: Array<ReturnType<typeof doc>> = Array.from(folderIds).map((fid) =>
    doc(db, 'folders', fid)
  );
  if (folder.shareToken) {
    refsToDelete.push(doc(db, 'shares', folder.shareToken));
  }
  await deleteRefsInBatches(refsToDelete);
}

export async function renameFileRecord(file: FileRecord, newName: string): Promise<void> {
  const cleanName = sanitizeInputName(newName, 255);
  const ext = getExtension(cleanName);
  const category = classifyCategory(cleanName, file.mimeType);

  try {
    await updateDoc(doc(db, 'files', file.id), {
      name: cleanName,
      extension: ext,
      category,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `files/${file.id}`);
  }
}

export async function moveFilesBatch(fileIds: string[], targetFolderId: string): Promise<void> {
  const batch = writeBatch(db);
  for (const fileId of fileIds) {
    batch.update(doc(db, 'files', fileId), {
      folderId: targetFolderId || 'root',
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'files/bulk-move');
  }
}

export async function copyFilesBatch(
  ownerId: string,
  files: FileRecord[],
  targetFolderId: string
): Promise<void> {
  if (files.length === 0) return;
  const usage = await getUserStorageUsage(ownerId);
  const totalCopyBytes = files.reduce((acc, f) => acc + f.size, 0);
  if (usage.remainingBytes <= 0 || totalCopyBytes > usage.remainingBytes) {
    throw new Error('Storage is full. Delete existing files to free up space before copying.');
  }

  for (const src of files) {
    const newId = generateId('fil');
    const srcSnap = await getDoc(doc(db, 'files', src.id));
    const srcData = srcSnap.exists() ? (srcSnap.data() as Record<string, unknown>) : null;
    const chunkCount = Number(srcData?.chunkCount || 1);

    try {
      await setDoc(doc(db, 'files', newId), {
        id: newId,
        ownerId,
        folderId: targetFolderId || 'root',
        name: `${src.name.replace(/(\.[^.]+)?$/, '')} (Copy)${src.extension ? `.${src.extension}` : ''}`.slice(0, 255),
        extension: src.extension,
        mimeType: src.mimeType,
        category: src.category,
        size: src.size,
        storageKey: newId,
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
        publisherDisplayName: String(srcData?.publisherDisplayName || ''),
        publisherUsername: String(srcData?.publisherUsername || ''),
        publisherPhotoURL: String(srcData?.publisherPhotoURL || ''),
        lastAccessedAt: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const chunksSnap = await getDocs(collection(db, 'files', src.id, 'chunks'));
      const chunkDocs = chunksSnap.docs;
      const concurrency = 4;
      let cursor = 0;
      await Promise.all(
        Array.from({ length: Math.min(concurrency, chunkDocs.length) }, async () => {
          while (cursor < chunkDocs.length) {
            const idx = cursor;
            cursor += 1;
            const chunkDoc = chunkDocs[idx];
            const cData = chunkDoc.data();
            await setDoc(doc(db, 'files', newId, 'chunks', chunkDoc.id), {
              ownerId,
              index: cData.index,
              data: cData.data,
            });
          }
        })
      );
    } catch (err) {
      await deleteFileChunksAndSecrets(newId).catch(() => undefined);
      handleFirestoreError(err, OperationType.CREATE, `files/${newId}`);
    }
  }
}

export async function toggleFavoriteFilesBatch(files: FileRecord[], isFavorite: boolean): Promise<void> {
  const batch = writeBatch(db);
  for (const file of files) {
    batch.update(doc(db, 'files', file.id), {
      isFavorite,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'files/bulk-favorite');
  }
}

export async function touchFileLastAccessed(fileId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'files', fileId), {
      lastAccessedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-critical background update
  }
}

async function detachDeletedFileFromShare(fileId: string, shareToken: string): Promise<void> {
  if (!shareToken) return;
  try {
    const shareRef = doc(db, 'shares', shareToken);
    const snap = await getDoc(shareRef);
    if (!snap.exists()) return;
    const data = snap.data() as Record<string, unknown>;
    const resourceIds = Array.isArray(data.resourceIds) ? data.resourceIds.map(String) : [];
    const items = Array.isArray(data.items) ? (data.items as Array<Record<string, unknown>>) : [];
    const nextIds = resourceIds.filter((id) => id !== fileId);
    const nextItems = items.filter((item) => String(item.fileId || '') !== fileId);

    if (String(data.resourceType || '') === 'file' || nextIds.length === 0) {
      await deleteDoc(shareRef);
    } else if (nextIds.length !== resourceIds.length) {
      await updateDoc(shareRef, {
        resourceIds: nextIds,
        items: nextItems,
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-fatal cleanup
  }
}

export async function deleteFilesBatch(files: FileRecord[]): Promise<void> {
  for (const file of files) {
    await deleteFileChunksAndSecrets(file.id);
    if (file.shareToken) {
      await detachDeletedFileFromShare(file.id, file.shareToken);
    }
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
  const uid = auth.currentUser?.uid || params.file.ownerId;
  const cleanName = params.name ? sanitizeInputName(params.name, 255) : params.file.name;
  const ext = getExtension(cleanName);
  const nowIso = new Date().toISOString();

  let nextPasswordProtected = Boolean(params.file.passwordProtected);
  if (params.passwordAction === 'set' && params.password) {
    const salt = randomHex(16);
    const hash = await hashPublicationPassword(salt, params.password);
    try {
      await setDoc(doc(db, 'publicationSecrets', params.file.id), {
        fileId: params.file.id,
        ownerId: uid,
        salt,
        hash,
        updatedAt: serverTimestamp(),
      });
      nextPasswordProtected = true;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `publicationSecrets/${params.file.id}`);
    }
  } else if (params.passwordAction === 'remove') {
    await deleteDoc(doc(db, 'publicationSecrets', params.file.id)).catch(() => undefined);
    nextPasswordProtected = false;
  }

  let publisherUsername = '';
  try {
    const uSnap = await getDoc(doc(db, 'users', uid));
    if (uSnap.exists()) {
      publisherUsername = String(uSnap.data().username || '');
    }
  } catch {
    // ignore
  }

  const publishedAt =
    params.publicationStatus === 'private'
      ? ''
      : params.file.publishedAt || nowIso;

  try {
    await updateDoc(doc(db, 'files', params.file.id), {
      name: cleanName,
      extension: ext,
      category: params.category,
      description: params.description.slice(0, 2000),
      publicationStatus: params.publicationStatus,
      allowDownload: params.allowDownload,
      passwordProtected: nextPasswordProtected,
      publishedAt,
      publisherDisplayName: (params.publisherDisplayName || 'Creator').slice(0, 100),
      publisherUsername: publisherUsername.slice(0, 40),
      publisherPhotoURL: (params.publisherPhotoURL || '').slice(0, 1024),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `files/${params.file.id}`);
  }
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
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);

  for (const file of params.files) {
    if (params.passwordAction === 'remove') {
      batch.delete(doc(db, 'publicationSecrets', file.id));
    }
    batch.update(doc(db, 'files', file.id), {
      publicationStatus: params.publicationStatus,
      allowDownload: params.allowDownload ?? file.allowDownload ?? true,
      passwordProtected: params.passwordAction === 'remove' ? false : Boolean(file.passwordProtected),
      publishedAt: params.publicationStatus === 'private' ? '' : file.publishedAt || nowIso,
      publisherDisplayName: (params.publisherDisplayName || 'Creator').slice(0, 100),
      publisherPhotoURL: (params.publisherPhotoURL || '').slice(0, 1024),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'files/bulk-publication');
  }
}

async function getActiveFallbackSharesMap(
  ownerId: string,
  excludedToken: string
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const snap = await getDocs(query(collection(db, 'shares'), where('ownerId', '==', ownerId)));
    const now = Date.now();
    for (const d of snap.docs) {
      if (d.id === excludedToken) continue;
      const data = d.data() as Record<string, unknown>;
      if (!data.enabled) continue;
      const exp = String(data.expiresAt || '');
      if (exp && !Number.isNaN(Date.parse(exp)) && Date.parse(exp) < now) continue;
      const ids = Array.isArray(data.resourceIds) ? data.resourceIds.map(String) : [];
      for (const fid of ids) {
        if (!map.has(fid)) map.set(fid, d.id);
      }
    }
  } catch {
    // ignore
  }
  return map;
}

async function syncSharedFileToken(file: FileRecord, shareToken: string): Promise<void> {
  const fileRef = doc(db, 'files', file.id);
  const nextShared = Boolean(shareToken);

  try {
    await updateDoc(fileRef, {
      isShared: nextShared,
      shareToken,
      updatedAt: serverTimestamp(),
    });
    return;
  } catch {
    // Fallback: backfill any legacy missing schema fields required by Firestore validation rules
    const snap = await getDoc(fileRef);
    if (!snap.exists()) return;
    const raw = snap.data() as Record<string, unknown>;
    await updateDoc(fileRef, {
      folderId: String(raw.folderId || file.folderId || 'root'),
      name: String(raw.name || file.name || 'file').slice(0, 255),
      extension: String(raw.extension ?? file.extension ?? '').slice(0, 32),
      category: (raw.category as FileCategory) || file.category || 'other',
      isFavorite: Boolean(raw.isFavorite ?? file.isFavorite),
      isShared: nextShared,
      shareToken,
      description: String(raw.description ?? file.description ?? '').slice(0, 2000),
      publicationStatus: (raw.publicationStatus as PublicationStatus) || file.publicationStatus || 'private',
      passwordProtected: Boolean(raw.passwordProtected ?? file.passwordProtected),
      allowDownload: Boolean(raw.allowDownload ?? file.allowDownload ?? true),
      publishedAt: String(raw.publishedAt ?? file.publishedAt ?? '').slice(0, 64),
      publisherDisplayName: String(raw.publisherDisplayName ?? '').slice(0, 100),
      publisherUsername: String(raw.publisherUsername ?? '').slice(0, 40),
      publisherPhotoURL: String(raw.publisherPhotoURL ?? '').slice(0, 1024),
      lastAccessedAt: String(raw.lastAccessedAt || file.lastAccessedAt || new Date().toISOString()).slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  }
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
  const shareToken = params.existingToken || generateId('shr');
  const boundedFiles = params.files.slice(0, 50);
  const resourceIds = boundedFiles.map((f) => f.id);
  const items = boundedFiles.map((f) => ({
    fileId: f.id,
    storageKey: f.id,
    name: f.name,
    mimeType: f.mimeType,
    size: f.size,
    extension: f.extension,
    category: f.category,
  }));
  const cleanTitle = sanitizeInputName(params.title || 'Shared Files', 255) || 'Shared Files';

  const shareRef = doc(db, 'shares', shareToken);

  try {
    if (params.existingToken) {
      const existing = await getDoc(shareRef);
      if (existing.exists()) {
        await updateDoc(shareRef, {
          resourceType: params.resourceType,
          resourceId: params.resourceId,
          resourceIds,
          items,
          title: cleanTitle,
          permission: params.permission,
          enabled: params.enabled,
          expiresAt: params.expiresAt || '',
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(shareRef, {
          shareToken,
          ownerId: params.ownerId,
          resourceType: params.resourceType,
          resourceId: params.resourceId,
          resourceIds,
          items,
          title: cleanTitle,
          permission: params.permission,
          enabled: params.enabled,
          expiresAt: params.expiresAt || '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      await setDoc(shareRef, {
        shareToken,
        ownerId: params.ownerId,
        resourceType: params.resourceType,
        resourceId: params.resourceId,
        resourceIds,
        items,
        title: cleanTitle,
        permission: params.permission,
        enabled: params.enabled,
        expiresAt: params.expiresAt || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `shares/${shareToken}`);
  }

  const fallbackMap = params.enabled
    ? null
    : await getActiveFallbackSharesMap(params.ownerId, shareToken);

  if (params.resourceType === 'folder' && params.resourceId) {
    await updateDoc(doc(db, 'folders', params.resourceId), {
      isShared: params.enabled,
      shareToken: params.enabled ? shareToken : '',
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
  }

  const fileSyncResults = await Promise.allSettled(
    boundedFiles.map((f) => {
      const nextToken = params.enabled ? shareToken : fallbackMap?.get(f.id) || '';
      return syncSharedFileToken(f, nextToken);
    })
  );

  if (params.enabled) {
    const failed = fileSyncResults.find((r) => r.status === 'rejected');
    if (failed && failed.status === 'rejected') {
      throw new Error(
        failed.reason instanceof Error
          ? failed.reason.message
          : 'Could not enable public share access for one or more files.'
      );
    }
  }

  return shareToken;
}

export async function revokeAndDeleteShare(share: ShareLinkRecord): Promise<void> {
  try {
    await deleteDoc(doc(db, 'shares', share.shareToken));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `shares/${share.shareToken}`);
  }

  const ownerId = auth.currentUser?.uid || share.ownerId;
  const fallbackMap = ownerId
    ? await getActiveFallbackSharesMap(ownerId, share.shareToken)
    : new Map<string, string>();

  const updates: Promise<unknown>[] = [];
  if (share.resourceType === 'folder' && share.resourceId) {
    updates.push(
      updateDoc(doc(db, 'folders', share.resourceId), {
        isShared: false,
        shareToken: '',
        updatedAt: serverTimestamp(),
      }).catch(() => undefined)
    );
  }
  for (const fid of share.resourceIds) {
    const fallbackToken = fallbackMap.get(fid) || '';
    updates.push(
      updateDoc(doc(db, 'files', fid), {
        isShared: Boolean(fallbackToken),
        shareToken: fallbackToken,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined)
    );
  }
  await Promise.all(updates);
}
