import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, sendEmailVerification, signOut, type User } from 'firebase/auth';
import { Cloud, MailWarning, Moon, RefreshCw, Sun, Upload } from 'lucide-react';
import { ActionModalsWrapper } from './components/ActionModalsWrapper';
import { AuthView } from './components/AuthView';
import { BottomDock } from './components/BottomDock';
import { BulkActionToolbar, type BulkActionType } from './components/BulkActionToolbar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FileAnalyticsModal } from './components/FileAnalyticsModal';
import type { FileActionType } from './components/FileActionMenu';
import { FileManagerView } from './components/FileManagerView';
import { FilePreviewModal } from './components/FilePreviewModal';
import type { FolderActionType } from './components/FolderActionMenu';
import type { GlobalFileActionType } from './components/GlobalFileActionMenu';
import { GlobalView } from './components/GlobalView';
import { HomeDashboard } from './components/HomeDashboard';
import { ProfileSettingsView } from './components/ProfileSettingsView';
import { PublicFileDetailsView } from './components/PublicFileDetailsModal';
import { PublisherProfileView } from './components/PublisherProfileModal';
import { PublicShareView } from './components/PublicShareView';
import { PublishSettingsModal } from './components/PublishSettingsModal';
import { RecentView } from './components/RecentView';
import { ReportFileModal } from './components/ReportFileModal';
import { SharedView } from './components/SharedView';
import { ShareModal } from './components/ShareModal';
import { ToastContainer } from './components/ToastContainer';
import { UploadQueueDrawer } from './components/UploadQueueDrawer';
import { generateId, getPublicFileUrl, getShareUrl } from './lib/fileUtils';
import { auth } from './lib/firebase';
import { getDictionary } from './lib/i18n';
import {
  bulkUpdateFilePublicationStatus,
  copyFilesBatch,
  copyFolderCascade,
  createFileRecord,
  createFolderRecord,
  createOrUpdateShareLink,
  deleteAccountDataAndVault,
  deleteFilesBatch,
  deleteFolderCascade,
  ensureUserProfile,
  moveFilesBatch,
  moveFolderRecord,
  renameFileRecord,
  renameFolderRecord,
  revokeAndDeleteShare,
  subscribeUserFiles,
  subscribeUserFolders,
  subscribeUserShares,
  toggleFavoriteFilesBatch,
  touchFileLastAccessed,
  updateFilePublicationSettings,
  updateUserPreferences,
  updateUserProfileInfo,
  updateUserPublicProfileSettings,
} from './services/firestoreService';
import {
  downloadSingleFile,
  downloadZipArchive,
  recordPublicFileView,
  triggerDownloadUrl,
  uploadFileToVault,
} from './services/storageApi';
import type {
  FileRecord,
  FilterType,
  FolderRecord,
  LanguageCode,
  NavTab,
  PublicationStatus,
  PublicFileCard,
  ShareLinkRecord,
  SortDirection,
  SortField,
  ThemeMode,
  ToastMessage,
  UploadTask,
  UserProfile,
  ViewMode,
} from './types/storage';

type ModalState =
  | { type: 'none' }
  | { type: 'newFolder'; parentId: string }
  | { type: 'renameFile'; file: FileRecord }
  | { type: 'renameFolder'; folder: FolderRecord }
  | { type: 'moveFiles'; files: FileRecord[] }
  | { type: 'copyFiles'; files: FileRecord[] }
  | { type: 'moveFolder'; folder: FolderRecord }
  | { type: 'copyFolder'; folder: FolderRecord }
  | { type: 'fileInfo'; file: FileRecord }
  | { type: 'deleteFiles'; files: FileRecord[] }
  | { type: 'deleteFolder'; folder: FolderRecord };

function extractShareTokenFromPath(pathname: string): string | null {
  const match = /^\/s\/([a-zA-Z0-9_-]{6,128})\/?$/.exec(pathname);
  return match ? match[1] : null;
}

function extractPublicFileIdFromPath(pathname: string): string | null {
  const match = /^\/f\/([a-zA-Z0-9_-]{4,128})\/?$/.exec(pathname);
  return match ? match[1] : null;
}

function extractPublicProfileFromPath(pathname: string): string | null {
  const match = /^\/u\/([a-zA-Z0-9_-]{2,128})\/?$/.exec(pathname);
  return match ? match[1] : null;
}

