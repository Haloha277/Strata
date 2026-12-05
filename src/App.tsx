import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Cloud, Moon, Sun, Upload } from 'lucide-react';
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
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from './lib/firebase';
import { formatBytes, generateId, getPublicFileUrl, getShareUrl } from './lib/fileUtils';
import { getDictionary } from './lib/i18n';
import {
  bulkUpdateFilePublicationStatus,
  copyFilesBatch,
  copyFolderCascade,
  createFolderRecord,
  createOrUpdateShareLink,
  DEFAULT_FREE_QUOTA_BYTES,
  deleteAccountDataAndVault,
  deleteFilesBatch,
  deleteFolderCascade,
  ensureUserProfile,
  fetchVaultState,
  logoutAccount,
  moveFilesBatch,
  moveFolderRecord,
  renameFileRecord,
  renameFolderRecord,
  revokeAndDeleteShare,
  toggleFavoriteFilesBatch,
  touchFileLastAccessed,
  updateFilePublicationSettings,
  updateUserPreferences,
  updateUserProfileInfo,
  updateUserPublicProfileSettings,
} from './services/vaultApi';
import {
  downloadSingleFile,
  downloadZipArchive,
  evictBlobUrlCache,
  getPublicFileStreamUrl,
  recordPublicFileDownload,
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

function extractShareTokenFromPath(pathname: string): { token: string; autoDownload: boolean } | null {
  const shareMatch = /^\/s\/([a-zA-Z0-9_-]{6,128})\/?$/.exec(pathname);
  if (shareMatch) return { token: shareMatch[1], autoDownload: false };

  const fileMatch = /^\/file\/([a-zA-Z0-9_-]{4,128})\/?$/.exec(pathname);
  if (fileMatch) return { token: fileMatch[1], autoDownload: false };

  const dlMatch = /^\/download\/([a-zA-Z0-9_-]{4,128})\/?$/.exec(pathname);
  if (dlMatch) return { token: dlMatch[1], autoDownload: true };

  return null;
}

function extractPublicFileIdFromPath(pathname: string): string | null {
  const match = /^\/f\/([a-zA-Z0-9_-]{4,128})\/?$/.exec(pathname);
  return match ? match[1] : null;
}

function extractPublicProfileFromPath(pathname: string): string | null {
  const match = /^\/u\/([a-zA-Z0-9_-]{2,128})\/?$/.exec(pathname);
  return match ? match[1] : null;
}

function extractInitialTabFromPath(pathname: string): NavTab {
  if (/^\/upload\/?$/.test(pathname)) return 'files';
  if (/^\/settings\/?$/.test(pathname)) return 'profile';
  return 'home';
}

export default function App() {
  const [publicShareRoute, setPublicShareRoute] = useState<{
    token: string;
    autoDownload: boolean;
  } | null>(() => extractShareTokenFromPath(window.location.pathname));
  const [standaloneFileId, setStandaloneFileId] = useState<string | null>(() =>
    extractPublicFileIdFromPath(window.location.pathname)
  );
  const [standaloneProfileId, setStandaloneProfileId] = useState<string | null>(() =>
    extractPublicProfileFromPath(window.location.pathname)
  );
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);

  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [files, setFiles] = useState<FileRecord[]>([]);
  const [shares, setShares] = useState<ShareLinkRecord[]>([]);
  const [dataError, setDataError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>(() =>
    extractInitialTabFromPath(window.location.pathname)
  );
  const [currentFolderId, setCurrentFolderId] = useState<string>('root');
  const [filter, setFilter] = useState<FilterType>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const lastSelectedIdRef = useRef<string | null>(null);
  const lastProgressFlushRef = useRef<Map<string, { time: number; pct: number }>>(new Map());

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
    setToasts((prev) => [...prev.slice(-3), { id, type, title, description }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  // Listen to browser navigation for /s/:shareToken, /file/:id, /download/:id, /f/:fileId, /u/:identifier, /upload, /settings
  useEffect(() => {
    const onPop = () => {
      setPublicShareRoute(extractShareTokenFromPath(window.location.pathname));
      setStandaloneFileId(extractPublicFileIdFromPath(window.location.pathname));
      setStandaloneProfileId(extractPublicProfileFromPath(window.location.pathname));
      if (!extractShareTokenFromPath(window.location.pathname)) {
        setActiveTab(extractInitialTabFromPath(window.location.pathname));
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Apply light/dark theme to <html>
  useEffect(() => {
    let savedGuestTheme: ThemeMode | null = null;
    if (!profile) {
      try {
        const stored = localStorage.getItem('sv_auth_theme');
        if (stored === 'light' || stored === 'dark' || stored === 'system') {
          savedGuestTheme = stored;
        }
      } catch {
        // ignore storage errors
      }
    }
    const mode = profile?.theme || savedGuestTheme || 'system';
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
  }, [profile]);

  const refreshVaultState = useCallback(async () => {
    try {
      const state = await fetchVaultState();
      setProfile(state.profile);
      setFolders(state.folders);
      setFiles(state.files);
      setShares(state.shares);
      setDataError(null);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Failed to synchronize vault state.');
    }
  }, []);

  // Hydrate persistent Firebase Auth session on startup
  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (!active) return;
      if (!firebaseUser || !firebaseUser.emailVerified) {
        setProfile(null);
        setAuthReady(true);
        return;
      }

      void ensureUserProfile(firebaseUser)
        .then((userProfile) => {
          if (!active) return;
          setProfile(userProfile);
          setDataError(null);
        })
        .catch((err) => {
          if (!active) return;
          setDataError(err instanceof Error ? err.message : 'Failed to load user profile.');
        })
        .finally(() => {
          if (active) setAuthReady(true);
        });
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Load vault state when authenticated + sync on tab focus / periodic interval
  const currentUid = profile?.uid || null;
  useEffect(() => {
    if (!currentUid) {
      setFolders([]);
      setFiles([]);
      setShares([]);
      setSelectedIds(new Set());
      return;
    }

    void refreshVaultState();
    const onFocus = () => {
      void refreshVaultState();
    };
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(() => {
      void refreshVaultState();
    }, 30_000);

    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [currentUid, refreshVaultState]);

  // Execute a single upload task cleanly with throttled UI progress updates
  const runUploadTask = useCallback(
    async (
      task: UploadTask,
      batchContext?: {
        baseUsedBytes: number;
        completedBytes: number;
        onSucceeded: () => void;
      }
    ) => {
      if (!profile) return;
      const controller = new AbortController();
      lastProgressFlushRef.current.delete(task.localId);

      setUploadTasks((prev) =>
        prev.map((t) =>
          t.localId === task.localId
            ? { ...t, status: 'uploading', uploadedBytes: 0, progress: 0, error: undefined, abortController: controller }
            : t
        )
      );

      try {
        const res = await uploadFileToVault(task.file, {
          folderId: task.folderId || 'root',
          signal: controller.signal,
          publisherProfile: {
            displayName: profile.displayName || 'Vault User',
            username: profile.username || '',
            photoURL: profile.photoURL || '',
            storageQuotaBytes: profile.storageQuotaBytes || DEFAULT_FREE_QUOTA_BYTES,
          },
          knownUsedBytes: batchContext
            ? batchContext.baseUsedBytes + batchContext.completedBytes
            : undefined,
          onProgress: (uploadedBytes, totalBytes) => {
            const pct = totalBytes > 0 ? Math.min(99, Math.round((uploadedBytes / totalBytes) * 100)) : 99;
            const now = performance.now();
            const prev = lastProgressFlushRef.current.get(task.localId);
            if (prev && pct === prev.pct) return;
            if (prev && pct < 99 && now - prev.time < 100) return;
            lastProgressFlushRef.current.set(task.localId, { time: now, pct });

            setUploadTasks((prevTasks) =>
              prevTasks.map((t) =>
                t.localId === task.localId ? { ...t, uploadedBytes, progress: pct } : t
              )
            );
          },
        });

        if (batchContext) {
          batchContext.completedBytes += res.size;
          batchContext.onSucceeded();
        }

        if (res.file) {
          const uploadedRecord = res.file;
          setFiles((prev) => [uploadedRecord, ...prev.filter((f) => f.id !== uploadedRecord.id)]);
        }

        lastProgressFlushRef.current.delete(task.localId);
        setUploadTasks((prev) =>
          prev.map((t) =>
            t.localId === task.localId
              ? { ...t, status: 'completed', uploadedBytes: t.size, progress: 100, abortController: undefined }
              : t
          )
        );

        if (!batchContext) {
          void refreshVaultState();
        }
      } catch (err) {
        lastProgressFlushRef.current.delete(task.localId);
        if (err instanceof DOMException && err.name === 'AbortError') {
          setUploadTasks((prev) =>
            prev.map((t) =>
              t.localId === task.localId ? { ...t, status: 'cancelled', abortController: undefined } : t
            )
          );
          return;
        }
        const message = err instanceof Error ? err.message : 'Upload failed.';
        setUploadTasks((prev) =>
          prev.map((t) =>
            t.localId === task.localId
              ? { ...t, status: 'failed', error: message, abortController: undefined }
              : t
          )
        );
        pushToast('error', `Upload failed: ${task.fileName}`, message);
      }
    },
    [profile, pushToast, refreshVaultState]
  );

  const filterFilesForQuota = useCallback(
    (incoming: File[]): File[] => {
      if (!profile) return [];
      const quotaLimit = profile.storageQuotaBytes || DEFAULT_FREE_QUOTA_BYTES;
      const usedBytes = files.reduce((acc, f) => acc + f.size, 0);
      const queuedBytes = uploadTasks
        .filter((t) => t.status === 'queued' || t.status === 'uploading' || t.status === 'finalizing')
        .reduce((acc, t) => acc + t.size, 0);
      const initialRemaining = Math.max(0, quotaLimit - usedBytes - queuedBytes);

      if (initialRemaining <= 0) {
        pushToast('error', 'Storage is full', 'Delete existing files to free up space before uploading.');
        return [];
      }

      let remaining = initialRemaining;
      const accepted: File[] = [];
      let skippedCount = 0;

      for (const file of incoming) {
        if (file.size <= remaining) {
          accepted.push(file);
          remaining -= file.size;
        } else {
          skippedCount += 1;
        }
      }

      if (skippedCount > 0) {
        pushToast(
          'error',
          'Not enough storage space',
          `Skipped ${skippedCount} file(s) because only ${formatBytes(initialRemaining)} of storage remains.`
        );
      }

      return accepted;
    },
    [files, profile, pushToast, uploadTasks]
  );

  const enqueueFiles = useCallback(
    async (incoming: Array<{ file: File; folderId: string }>) => {
      if (!profile || incoming.length === 0) return;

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

      let succeededCount = 0;
      const batchContext = {
        baseUsedBytes: files.reduce((acc, f) => acc + f.size, 0),
        completedBytes: 0,
        onSucceeded: () => {
          succeededCount += 1;
        },
      };

      // Prioritize smallest files first for immediate completion; adapt concurrency to file sizes
      const queue = [...newTasks].sort((a, b) => a.size - b.size);
      const hasLargeFiles = queue.some((t) => t.size > 5 * 1024 * 1024);
      const maxWorkers = hasLargeFiles ? 2 : 5;

      const workers = Array.from({ length: Math.min(maxWorkers, queue.length) }, async () => {
        while (queue.length > 0) {
          const next = queue.shift();
          if (next) await runUploadTask(next, batchContext);
        }
      });
      await Promise.all(workers);

      if (succeededCount > 0) {
        void refreshVaultState();
      }
    },
    [files, profile, refreshVaultState, runUploadTask]
  );

  const handleStandardFileUpload = async (fileList: FileList | File[], targetFolderId?: string) => {
    if (!profile) return;
    const arr = filterFilesForQuota(Array.from(fileList));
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
              const created = await createFolderRecord(profile.uid, seg, parent);
              setFolders((prev) => [created, ...prev]);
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
    if (!profile) return;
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

    const rawEntries: Array<{ file: File; segments: string[] }> = [];

    const walkEntry = async (entry: FileSystemEntry, segments: string[]): Promise<void> => {
      if (entry.isFile) {
        const fileEntry = entry as FileSystemFileEntry;
        const file = await new Promise<File>((resolve, reject) => fileEntry.file(resolve, reject));
        rawEntries.push({ file, segments });
      } else if (entry.isDirectory) {
        const dirEntry = entry as FileSystemDirectoryEntry;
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
        const nextSegments = [...segments, entry.name];
        for (const child of children) {
          await walkEntry(child, nextSegments);
        }
      }
    };

    for (const entry of entries) {
      await walkEntry(entry, []);
    }

    const allowedSet = new Set(filterFilesForQuota(rawEntries.map((r) => r.file)));
    if (allowedSet.size === 0) return;

    const destinationBase = targetFolderId || 'root';
    const folderCache = new Map<string, string>();
    const collected: Array<{ file: File; folderId: string }> = [];

    for (const item of rawEntries) {
      if (!allowedSet.has(item.file)) continue;
      let parent = destinationBase;
      let pathKey = destinationBase;
      for (const seg of item.segments) {
        pathKey = `${pathKey}/${seg}`;
        if (folderCache.has(pathKey)) {
          parent = folderCache.get(pathKey)!;
        } else {
          const existing = folders.find((f) => f.parentId === parent && f.name === seg);
          if (existing) {
            parent = existing.id;
          } else {
            const created = await createFolderRecord(profile.uid, seg, parent);
            setFolders((prev) => [created, ...prev]);
            parent = created.id;
          }
          folderCache.set(pathKey, parent);
        }
      }
      collected.push({ file: item.file, folderId: parent });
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
    if (!profile) return;
    try {
      if (action === 'open') {
        openFilePreview(file, files.filter((f) => f.folderId === file.folderId));
      } else if (action === 'download') {
        await downloadSingleFile(file.id, file.name, file.mimeType);
        void touchFileLastAccessed(file.id).catch(() => undefined);
      } else if (action === 'zip') {
        await downloadZipArchive(
          [{ storageKey: file.id, name: file.name }],
          `${file.name}.zip`
        );
        pushToast('success', 'ZIP archive ready', `${file.name}.zip download started.`);
      } else if (action === 'share') {
        const existingShare = shares.find(
          (s) =>
            (file.shareToken && s.shareToken === file.shareToken) ||
            (s.resourceType === 'file' && s.resourceId === file.id)
        );
        setShareModalState({
          resourceType: 'file',
          resourceId: file.id,
          title: file.name,
          files: [file],
          existingShare,
        });
      } else if (action === 'copyLink') {
        const existingShare = shares.find(
          (s) =>
            (file.shareToken && s.shareToken === file.shareToken) ||
            (s.resourceType === 'file' && s.resourceId === file.id)
        );
        const isExpired = Boolean(
          existingShare?.expiresAt &&
            !Number.isNaN(Date.parse(existingShare.expiresAt)) &&
            Date.parse(existingShare.expiresAt) < Date.now()
        );
        const needsSync = !existingShare || !existingShare.enabled || isExpired;
        const token = needsSync
          ? await createOrUpdateShareLink({
              ownerId: profile.uid,
              existingToken: existingShare?.shareToken || file.shareToken || undefined,
              resourceType: 'file',
              resourceId: file.id,
              title: file.name,
              permission: existingShare?.permission || 'download',
              enabled: true,
              expiresAt: isExpired ? '' : existingShare?.expiresAt || '',
              files: [file],
            })
          : existingShare.shareToken;
        if (needsSync) await refreshVaultState();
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
        await refreshVaultState();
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
          resolveStreamUrl: async () => getPublicFileStreamUrl(card.fileId, card.mimeType),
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
        const url = await getPublicFileStreamUrl(card.fileId, card.mimeType);
        triggerDownloadUrl(url, card.name);
        void recordPublicFileDownload(card.fileId);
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
      if (!profile || card.ownerId !== profile.uid) {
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
          publisherDisplayName: profile.displayName || 'Creator',
          publisherPhotoURL: profile.photoURL || '',
        });
        await refreshVaultState();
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
    if (!profile) return;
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
          nested.map((f) => ({ storageKey: f.id, name: f.name })),
          `${folder.name}.zip`
        );
        pushToast('success', 'ZIP archive ready', `${folder.name}.zip download started.`);
      } else if (action === 'share') {
        const nested = getFilesInsideFolderTree(folder.id);
        const existingShare = shares.find(
          (s) =>
            (folder.shareToken && s.shareToken === folder.shareToken) ||
            (s.resourceType === 'folder' && s.resourceId === folder.id)
        );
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
        const existingShare = shares.find(
          (s) =>
            (folder.shareToken && s.shareToken === folder.shareToken) ||
            (s.resourceType === 'folder' && s.resourceId === folder.id)
        );
        const isExpired = Boolean(
          existingShare?.expiresAt &&
            !Number.isNaN(Date.parse(existingShare.expiresAt)) &&
            Date.parse(existingShare.expiresAt) < Date.now()
        );
        const expectedIds = nested.slice(0, 50).map((f) => f.id);
        const contentsChanged =
          !existingShare ||
          existingShare.resourceIds.length !== expectedIds.length ||
          expectedIds.some((id, idx) => existingShare.resourceIds[idx] !== id);
        const needsSync = !existingShare || !existingShare.enabled || isExpired || contentsChanged;
        const token = needsSync
          ? await createOrUpdateShareLink({
              ownerId: profile.uid,
              existingToken: existingShare?.shareToken || folder.shareToken || undefined,
              resourceType: 'folder',
              resourceId: folder.id,
              title: folder.name,
              permission: existingShare?.permission || 'download',
              enabled: true,
              expiresAt: isExpired ? '' : existingShare?.expiresAt || '',
              files: nested,
            })
          : existingShare.shareToken;
        if (needsSync) await refreshVaultState();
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
    if (!profile || selectedFiles.length === 0) return;
    try {
      if (action === 'open') {
        openFilePreview(selectedFiles[0], selectedFiles);
      } else if (action === 'download') {
        if (selectedFiles.length >= 5) {
          await downloadZipArchive(
            selectedFiles.map((f) => ({ storageKey: f.id, name: f.name })),
            `StrataVault-${selectedFiles.length}-Files.zip`
          );
          pushToast('success', 'Bulk ZIP download started', `Packaged ${selectedFiles.length} files.`);
        } else {
          for (const f of selectedFiles) {
            await downloadSingleFile(f.id, f.name, f.mimeType);
            await new Promise((r) => setTimeout(r, 220));
          }
          pushToast('success', 'Downloads started', `Downloading ${selectedFiles.length} file(s).`);
        }
      } else if (action === 'zip') {
        await downloadZipArchive(
          selectedFiles.map((f) => ({ storageKey: f.id, name: f.name })),
          `StrataVault-Archive-${selectedFiles.length}.zip`
        );
        pushToast('success', 'ZIP archive generated', `${selectedFiles.length} files archived.`);
      } else if (action === 'share') {
        if (selectedFiles.length > 50) {
          pushToast('info', 'Share link limit', 'Each collection share link supports up to 50 files.');
        }
        setShareModalState({
          resourceType: 'collection',
          resourceId: generateId('col'),
          title: `${Math.min(selectedFiles.length, 50)} Selected Files`,
          files: selectedFiles,
        });
      } else if (action === 'move') {
        setModalState({ type: 'moveFiles', files: selectedFiles });
      } else if (action === 'copy') {
        setModalState({ type: 'copyFiles', files: selectedFiles });
      } else if (action === 'favorite') {
        const allFav = selectedFiles.every((f) => f.isFavorite);
        await toggleFavoriteFilesBatch(selectedFiles, !allFav);
        await refreshVaultState();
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

  // Public Share / File / Download routes (/s/:shareToken, /file/:id, /download/:id)
  if (publicShareRoute) {
    return (
      <ErrorBoundary>
        <PublicShareView
          shareToken={publicShareRoute.token}
          autoDownload={publicShareRoute.autoDownload}
          onGoHome={() => {
            window.history.pushState({}, '', '/');
            setPublicShareRoute(null);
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
          currentUserUid={profile?.uid}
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
            profile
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

  if (!profile) {
    return (
      <ErrorBoundary>
        <AuthView
          onAuthenticated={({ user }) => {
            setProfile(user);
          }}
        />
      </ErrorBoundary>
    );
  }

  const activeProfile: UserProfile = {
    ...profile,
    storageQuotaBytes: profile.storageQuotaBytes || DEFAULT_FREE_QUOTA_BYTES,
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
                  void updateUserPreferences(activeProfile.uid, nextTheme, activeProfile.language);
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
                await refreshVaultState();
                setPubRefreshSignal((n) => n + 1);
                pushToast(
                  'success',
                  'Publications updated',
                  `Updated ${targetFiles.length} file(s) to ${status}.`
                );
              }}
              onBulkDeletePublications={async (targetFiles) => {
                await deleteFilesBatch(targetFiles);
                targetFiles.forEach((f) => evictBlobUrlCache(f.id));
                await refreshVaultState();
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
              currentUserUid={activeProfile.uid}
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
                  .then(() => {
                    void refreshVaultState();
                    pushToast('success', 'Share link revoked');
                  })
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
              onUpdateProfile={async (name) => {
                const updated = await updateUserProfileInfo(activeProfile.uid, name, activeProfile.photoURL);
                setProfile(updated);
                pushToast('success', 'Profile updated');
              }}
              onUpdatePublicProfile={async (data) => {
                const updated = await updateUserPublicProfileSettings({
                  uid: activeProfile.uid,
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
                await updateUserPreferences(activeProfile.uid, theme, language);
                pushToast('success', 'Preferences saved');
              }}
              onSignOut={async () => {
                await logoutAccount();
                setProfile(null);
              }}
              onDeleteAccount={async () => {
                try {
                  await deleteAccountDataAndVault();
                  setProfile(null);
                  pushToast('success', 'Account permanently deleted');
                } catch (err) {
                  pushToast(
                    'error',
                    'Failed to delete account',
                    err instanceof Error ? err.message : 'Unexpected error'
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
            const nextPath = tab === 'profile' ? '/settings' : tab === 'files' ? '/upload' : '/';
            if (window.location.pathname !== nextPath) {
              window.history.pushState({}, '', nextPath);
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
            if (task) {
              void runUploadTask({ ...task, uploadedBytes: 0, progress: 0, error: undefined });
            }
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
                    const existingShare = shares.find(
                      (s) =>
                        (f.shareToken && s.shareToken === f.shareToken) ||
                        (s.resourceType === 'file' && s.resourceId === f.id)
                    );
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
            ownerId={activeProfile.uid}
            resourceType={shareModalState.resourceType}
            resourceId={shareModalState.resourceId}
            title={shareModalState.title}
            files={shareModalState.files}
            existingShare={shareModalState.existingShare}
            onProvisioned={() => {
              void refreshVaultState();
            }}
            onClose={() => {
              setShareModalState(null);
              void refreshVaultState();
            }}
            onSuccess={(msg) => {
              pushToast('success', msg);
              void refreshVaultState();
            }}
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
              await refreshVaultState();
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
            currentUserUid={activeProfile.uid}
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
          ownerId={activeProfile.uid}
          onClose={() => setModalState({ type: 'none' })}
          onClearSelection={() => setSelectedIds(new Set())}
          onToast={pushToast}
          actions={{
            createFolderRecord: async (ownerId, name, parentId, color) => {
              const created = await createFolderRecord(ownerId, name, parentId, color);
              await refreshVaultState();
              return created;
            },
            renameFileRecord: async (file, newName) => {
              await renameFileRecord(file, newName);
              await refreshVaultState();
              setPubRefreshSignal((n) => n + 1);
            },
            renameFolderRecord: async (folderId, name, color, existingColor) => {
              await renameFolderRecord(folderId, name, color, existingColor);
              await refreshVaultState();
            },
            moveFilesBatch: async (fileIds, targetFolderId) => {
              await moveFilesBatch(fileIds, targetFolderId);
              await refreshVaultState();
            },
            copyFilesBatch: async (ownerId, targetFiles, targetFolderId) => {
              await copyFilesBatch(ownerId, targetFiles, targetFolderId);
              await refreshVaultState();
            },
            moveFolderRecord: async (folderId, targetParentId) => {
              await moveFolderRecord(folderId, targetParentId);
              await refreshVaultState();
            },
            copyFolderCascade: async (ownerId, sourceFolder, targetParentId) => {
              await copyFolderCascade(ownerId, sourceFolder, targetParentId);
              await refreshVaultState();
            },
            deleteFilesBatch: async (targetFiles) => {
              await deleteFilesBatch(targetFiles);
              targetFiles.forEach((f) => evictBlobUrlCache(f.id));
              await refreshVaultState();
              setPubRefreshSignal((n) => n + 1);
            },
            deleteFolderCascade: async (folder) => {
              await deleteFolderCascade(folder);
              await refreshVaultState();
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
