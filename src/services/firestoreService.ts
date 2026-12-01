import { type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { classifyCategory, generateId, getExtension, sanitizeInputName } from '../lib/fileUtils';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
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
import {
  bulkUpdatePublicationsOnServer,
  copyBlobOnServer,
  deleteBlobOnServer,
  purgeUserVaultOnServer,
  renameBlobMetaOnServer,
  revokeShareOnServer,
  syncPublicationOnServer,
  syncShareToServer,
  updatePublicPublisherProfileOnServer,
} from './storageApi';

const DEFAULT_QUOTA_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB

function toIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const userPath = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: String(data.uid),
        email: String(data.email || user.email || ''),
        displayName: String(data.displayName || user.displayName || 'Vault User'),
        username: typeof data.username === 'string' ? data.username : undefined,
        bio: typeof data.bio === 'string' ? data.bio : undefined,
        publicProfileEnabled: typeof data.publicProfileEnabled === 'boolean' ? data.publicProfileEnabled : true,
        photoURL: String(data.photoURL || user.photoURL || ''),
        theme: (data.theme as ThemeMode) || 'system',
        language: (data.language as LanguageCode) || 'en',
        storageQuotaBytes: Number(data.storageQuotaBytes || DEFAULT_QUOTA_BYTES),
        createdAt: toIso(data.createdAt),
        updatedAt: toIso(data.updatedAt),
      };
    }

    const email = (user.email || `${user.uid}@vault.local`).slice(0, 254);
    const displayName = sanitizeInputName(user.displayName || email.split('@')[0] || 'Vault User', 100);
    const photoURL = (user.photoURL || '').slice(0, 1024);
    const defaultUsername = `${displayName.toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'creator'}_${user.uid.slice(-4).toLowerCase()}`.slice(0, 32);

    await setDoc(ref, {
      uid: user.uid,
      email,
      displayName,
      username: defaultUsername,
      bio: '',
      publicProfileEnabled: true,
      photoURL,
      theme: 'system',
      language: 'en',
      storageQuotaBytes: DEFAULT_QUOTA_BYTES,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const created = await getDoc(ref);
    const d = created.data() || {};
    return {
      uid: user.uid,
      email,
      displayName,
      username: defaultUsername,
      bio: '',
      publicProfileEnabled: true,
      photoURL,
      theme: 'system',
      language: 'en',
      storageQuotaBytes: DEFAULT_QUOTA_BYTES,
      createdAt: toIso(d.createdAt),
      updatedAt: toIso(d.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function updateUserProfileInfo(
  uid: string,
  displayName: string,
  photoURL: string
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: sanitizeInputName(displayName, 100),
      photoURL: photoURL.slice(0, 1024),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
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
  const res = await updatePublicPublisherProfileOnServer({
    username: params.username,
    displayName: cleanName,
    photoURL: params.photoURL,
    bio: params.bio,
    discoverable: params.publicProfileEnabled,
  });

  const path = `users/${params.uid}`;
  try {
    await updateDoc(doc(db, 'users', params.uid), {
      displayName: cleanName,
      username: res.profile.username,
      bio: res.profile.bio || '',
      publicProfileEnabled: res.profile.discoverable,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return {
    username: res.profile.username,
    displayName: res.profile.displayName,
    bio: res.profile.bio || '',
    discoverable: res.profile.discoverable,
  };
}

export async function updateUserPreferences(
  uid: string,
  theme: ThemeMode,
  language: LanguageCode
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      theme,
      language,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeUserFolders(
  uid: string,
  onData: (folders: FolderRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'folders'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: FolderRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          ownerId: String(data.ownerId),
          name: String(data.name),
          parentId: String(data.parentId || 'root'),
          color: String(data.color || '#2563EB'),
          isShared: Boolean(data.isShared),
          shareToken: String(data.shareToken || ''),
          createdAt: toIso(data.createdAt),
          updatedAt: toIso(data.updatedAt),
        };
      });
      onData(items);
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, 'folders');
      }
    }
  );
}

export function subscribeUserFiles(
  uid: string,
  onData: (files: FileRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'files'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: FileRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          ownerId: String(data.ownerId),
          folderId: String(data.folderId || 'root'),
          name: String(data.name),
          extension: String(data.extension || ''),
          mimeType: String(data.mimeType || 'application/octet-stream'),
          category: (data.category as FileRecord['category']) || 'other',
          size: Number(data.size || 0),
          storageKey: String(data.storageKey),
          isFavorite: Boolean(data.isFavorite),
          isShared: Boolean(data.isShared),
          shareToken: String(data.shareToken || ''),
          description: typeof data.description === 'string' ? data.description : '',
          publicationStatus: (data.publicationStatus as PublicationStatus) || 'private',
          passwordProtected: Boolean(data.passwordProtected),
          allowDownload: typeof data.allowDownload === 'boolean' ? data.allowDownload : true,
          publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : '',
          lastAccessedAt: toIso(data.lastAccessedAt),
          createdAt: toIso(data.createdAt),
          updatedAt: toIso(data.updatedAt),
        };
      });
      onData(items);
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, 'files');
      }
    }
  );
}