export default function App() {
  const [publicShareToken, setPublicShareToken] = useState<string | null>(() =>
    extractShareTokenFromPath(window.location.pathname)
  );
  const [standaloneFileId, setStandaloneFileId] = useState<string | null>(() =>
    extractPublicFileIdFromPath(window.location.pathname)
  );
  const [standaloneProfileId, setStandaloneProfileId] = useState<string | null>(() =>
    extractPublicProfileFromPath(window.location.pathname)
  );
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);

  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [files, setFiles] = useState<FileRecord[]>([]);
  const [shares, setShares] = useState<ShareLinkRecord[]>([]);
  const [dataError, setDataError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [currentFolderId, setCurrentFolderId] = useState<string>('root');
  const [filter, setFilter] = useState<FilterType>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const lastSelectedIdRef = useRef<string | null>(null);

  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [modalState, setModalState] = useState<ModalState>({ type: 'none' });
  const [previewState, setPreviewState] = useState<{
    files: FileRecord[];
    index: number;
    resolveStreamUrl?: (file: FileRecord, download: boolean) => Promise<string>;
    allowDownload?: boolean;
  } | null>(null);
  const [shareModalState, setShareModalState] = useState<{
    resourceType: 'file' | 'folder' | 'collection';
    resourceId: string;
    title: string;
    files: FileRecord[];
    existingShare?: ShareLinkRecord;
  } | null>(null);

  const [pubRefreshSignal, setPubRefreshSignal] = useState(0);
  const [publishModal, setPublishModal] = useState<{
    file: FileRecord;
    initialFocus?: 'info' | 'description' | 'category' | 'status' | 'password' | 'permissions';
  } | null>(null);
  const [publicDetailsModal, setPublicDetailsModal] = useState<{
    fileId: string;
    initialFile?: PublicFileCard;
  } | null>(null);
  const [analyticsModal, setAnalyticsModal] = useState<{ fileId: string; fileName: string } | null>(
    null
  );
  const [reportModal, setReportModal] = useState<{ fileId: string; fileName: string } | null>(null);
  const [publisherProfileModal, setPublisherProfileModal] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const pushToast = useCallback((type: ToastMessage['type'], title: string, description?: string) => {
    const id = generateId('tst');
    setToasts((prev) => [...prev, { id, type, title, description }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  // Listen to browser navigation for /s/:shareToken, /f/:fileId, /u/:identifier
  useEffect(() => {
    const onPop = () => {
      setPublicShareToken(extractShareTokenFromPath(window.location.pathname));
      setStandaloneFileId(extractPublicFileIdFromPath(window.location.pathname));
      setStandaloneProfileId(extractPublicProfileFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Apply light/dark theme to <html>
  useEffect(() => {
    const mode = profile?.theme || 'system';
    const root = document.documentElement;
    const apply = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldDark = mode === 'dark' || (mode === 'system' && prefersDark);
      root.classList.toggle('dark', shouldDark);
    };
    apply();
    if (mode === 'system') {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      mql.addEventListener('change', apply);
      return () => mql.removeEventListener('change', apply);
    }
  }, [profile?.theme]);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setProfile(null);
        setFolders([]);
        setFiles([]);
        setShares([]);
        setSelectedIds(new Set());
      }
    });
    return () => unsub();
  }, []);

  // Load profile + real-time Firestore subscriptions when authenticated
  useEffect(() => {
    if (!firebaseUser) return;
    let active = true;
    setDataError(null);

    void ensureUserProfile(firebaseUser)
      .then((p) => {
        if (active) setProfile(p);
      })
      .catch((err) => {
        if (active) setDataError(err instanceof Error ? err.message : 'Failed to load user profile.');
      });

    const unsubFolders = subscribeUserFolders(
      firebaseUser.uid,
      (list) => setFolders(list),
      (err) => setDataError(err.message)
    );
    const unsubFiles = subscribeUserFiles(
      firebaseUser.uid,
      (list) => setFiles(list),
      (err) => setDataError(err.message)
    );
    const unsubShares = subscribeUserShares(
      firebaseUser.uid,
      (list) => setShares(list),
      (err) => setDataError(err.message)
    );

    return () => {
      active = false;
      unsubFolders();
      unsubFiles();
      unsubShares();
    };
  }, [firebaseUser]);

  // Execute a single upload task cleanly
  const runUploadTask = useCallback(
    async (task: UploadTask) => {
      if (!firebaseUser) return;
      const controller = new AbortController();

      setUploadTasks((prev) =>
        prev.map((t) =>
          t.localId === task.localId
            ? { ...t, status: 'uploading', error: undefined, abortController: controller }
            : t
        )
      );

      try {
        const result = await uploadFileToVault(task.file, {
          signal: controller.signal,
          onProgress: (uploadedBytes, totalBytes) => {
            const pct = totalBytes > 0 ? Math.min(99, Math.round((uploadedBytes / totalBytes) * 100)) : 99;
            setUploadTasks((prev) =>
              prev.map((t) =>
                t.localId === task.localId ? { ...t, uploadedBytes, progress: pct } : t
              )
            );
          },
        });

        setUploadTasks((prev) =>
          prev.map((t) =>
            t.localId === task.localId ? { ...t, status: 'finalizing', progress: 99 } : t
          )
        );

        await createFileRecord({
          ownerId: firebaseUser.uid,
          folderId: task.folderId || 'root',
          name: result.fileName || task.fileName,
          mimeType: result.mimeType || task.file.type || 'application/octet-stream',
          size: result.size,
          storageKey: result.storageKey,
        });

        setUploadTasks((prev) =>
          prev.map((t) =>
            t.localId === task.localId
              ? { ...t, status: 'completed', uploadedBytes: t.size, progress: 100 }
              : t
          )
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setUploadTasks((prev) =>
            prev.map((t) => (t.localId === task.localId ? { ...t, status: 'cancelled' } : t))
          );
          return;
        }
        const message = err instanceof Error ? err.message : 'Upload failed.';
        setUploadTasks((prev) =>
          prev.map((t) =>
            t.localId === task.localId ? { ...t, status: 'failed', error: message } : t
          )
        );
        pushToast('error', `Upload failed: ${task.fileName}`, message);
      }
    },
    [firebaseUser, pushToast]
  );

  const enqueueFiles = useCallback(
    async (incoming: Array<{ file: File; folderId: string }>) => {
      if (!firebaseUser) return;
      if (!firebaseUser.emailVerified) {
        pushToast('error', 'Email verification required', 'Please verify your email address before uploading files.');
        return;
      }

      const newTasks: UploadTask[] = incoming.map(({ file, folderId }) => ({
        localId: generateId('up'),
        file,
        fileName: file.name,
        folderId,
        size: file.size,
        uploadedBytes: 0,
        progress: 0,
        status: 'queued',
      }));

      setUploadTasks((prev) => [...newTasks, ...prev]);

      // Run up to 3 concurrent uploads
      const queue = [...newTasks];
      const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
        while (queue.length > 0) {
          const next = queue.shift();
          if (next) await runUploadTask(next);
        }
      });
      await Promise.all(workers);
    },
    [firebaseUser, pushToast, runUploadTask]
  );

  const handleStandardFileUpload = async (fileList: FileList | File[], targetFolderId?: string) => {
    if (!firebaseUser) return;
    const arr = Array.from(fileList);
    if (arr.length === 0) return;

    const folderCache = new Map<string, string>();
    const destinationBase = targetFolderId || currentFolderId || 'root';
    const items: Array<{ file: File; folderId: string }> = [];

    for (const file of arr) {
      const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      if (relPath && relPath.includes('/')) {
        const parts = relPath.split('/').filter(Boolean);
        parts.pop(); // remove filename
        let parent = destinationBase;
        let pathKey = destinationBase;
        for (const seg of parts) {
          pathKey = `${pathKey}/${seg}`;
          if (folderCache.has(pathKey)) {
            parent = folderCache.get(pathKey)!;
          } else {
            const existing = folders.find((f) => f.parentId === parent && f.name === seg);
            if (existing) {
              parent = existing.id;
            } else {
              const created = await createFolderRecord(firebaseUser.uid, seg, parent);
              parent = created.id;
            }
            folderCache.set(pathKey, parent);
          }
        }
        items.push({ file, folderId: parent });
      } else {
        items.push({ file, folderId: destinationBase });
      }
    }

    await enqueueFiles(items);
  };

  const handleDropEntries = async (dataTransfer: DataTransfer, targetFolderId: string) => {
    if (!firebaseUser) return;
    const dtItems = Array.from(dataTransfer.items || []);
    const entries = dtItems
      .map((item) => item.webkitGetAsEntry?.())
      .filter((e): e is FileSystemEntry => Boolean(e));

    if (entries.length === 0) {
      if (dataTransfer.files?.length) {
        await handleStandardFileUpload(dataTransfer.files, targetFolderId);
      }
      return;
    }

    const collected: Array<{ file: File; folderId: string }> = [];

    const walkEntry = async (entry: FileSystemEntry, parentFolderId: string): Promise<void> => {
      if (entry.isFile) {
        const fileEntry = entry as FileSystemFileEntry;
        const file = await new Promise<File>((resolve, reject) => fileEntry.file(resolve, reject));
        collected.push({ file, folderId: parentFolderId });
      } else if (entry.isDirectory) {
        const dirEntry = entry as FileSystemDirectoryEntry;
        const existing = folders.find((f) => f.parentId === parentFolderId && f.name === entry.name);
        const created = existing || (await createFolderRecord(firebaseUser.uid, entry.name, parentFolderId));
        const reader = dirEntry.createReader();
        const readAll = async (): Promise<FileSystemEntry[]> => {
          const all: FileSystemEntry[] = [];
          while (true) {
            const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
              reader.readEntries(resolve, reject)
            );
            if (batch.length === 0) break;
            all.push(...batch);
          }
          return all;
        };
        const children = await readAll();
        for (const child of children) {
          await walkEntry(child, created.id);
        }
      }
    };

    for (const entry of entries) {
      await walkEntry(entry, targetFolderId || 'root');
    }
    if (collected.length > 0) {
      await enqueueFiles(collected);
    }
  };

  const openFilePreview = (file: FileRecord, orderedList?: FileRecord[]) => {
    const list = orderedList && orderedList.length > 0 ? orderedList : [file];
    const idx = Math.max(0, list.findIndex((f) => f.id === file.id));
    setPreviewState({ files: list, index: idx });
    void touchFileLastAccessed(file.id).catch(() => undefined);
  };

  const getFilesInsideFolderTree = (folderId: string): FileRecord[] => {
    const folderIds = new Set<string>([folderId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const fld of folders) {
        if (folderIds.has(fld.parentId) && !folderIds.has(fld.id)) {
          folderIds.add(fld.id);
          changed = true;
        }
      }
    }
    return files.filter((f) => folderIds.has(f.folderId));
  };

  const handleFileAction = async (action: FileActionType, file: FileRecord) => {
    if (!firebaseUser) return;
    try {
      if (action === 'open') {
        openFilePreview(file, files.filter((f) => f.folderId === file.folderId));
      } else if (action === 'download') {
        await downloadSingleFile(file.storageKey, file.name, file.mimeType);
        void touchFileLastAccessed(file.id).catch(() => undefined);
      } else if (action === 'zip') {
        await downloadZipArchive(
          [{ storageKey: file.storageKey, name: file.name }],
          `${file.name}.zip`
        );
        pushToast('success', 'ZIP archive ready', `${file.name}.zip download started.`);
      } else if (action === 'share') {
        const existingShare = shares.find((s) => s.shareToken === file.shareToken);
        setShareModalState({
          resourceType: 'file',
          resourceId: file.id,
          title: file.name,
          files: [file],
          existingShare,
        });
      } else if (action === 'copyLink') {
        const existingShare = shares.find((s) => s.shareToken === file.shareToken && s.enabled);
        const token =
          existingShare?.shareToken ||
          (await createOrUpdateShareLink({
            ownerId: firebaseUser.uid,
            existingToken: file.shareToken || undefined,
            resourceType: 'file',
            resourceId: file.id,
            title: file.name,
            permission: 'download',
            enabled: true,
            expiresAt: '',
            files: [file],
          }));
        const url = getShareUrl(token);
        await navigator.clipboard.writeText(url);
        pushToast('success', 'Share link copied', url);
      } else if (action === 'publish') {
        setPublishModal({ file });
      } else if (action === 'analytics') {
        setAnalyticsModal({ fileId: file.id, fileName: file.name });
      } else if (action === 'rename') {
        setModalState({ type: 'renameFile', file });
      } else if (action === 'move') {
        setModalState({ type: 'moveFiles', files: [file] });
      } else if (action === 'copy') {
        setModalState({ type: 'copyFiles', files: [file] });
      } else if (action === 'info') {
        setModalState({ type: 'fileInfo', file });
      } else if (action === 'favorite') {
        await toggleFavoriteFilesBatch([file], !file.isFavorite);
        pushToast(
          'success',
          file.isFavorite ? 'Removed from favorites' : 'Added to favorites',
          file.name
        );
      } else if (action === 'delete') {
        setModalState({ type: 'deleteFiles', files: [file] });
      }
    } catch (err) {
      pushToast('error', 'Action failed', err instanceof Error ? err.message : 'Unexpected error');
    }
  };

  const resolveOwnedFileFromPublic = (card: PublicFileCard): FileRecord => {
    const match = files.find((f) => f.id === card.fileId);
    if (match) return match;
    return {
      id: card.fileId,
      ownerId: card.ownerId,
      folderId: 'root',
      name: card.name,
      extension: card.extension,
      mimeType: card.mimeType,
      category: card.category,
      size: card.size,
      storageKey: '',
      isFavorite: false,
      isShared: true,
      shareToken: '',
      description: card.description,
      publicationStatus: card.publicationStatus,
      passwordProtected: card.passwordProtected,
      allowDownload: card.allowDownload,
      publishedAt: card.publishedAt,
      lastAccessedAt: card.updatedAt,
      createdAt: card.createdAt,
      updatedAt: card.updatedAt,
    };
  };

  const handleGlobalAction = async (action: GlobalFileActionType, card: PublicFileCard) => {
    try {
      const publicUrl = getPublicFileUrl(card.fileId);
      if (action === 'open') {
        setPublicDetailsModal({ fileId: card.fileId, initialFile: card });
        return;
      }
      if (action === 'preview') {
        if (card.passwordProtected) {
          setPublicDetailsModal({ fileId: card.fileId, initialFile: card });
          return;
        }
        const rec = resolveOwnedFileFromPublic(card);
        void recordPublicFileView(card.fileId);
        setPreviewState({
          files: [rec],
          index: 0,
          allowDownload: card.allowDownload,
          resolveStreamUrl: async (_f, download) =>
            `/api/public/files/${encodeURIComponent(card.fileId)}/stream${download ? '?download=1' : ''}`,
        });
        return;
      }
      if (action === 'download') {
        if (card.passwordProtected) {
          setPublicDetailsModal({ fileId: card.fileId, initialFile: card });
          return;
        }
        if (!card.allowDownload) {
          pushToast('info', 'Downloads disabled', 'The publisher disabled downloads for this file.');
          return;
        }
        triggerDownloadUrl(
          `/api/public/files/${encodeURIComponent(card.fileId)}/stream?download=1`,
          card.name
        );
        setPubRefreshSignal((n) => n + 1);
        return;
      }
      if (action === 'copyPublicLink') {
        await navigator.clipboard.writeText(publicUrl);
        pushToast('success', 'Public link copied', publicUrl);
        return;
      }
      if (action === 'share') {
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
          try {
            await navigator.share({
              title: card.name,
              text: card.description || `Check out ${card.name} on StrataVault`,
              url: publicUrl,
            });
            return;
          } catch {
            // fallback to clipboard
          }
        }
        await navigator.clipboard.writeText(publicUrl);
        pushToast('success', 'Public link copied for sharing', publicUrl);
        return;
      }
      if (action === 'viewPublisherProfile') {
        setPublisherProfileModal(card.publisher.username || card.publisher.uid);
        return;
      }
      if (action === 'report') {
        setReportModal({ fileId: card.fileId, fileName: card.name });
        return;
      }

      // Owner actions
      if (!firebaseUser || card.ownerId !== firebaseUser.uid) {
        pushToast('error', 'Unauthorized', 'Only the file owner can perform this action.');
        return;
      }
      const owned = resolveOwnedFileFromPublic(card);
      if (action === 'rename') {
        setModalState({ type: 'renameFile', file: owned });
      } else if (action === 'editInfo') {
        setPublishModal({ file: owned, initialFocus: 'info' });
      } else if (action === 'changeDescription') {
        setPublishModal({ file: owned, initialFocus: 'description' });
      } else if (action === 'changeCategory') {
        setPublishModal({ file: owned, initialFocus: 'category' });
      } else if (action === 'changeStatus') {
        setPublishModal({ file: owned, initialFocus: 'status' });
      } else if (action === 'setPassword') {
        setPublishModal({ file: owned, initialFocus: 'password' });
      } else if (action === 'configurePermissions') {
        setPublishModal({ file: owned, initialFocus: 'permissions' });
      } else if (action === 'viewAnalytics') {
        setAnalyticsModal({ fileId: card.fileId, fileName: card.name });
      } else if (action === 'unpublish') {
        await updateFilePublicationSettings({
          file: owned,
          name: owned.name,
          description: owned.description || '',
          category: owned.category,
          publicationStatus: 'private',
          allowDownload: owned.allowDownload ?? true,
          passwordAction: 'keep',
          publisherDisplayName: profile?.displayName || firebaseUser.displayName || 'Creator',
          publisherPhotoURL: profile?.photoURL || firebaseUser.photoURL || '',
        });
        setPubRefreshSignal((n) => n + 1);
        pushToast('success', 'File unpublished', `${owned.name} is now Private.`);
      } else if (action === 'delete') {
        setModalState({ type: 'deleteFiles', files: [owned] });
      }
    } catch (err) {
      pushToast('error', 'Action failed', err instanceof Error ? err.message : 'Unexpected error');
    }
  };

  const handleFolderAction = async (action: FolderActionType, folder: FolderRecord) => {
    if (!firebaseUser) return;
    try {
      if (action === 'open') {
        setCurrentFolderId(folder.id);
        setFilter('all');
        setSearchQuery('');
      } else if (action === 'zip') {
        const nested = getFilesInsideFolderTree(folder.id);
        if (nested.length === 0) {
          pushToast('info', 'Folder is empty', 'Add files before exporting as ZIP.');
          return;
        }
        await downloadZipArchive(
          nested.map((f) => ({ storageKey: f.storageKey, name: f.name })),
          `${folder.name}.zip`
        );
        pushToast('success', 'ZIP archive ready', `${folder.name}.zip download started.`);
      } else if (action === 'share') {
        const nested = getFilesInsideFolderTree(folder.id);
        const existingShare = shares.find((s) => s.shareToken === folder.shareToken);
        setShareModalState({
          resourceType: 'folder',
          resourceId: folder.id,
          title: folder.name,
          files: nested,
          existingShare,
        });
      } else if (action === 'copyLink') {
        const nested = getFilesInsideFolderTree(folder.id);
        if (nested.length === 0) {
          pushToast('info', 'Empty folder', 'Upload files into this folder before sharing.');
          return;
        }
        const token =
          folder.shareToken ||
          (await createOrUpdateShareLink({
            ownerId: firebaseUser.uid,
            resourceType: 'folder',
            resourceId: folder.id,
            title: folder.name,
            permission: 'download',
            enabled: true,
            expiresAt: '',
            files: nested,
          }));
        const url = getShareUrl(token);
        await navigator.clipboard.writeText(url);
        pushToast('success', 'Folder link copied', url);
      } else if (action === 'rename') {
        setModalState({ type: 'renameFolder', folder });
      } else if (action === 'move') {
        setModalState({ type: 'moveFolder', folder });
      } else if (action === 'copy') {
        setModalState({ type: 'copyFolder', folder });
      } else if (action === 'delete') {
        setModalState({ type: 'deleteFolder', folder });
      }
    } catch (err) {
      pushToast('error', 'Folder action failed', err instanceof Error ? err.message : 'Error');
    }
  };

  const handleToggleSelect = (fileId: string, shiftKey: boolean, orderedIds: string[]) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastSelectedIdRef.current && orderedIds.includes(lastSelectedIdRef.current)) {
        const start = orderedIds.indexOf(lastSelectedIdRef.current);
        const end = orderedIds.indexOf(fileId);
        const [lo, hi] = start < end ? [start, end] : [end, start];
        for (let i = lo; i <= hi; i += 1) {
          next.add(orderedIds[i]);
        }
      } else {
        if (next.has(fileId)) next.delete(fileId);
        else next.add(fileId);
      }
      lastSelectedIdRef.current = fileId;
      return next;
    });
  };

  const selectedFiles = files.filter((f) => selectedIds.has(f.id));

  const handleBulkAction = async (action: BulkActionType) => {
    if (!firebaseUser || selectedFiles.length === 0) return;
    try {
      if (action === 'open') {
        openFilePreview(selectedFiles[0], selectedFiles);
      } else if (action === 'download') {
        if (selectedFiles.length >= 5) {
          await downloadZipArchive(
            selectedFiles.map((f) => ({ storageKey: f.storageKey, name: f.name })),
            `StrataVault-${selectedFiles.length}-Files.zip`
          );
          pushToast('success', 'Bulk ZIP download started', `Packaged ${selectedFiles.length} files.`);
        } else {
          for (const f of selectedFiles) {
            await downloadSingleFile(f.storageKey, f.name, f.mimeType);
            await new Promise((r) => setTimeout(r, 220));
          }
          pushToast('success', 'Downloads started', `Downloading ${selectedFiles.length} file(s).`);
        }
      } else if (action === 'zip') {
        await downloadZipArchive(
          selectedFiles.map((f) => ({ storageKey: f.storageKey, name: f.name })),
          `StrataVault-Archive-${selectedFiles.length}.zip`
        );
        pushToast('success', 'ZIP archive generated', `${selectedFiles.length} files archived.`);
      } else if (action === 'share') {
        setShareModalState({
          resourceType: 'collection',
          resourceId: generateId('col'),
          title: `${selectedFiles.length} Selected Files`,
          files: selectedFiles,
        });
      } else if (action === 'move') {
        setModalState({ type: 'moveFiles', files: selectedFiles });
      } else if (action === 'copy') {
        setModalState({ type: 'copyFiles', files: selectedFiles });
      } else if (action === 'favorite') {
        const allFav = selectedFiles.every((f) => f.isFavorite);
        await toggleFavoriteFilesBatch(selectedFiles, !allFav);
        pushToast(
          'success',
          allFav ? 'Removed from favorites' : 'Added to favorites',
          `Updated ${selectedFiles.length} file(s).`
        );
      } else if (action === 'delete') {
        setModalState({ type: 'deleteFiles', files: selectedFiles });
      }
    } catch (err) {
      pushToast('error', 'Bulk action failed', err instanceof Error ? err.message : 'Unexpected error');
    }
  };

  // Public Share View route (/s/:shareToken)
  if (publicShareToken) {
    return (
      <ErrorBoundary>
        <PublicShareView
          shareToken={publicShareToken}
          onGoHome={() => {
            window.history.pushState({}, '', '/');
            setPublicShareToken(null);
          }}
        />
      </ErrorBoundary>
    );
  }

  // Standalone Public File Details route (/f/:fileId)
  if (standaloneFileId) {
    return (
      <ErrorBoundary>
        <PublicFileDetailsView
          fileId={standaloneFileId}
          currentUserUid={firebaseUser?.uid}
          standalone
          onCloseOrBack={() => {
            window.history.pushState({}, '', '/');
            setStandaloneFileId(null);
            setActiveTab('global');
          }}
          onOpenPreview={(file, resolveStreamUrl, allowDownload) => {
            setPreviewState({
              files: [file],
              index: 0,
              resolveStreamUrl,
              allowDownload,
            });
          }}
          onViewPublisher={(identifier) => {
            window.history.pushState({}, '', `/u/${encodeURIComponent(identifier)}`);
            setStandaloneFileId(null);
            setStandaloneProfileId(identifier);
          }}
          onReport={(fileId, fileName) => setReportModal({ fileId, fileName })}
          onManageAsOwner={
            firebaseUser
              ? (fid, act) => {
                  window.history.pushState({}, '', '/');
                  setStandaloneFileId(null);
                  setActiveTab('global');
                  const matched = files.find((f) => f.id === fid);
                  if (act === 'analytics') {
                    setAnalyticsModal({ fileId: fid, fileName: matched?.name || 'File' });
                  } else if (matched) {
                    setPublishModal({ file: matched });
                  }
                }
              : undefined
          }
        />
        {previewState && (
          <FilePreviewModal
            files={previewState.files}
            initialIndex={previewState.index}
            allowDownload={previewState.allowDownload}
            resolveStreamUrl={previewState.resolveStreamUrl}
            onClose={() => setPreviewState(null)}
          />
        )}
        {reportModal && (
          <ReportFileModal
            fileId={reportModal.fileId}
            fileName={reportModal.fileName}
            onSubmitted={() => pushToast('success', 'Report submitted', 'Thank you for helping keep Global safe.')}
            onClose={() => setReportModal(null)}
          />
        )}
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </ErrorBoundary>
    );
  }

  // Standalone Public Publisher Profile route (/u/:identifier)
  if (standaloneProfileId) {
    return (
      <ErrorBoundary>
        <PublisherProfileView
          identifier={standaloneProfileId}
          standalone
          onCloseOrBack={() => {
            window.history.pushState({}, '', '/');
            setStandaloneProfileId(null);
            setActiveTab('global');
          }}
          onSelectFile={(card) => {
            window.history.pushState({}, '', `/f/${encodeURIComponent(card.fileId)}`);
            setStandaloneProfileId(null);
            setStandaloneFileId(card.fileId);
          }}
        />
      </ErrorBoundary>
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#090D16]">
        <div className="h-9 w-9 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <ErrorBoundary>
        <AuthView />
      </ErrorBoundary>
    );
  }

  const activeProfile: UserProfile = profile || {
    uid: firebaseUser.uid,
    email: firebaseUser.email || '',
    displayName: firebaseUser.displayName || 'Vault User',
    photoURL: firebaseUser.photoURL || '',
    theme: 'system',
    language: 'en',
    storageQuotaBytes: 10 * 1024 * 1024 * 1024,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const dict = getDictionary(activeProfile.language);
  const isCurrentlyDark = document.documentElement.classList.contains('dark');

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100 pb-28">
        {/* Hidden File & Folder Inputs */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              void handleStandardFileUpload(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              void handleStandardFileUpload(e.target.files);
              e.target.value = '';
            }
          }}
        />

        {/* Minimal Compact Top Bar (NO SIDEBAR) */}
        <header className="sticky top-0 z-30 border-b border-slate-200/90 dark:border-slate-800 bg-white/90 dark:bg-[#111827]/90 backdrop-blur-md">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
            >
              <div className="h-8 w-8 rounded-xl bg-blue-600 flex items-center justify-center shadow-xs">
                <Cloud className="h-4 w-4 text-white" />
              </div>
              <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                StrataVault
              </span>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                aria-label="Toggle theme"
                onClick={() => {
                  const nextTheme: ThemeMode = isCurrentlyDark ? 'light' : 'dark';
                  setProfile((p) => (p ? { ...p, theme: nextTheme } : p));
                  void updateUserPreferences(firebaseUser.uid, nextTheme, activeProfile.language);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                {isCurrentlyDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                <span>{dict.actions.upload}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Content Canvas */}
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {!firebaseUser.emailVerified && (
            <div className="mb-6 rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <MailWarning className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-900 dark:text-amber-200">
                  <p className="font-semibold">Verify your email address to enable cloud writes</p>
                  <p className="mt-0.5 opacity-90">
                    Check your inbox for a Firebase verification link, then click Refresh Status.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void sendEmailVerification(firebaseUser)
                      .then(() => pushToast('success', 'Verification email sent'))
                      .catch((e) => pushToast('error', 'Failed to send email', e.message))
                  }
                  className="rounded-xl border border-amber-300 dark:border-amber-700 px-3 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-100 hover:bg-amber-100 dark:hover:bg-amber-900/40"
                >
                  Resend Email
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void firebaseUser.reload().then(() => {
                      setFirebaseUser({ ...firebaseUser } as User);
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-xl bg-amber-600 text-white px-3 py-1.5 text-xs font-medium hover:bg-amber-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh Status
                </button>
              </div>
            </div>
          )}

          {dataError && (
            <div className="mb-6 rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-xs text-red-700 dark:text-red-300">
              {dataError}
            </div>
          )}

          {activeTab === 'home' && (
            <HomeDashboard
              profile={activeProfile}
              files={files}
              folderCount={folders.length}
              shareCount={shares.filter((s) => s.enabled).length}
              onUploadFilesClick={() => fileInputRef.current?.click()}
              onUploadFolderClick={() => folderInputRef.current?.click()}
              onNewFolderClick={() => setModalState({ type: 'newFolder', parentId: 'root' })}
              onNavigateFiles={(nextFilter) => {
                if (nextFilter) setFilter(nextFilter);
                setActiveTab('files');
              }}
              onNavigateShared={() => setActiveTab('shared')}
              onPreviewFile={(file) => openFilePreview(file, files)}
              onFileAction={handleFileAction}
            />
          )}

          {activeTab === 'files' && (
            <FileManagerView
              folders={folders}
              files={files}
              currentFolderId={currentFolderId}
              onNavigateFolder={(id) => {
                setCurrentFolderId(id);
                setSelectedIds(new Set());
              }}
              filter={filter}
              onChangeFilter={(f) => {
                setFilter(f);
                setSelectedIds(new Set());
              }}
              viewMode={viewMode}
              onChangeViewMode={setViewMode}
              sortField={sortField}
              sortDirection={sortDirection}
              onChangeSort={(f, d) => {
                setSortField(f);
                setSortDirection(d);
              }}
              searchQuery={searchQuery}
              onChangeSearch={setSearchQuery}
              selectedIds={selectedIds}
              onToggleSelect={handleToggleSelect}
              onSelectAll={(ids) => setSelectedIds(new Set(ids))}
              onClearSelection={() => setSelectedIds(new Set())}
              onUploadFiles={handleStandardFileUpload}
              onDropEntries={(dt, target) => void handleDropEntries(dt, target)}
              onTriggerFilePicker={() => fileInputRef.current?.click()}
              onTriggerFolderPicker={() => folderInputRef.current?.click()}
              onNewFolderClick={() => setModalState({ type: 'newFolder', parentId: currentFolderId })}
              onPreviewFile={(file, ordered) => openFilePreview(file, ordered)}
              onFileAction={handleFileAction}
              onFolderAction={handleFolderAction}
              pubRefreshSignal={pubRefreshSignal}
              onConfigurePublication={(file) => setPublishModal({ file })}
              onViewAnalytics={(file) =>
                setAnalyticsModal({ fileId: file.id, fileName: file.name })
              }
              onOpenPublicDetails={(fileId) => setPublicDetailsModal({ fileId })}
              onBulkUpdatePublications={async (targetFiles, status, allowDownload) => {
                await bulkUpdateFilePublicationStatus({
                  files: targetFiles,
                  publicationStatus: status,
                  allowDownload,
                  publisherDisplayName: activeProfile.displayName,
                  publisherPhotoURL: activeProfile.photoURL,
                });
                setPubRefreshSignal((n) => n + 1);
                pushToast(
                  'success',
                  'Publications updated',
                  `Updated ${targetFiles.length} file(s) to ${status}.`
                );
              }}
              onBulkDeletePublications={async (targetFiles) => {
                await deleteFilesBatch(targetFiles);
                setPubRefreshSignal((n) => n + 1);
                pushToast('success', 'Deleted published files', `${targetFiles.length} file(s) deleted.`);
              }}
              onCopyPublicUrl={(url) => {
                void navigator.clipboard.writeText(url);
                pushToast('success', 'Public link copied', url);
              }}
            />
          )}

          {activeTab === 'global' && (
            <GlobalView
              currentUserUid={firebaseUser.uid}
              refreshSignal={pubRefreshSignal}
              onOpenDetails={(file) =>
                setPublicDetailsModal({ fileId: file.fileId, initialFile: file })
              }
              onViewPublisher={(identifier) => setPublisherProfileModal(identifier)}
              onAction={handleGlobalAction}
            />
          )}

          {activeTab === 'shared' && (
            <SharedView
              shares={shares}
              onCopyLink={(url) => {
                void navigator.clipboard.writeText(url);
                pushToast('success', 'Link copied to clipboard');
              }}
              onManageShare={(share) => {
                const matchedFiles =
                  share.resourceType === 'folder'
                    ? getFilesInsideFolderTree(share.resourceId)
                    : files.filter((f) => share.resourceIds.includes(f.id) || f.id === share.resourceId);
                setShareModalState({
                  resourceType: share.resourceType,
                  resourceId: share.resourceId,
                  title: share.title,
                  files: matchedFiles,
                  existingShare: share,
                });
              }}
              onRevokeShare={(share) => {
                void revokeAndDeleteShare(share)
                  .then(() => pushToast('success', 'Share link revoked'))
                  .catch((e) => pushToast('error', 'Failed to revoke link', e.message));
              }}
              onGoToFiles={() => setActiveTab('files')}
            />
          )}

          {activeTab === 'recent' && (
            <RecentView
              files={files}
              selectedIds={selectedIds}
              onToggleSelect={handleToggleSelect}
              onPreviewFile={(file, ordered) => openFilePreview(file, ordered)}
              onFileAction={handleFileAction}
              onUploadClick={() => fileInputRef.current?.click()}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileSettingsView
              profile={activeProfile}
              files={files}
              folderCount={folders.length}
              emailVerified={firebaseUser.emailVerified}
              onUpdateProfile={async (name) => {
                await updateUserProfileInfo(firebaseUser.uid, name, activeProfile.photoURL);
                setProfile((p) => (p ? { ...p, displayName: name } : p));
                pushToast('success', 'Profile updated');
              }}
              onUpdatePublicProfile={async (data) => {
                const updated = await updateUserPublicProfileSettings({
                  uid: firebaseUser.uid,
                  displayName: data.displayName,
                  username: data.username,
                  bio: data.bio,
                  photoURL: activeProfile.photoURL,
                  publicProfileEnabled: data.publicProfileEnabled,
                });
                setProfile((p) =>
                  p
                    ? {
                        ...p,
                        displayName: updated.displayName,
                        username: updated.username,
                        bio: updated.bio,
                        publicProfileEnabled: updated.discoverable,
                      }
                    : p
                );
                setPubRefreshSignal((n) => n + 1);
                pushToast('success', 'Public publisher profile saved');
              }}
              onViewPublicProfile={(identifier) => setPublisherProfileModal(identifier)}
              onChangePreferences={async (theme, language) => {
                setProfile((p) => (p ? { ...p, theme, language } : p));
                await updateUserPreferences(firebaseUser.uid, theme, language);
                pushToast('success', 'Preferences saved');
              }}
              onSignOut={async () => {
                await signOut(auth);
              }}
              onDeleteAccount={async () => {
                try {
                  await deleteAccountDataAndVault(firebaseUser, folders, files, shares);
                  pushToast('success', 'Account permanently deleted');
                } catch (err) {
                  pushToast(
                    'error',
                    'Re-authentication required',
                    err instanceof Error ? err.message : 'Sign out and sign back in before deleting your account.'
                  );
                }
              }}
            />
          )}
        </main>

        {/* Contextual Bulk Action Toolbar */}
        <BulkActionToolbar
          selectedCount={selectedFiles.length}
          totalVisibleCount={files.length}
          onAction={handleBulkAction}
          onSelectAll={() => setSelectedIds(new Set(files.map((f) => f.id)))}
          onClearSelection={() => setSelectedIds(new Set())}
        />

        {/* EXCLUSIVE BOTTOM NAVIGATION DOCK (NO SIDEBARS) */}
        <BottomDock
          activeTab={activeTab}
          onSelectTab={(tab) => {
            setActiveTab(tab);
            if (tab !== 'files' && tab !== 'recent') {
              setSelectedIds(new Set());
            }
          }}
          labels={dict.nav}
          sharedCount={shares.filter((s) => s.enabled).length}
        />

        {/* Non-blocking Upload Queue */}
        <UploadQueueDrawer
          tasks={uploadTasks}
          onCancelTask={(localId) => {
            const task = uploadTasks.find((t) => t.localId === localId);
            task?.abortController?.abort();
          }}
          onRetryTask={(localId) => {
            const task = uploadTasks.find((t) => t.localId === localId);
            if (task) void runUploadTask(task);
          }}
          onClearCompleted={() => {
            setUploadTasks((prev) =>
              prev.filter((t) => t.status === 'uploading' || t.status === 'queued' || t.status === 'finalizing')
            );
          }}
        />

        {/* Multi-file Preview Modal */}
        {previewState && (
          <FilePreviewModal
            files={previewState.files}
            initialIndex={previewState.index}
            allowDownload={previewState.allowDownload}
            resolveStreamUrl={previewState.resolveStreamUrl}
            onClose={() => setPreviewState(null)}
            onShare={
              previewState.resolveStreamUrl
                ? undefined
                : (f) => {
                    const existingShare = shares.find((s) => s.shareToken === f.shareToken);
                    setShareModalState({
                      resourceType: 'file',
                      resourceId: f.id,
                      title: f.name,
                      files: [f],
                      existingShare,
                    });
                  }
            }
          />
        )}

        {/* Sharing Modal */}
        {shareModalState && (
          <ShareModal
            ownerId={firebaseUser.uid}
            resourceType={shareModalState.resourceType}
            resourceId={shareModalState.resourceId}
            title={shareModalState.title}
            files={shareModalState.files}
            existingShare={shareModalState.existingShare}
            onClose={() => setShareModalState(null)}
            onSuccess={(msg) => pushToast('success', msg)}
            onError={(msg) => pushToast('error', 'Sharing error', msg)}
          />
        )}

        {/* Publication Settings Modal */}
        {publishModal && (
          <PublishSettingsModal
            file={publishModal.file}
            initialFocus={publishModal.initialFocus}
            onClose={() => setPublishModal(null)}
            onSave={async (payload) => {
              await updateFilePublicationSettings({
                file: publishModal.file,
                name: payload.name,
                description: payload.description,
                category: payload.category,
                publicationStatus: payload.publicationStatus,
                allowDownload: payload.allowDownload,
                passwordAction: payload.passwordAction,
                password: payload.password,
                publisherDisplayName: activeProfile.displayName,
                publisherPhotoURL: activeProfile.photoURL,
              });
              setPubRefreshSignal((n) => n + 1);
              pushToast(
                'success',
                'Publication settings saved',
                `${payload.name} is now ${payload.publicationStatus}.`
              );
            }}
          />
        )}

        {/* Public File Details Modal */}
        {publicDetailsModal && (
          <PublicFileDetailsView
            fileId={publicDetailsModal.fileId}
            initialFile={publicDetailsModal.initialFile}
            currentUserUid={firebaseUser.uid}
            onCloseOrBack={() => setPublicDetailsModal(null)}
            onOpenPreview={(file, resolveStreamUrl, allowDownload) => {
              setPreviewState({
                files: [file],
                index: 0,
                resolveStreamUrl,
                allowDownload,
              });
            }}
            onViewPublisher={(identifier) => {
              setPublicDetailsModal(null);
              setPublisherProfileModal(identifier);
            }}
            onReport={(fileId, fileName) => setReportModal({ fileId, fileName })}
            onManageAsOwner={(fid, act) => {
              const matched = files.find((f) => f.id === fid);
              setPublicDetailsModal(null);
              if (act === 'analytics') {
                setAnalyticsModal({ fileId: fid, fileName: matched?.name || 'File' });
              } else if (matched) {
                setPublishModal({ file: matched });
              }
            }}
          />
        )}

        {/* Owner File Analytics Modal */}
        {analyticsModal && (
          <FileAnalyticsModal
            fileId={analyticsModal.fileId}
            fileName={analyticsModal.fileName}
            onClose={() => setAnalyticsModal(null)}
          />
        )}

        {/* Abuse Report Modal */}
        {reportModal && (
          <ReportFileModal
            fileId={reportModal.fileId}
            fileName={reportModal.fileName}
            onSubmitted={() =>
              pushToast('success', 'Report submitted', 'Thank you for helping keep Global safe.')
            }
            onClose={() => setReportModal(null)}
          />
        )}

        {/* Public Publisher Profile Modal */}
        {publisherProfileModal && (
          <PublisherProfileView
            identifier={publisherProfileModal}
            onCloseOrBack={() => setPublisherProfileModal(null)}
            onSelectFile={(card) => {
              setPublisherProfileModal(null);
              setPublicDetailsModal({ fileId: card.fileId, initialFile: card });
            }}
          />
        )}

        {/* Folder / File Action Modals */}
        <ActionModalsWrapper
          modalState={modalState}
          folders={folders}
          allFiles={files}
          ownerId={firebaseUser.uid}
          onClose={() => setModalState({ type: 'none' })}
          onClearSelection={() => setSelectedIds(new Set())}
          onToast={pushToast}
          actions={{
            createFolderRecord,
            renameFileRecord: async (file, newName) => {
              await renameFileRecord(file, newName);
              setPubRefreshSignal((n) => n + 1);
            },
            renameFolderRecord,
            moveFilesBatch,
            copyFilesBatch,
            moveFolderRecord,
            copyFolderCascade,
            deleteFilesBatch: async (targetFiles) => {
              await deleteFilesBatch(targetFiles);
              setPubRefreshSignal((n) => n + 1);
            },
            deleteFolderCascade: async (folder, allFld, allFl) => {
              await deleteFolderCascade(folder, allFld, allFl);
              setPubRefreshSignal((n) => n + 1);
            },
          }}
        />

        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </div>
    </ErrorBoundary>
  );
}