export function subscribeUserShares(
  uid: string,
  onData: (shares: ShareLinkRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'shares'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: ShareLinkRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          shareToken: String(data.shareToken || d.id),
          ownerId: String(data.ownerId),
          resourceType: (data.resourceType as ShareLinkRecord['resourceType']) || 'file',
          resourceId: String(data.resourceId),
          resourceIds: Array.isArray(data.resourceIds) ? data.resourceIds.map(String) : [],
          title: String(data.title || 'Shared Item'),
          permission: (data.permission as SharePermission) || 'download',
          enabled: Boolean(data.enabled),
          expiresAt: String(data.expiresAt || ''),
          createdAt: toIso(data.createdAt),
          updatedAt: toIso(data.updatedAt),
        };
      });
      onData(items);
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, 'shares');
      }
    }
  );
}

export async function createFolderRecord(
  ownerId: string,
  name: string,
  parentId = 'root',
  color = '#2563EB'
): Promise<FolderRecord> {
  const id = generateId('fld');
  const cleanName = sanitizeInputName(name, 200);
  const path = `folders/${id}`;
  try {
    await setDoc(doc(db, 'folders', id), {
      id,
      ownerId,
      name: cleanName,
      parentId,
      color: color.slice(0, 32),
      isShared: false,
      shareToken: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date().toISOString();
    return {
      id,
      ownerId,
      name: cleanName,
      parentId,
      color,
      isShared: false,
      shareToken: '',
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function renameFolderRecord(folderId: string, name: string, color?: string, existingColor = '#2563EB'): Promise<void> {
  const path = `folders/${folderId}`;
  try {
    await updateDoc(doc(db, 'folders', folderId), {
      name: sanitizeInputName(name, 200),
      color: (color || existingColor).slice(0, 32),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function moveFolderRecord(folderId: string, targetParentId: string): Promise<void> {
  const path = `folders/${folderId}`;
  try {
    await updateDoc(doc(db, 'folders', folderId), {
      parentId: targetParentId,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createFileRecord(params: {
  ownerId: string;
  folderId: string;
  name: string;
  mimeType: string;
  size: number;
  storageKey: string;
}): Promise<string> {
  const id = generateId('fil');
  const cleanName = sanitizeInputName(params.name, 255);
  const ext = getExtension(cleanName);
  const mime = (params.mimeType || 'application/octet-stream').slice(0, 160);
  const category = classifyCategory(cleanName, mime);
  const path = `files/${id}`;

  try {
    await setDoc(doc(db, 'files', id), {
      id,
      ownerId: params.ownerId,
      folderId: params.folderId || 'root',
      name: cleanName,
      extension: ext,
      mimeType: mime,
      category,
      size: params.size,
      storageKey: params.storageKey,
      isFavorite: false,
      isShared: false,
      shareToken: '',
      description: '',
      publicationStatus: 'private',
      passwordProtected: false,
      allowDownload: true,
      publishedAt: '',
      lastAccessedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function renameFileRecord(file: FileRecord, newName: string): Promise<void> {
  const cleanName = sanitizeInputName(newName, 255);
  const newExt = getExtension(cleanName);
  const newCat = classifyCategory(cleanName, file.mimeType);
  const path = `files/${file.id}`;
  try {
    await renameBlobMetaOnServer(file.storageKey, cleanName, newCat);
    await updateDoc(doc(db, 'files', file.id), {
      name: cleanName,
      extension: newExt,
      category: newCat,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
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
  const cleanName = params.name ? sanitizeInputName(params.name, 255) : params.file.name;
  const ext = getExtension(cleanName);
  const nameChanged = cleanName !== params.file.name;

  if (nameChanged) {
    await renameBlobMetaOnServer(params.file.storageKey, cleanName, params.category);
  }

  const synced = await syncPublicationOnServer({
    fileId: params.file.id,
    storageKey: params.file.storageKey,
    name: cleanName,
    extension: ext,
    mimeType: params.file.mimeType,
    category: params.category,
    size: params.file.size,
    description: params.description.slice(0, 2000),
    publicationStatus: params.publicationStatus,
    allowDownload: params.allowDownload,
    passwordAction: params.passwordAction,
    password: params.password,
    publisherDisplayName: params.publisherDisplayName,
    publisherPhotoURL: params.publisherPhotoURL,
  });

  const path = `files/${params.file.id}`;
  try {
    await updateDoc(doc(db, 'files', params.file.id), {
      name: cleanName,
      extension: ext,
      description: synced.publication.description,
      category: synced.publication.category,
      publicationStatus: synced.publication.publicationStatus,
      passwordProtected: synced.publication.passwordProtected,
      allowDownload: synced.publication.allowDownload,
      publishedAt: synced.publication.publishedAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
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
  await bulkUpdatePublicationsOnServer({
    items: params.files.map((f) => ({
      fileId: f.id,
      storageKey: f.storageKey,
      name: f.name,
      extension: f.extension,
      mimeType: f.mimeType,
      category: f.category,
    })),
    publicationStatus: params.publicationStatus,
    allowDownload: params.allowDownload,
    passwordAction: params.passwordAction,
    publisherDisplayName: params.publisherDisplayName,
    publisherPhotoURL: params.publisherPhotoURL,
  });

  const nowIso = new Date().toISOString();
  try {
    const batch = writeBatch(db);
    for (const file of params.files) {
      batch.update(doc(db, 'files', file.id), {
        description: file.description || '',
        category: file.category,
        publicationStatus: params.publicationStatus,
        passwordProtected: params.passwordAction === 'remove' ? false : Boolean(file.passwordProtected),
        allowDownload: typeof params.allowDownload === 'boolean' ? params.allowDownload : file.allowDownload ?? true,
        publishedAt: params.publicationStatus === 'private' ? '' : file.publishedAt || nowIso,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'files');
  }
}

export async function moveFilesBatch(fileIds: string[], targetFolderId: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    for (const id of fileIds) {
      batch.update(doc(db, 'files', id), {
        folderId: targetFolderId,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'files');
  }
}

export async function copyFilesBatch(
  ownerId: string,
  files: FileRecord[],
  targetFolderId: string
): Promise<void> {
  for (const file of files) {
    const copyName = file.folderId === targetFolderId ? `Copy of ${file.name}` : file.name;
    const newStorageKey = await copyBlobOnServer(file.storageKey, copyName);
    await createFileRecord({
      ownerId,
      folderId: targetFolderId,
      name: copyName,
      mimeType: file.mimeType,
      size: file.size,
      storageKey: newStorageKey,
    });
  }
}

export async function copyFolderCascade(
  ownerId: string,
  sourceFolder: FolderRecord,
  targetParentId: string,
  allFolders: FolderRecord[],
  allFiles: FileRecord[]
): Promise<void> {
  const copyName = sourceFolder.parentId === targetParentId ? `Copy of ${sourceFolder.name}` : sourceFolder.name;
  const newFolder = await createFolderRecord(ownerId, copyName, targetParentId, sourceFolder.color);

  const directFiles = allFiles.filter((f) => f.folderId === sourceFolder.id);
  await copyFilesBatch(ownerId, directFiles, newFolder.id);

  const childFolders = allFolders.filter((f) => f.parentId === sourceFolder.id);
  for (const child of childFolders) {
    await copyFolderCascade(ownerId, child, newFolder.id, allFolders, allFiles);
  }
}

export async function toggleFavoriteFilesBatch(files: FileRecord[], isFavorite: boolean): Promise<void> {
  try {
    const batch = writeBatch(db);
    for (const file of files) {
      batch.update(doc(db, 'files', file.id), {
        isFavorite,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'files');
  }
}

export async function touchFileLastAccessed(fileId: string): Promise<void> {
  const path = `files/${fileId}`;
  try {
    await updateDoc(doc(db, 'files', fileId), {
      lastAccessedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFilesBatch(files: FileRecord[]): Promise<void> {
  for (const file of files) {
    await deleteBlobOnServer(file.storageKey);
    if (file.shareToken) {
      try {
        await revokeShareOnServer(file.shareToken);
        await deleteDoc(doc(db, 'shares', file.shareToken));
      } catch { /* ignore if already removed */ }
    }
    const path = `files/${file.id}`;
    try {
      await deleteDoc(doc(db, 'files', file.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
}

export async function deleteFolderCascade(
  folder: FolderRecord,
  allFolders: FolderRecord[],
  allFiles: FileRecord[]
): Promise<void> {
  const folderIds = new Set<string>([folder.id]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const candidate of allFolders) {
      if (folderIds.has(candidate.parentId) && !folderIds.has(candidate.id)) {
        folderIds.add(candidate.id);
        expanded = true;
      }
    }
  }

  const nestedFiles = allFiles.filter((f) => folderIds.has(f.folderId));
  await deleteFilesBatch(nestedFiles);

  for (const fid of folderIds) {
    const targetFolder = allFolders.find((f) => f.id === fid);
    if (targetFolder?.shareToken) {
      try {
        await revokeShareOnServer(targetFolder.shareToken);
        await deleteDoc(doc(db, 'shares', targetFolder.shareToken));
      } catch { /* ignore */ }
    }
    const path = `folders/${fid}`;
    try {
      await deleteDoc(doc(db, 'folders', fid));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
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
  const resourceIds = params.files.slice(0, 50).map((f) => f.id);
  const sharePath = `shares/${shareToken}`;

  await syncShareToServer({
    shareToken,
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
  });

  try {
    const ref = doc(db, 'shares', shareToken);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        permission: params.permission,
        enabled: params.enabled,
        expiresAt: params.expiresAt,
        title: sanitizeInputName(params.title, 255),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        shareToken,
        ownerId: params.ownerId,
        resourceType: params.resourceType,
        resourceId: params.resourceId,
        resourceIds,
        title: sanitizeInputName(params.title, 255),
        permission: params.permission,
        enabled: params.enabled,
        expiresAt: params.expiresAt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (params.resourceType === 'file') {
      await updateDoc(doc(db, 'files', params.resourceId), {
        isShared: params.enabled,
        shareToken,
        updatedAt: serverTimestamp(),
      });
    } else if (params.resourceType === 'folder') {
      await updateDoc(doc(db, 'folders', params.resourceId), {
        isShared: params.enabled,
        shareToken,
        updatedAt: serverTimestamp(),
      });
    }
    return shareToken;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, sharePath);
  }
}

export async function revokeAndDeleteShare(
  share: ShareLinkRecord
): Promise<void> {
  await revokeShareOnServer(share.shareToken);
  const sharePath = `shares/${share.shareToken}`;
  try {
    await deleteDoc(doc(db, 'shares', share.shareToken));
    if (share.resourceType === 'file') {
      await updateDoc(doc(db, 'files', share.resourceId), {
        isShared: false,
        shareToken: '',
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    } else if (share.resourceType === 'folder') {
      await updateDoc(doc(db, 'folders', share.resourceId), {
        isShared: false,
        shareToken: '',
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, sharePath);
  }
}

export async function deleteAccountDataAndVault(
  user: User,
  folders: FolderRecord[],
  files: FileRecord[],
  shares: ShareLinkRecord[]
): Promise<void> {
  await purgeUserVaultOnServer();
  for (const s of shares) {
    await deleteDoc(doc(db, 'shares', s.shareToken)).catch(() => undefined);
  }
  for (const f of files) {
    await deleteDoc(doc(db, 'files', f.id)).catch(() => undefined);
  }
  for (const fld of folders) {
    await deleteDoc(doc(db, 'folders', fld.id)).catch(() => undefined);
  }
  await deleteDoc(doc(db, 'users', user.uid)).catch(() => undefined);
  await user.delete();
}
