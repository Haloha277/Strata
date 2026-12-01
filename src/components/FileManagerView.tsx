import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Check,
  ChevronRight,
  Folder,
  FolderPlus,
  FolderUp,
  Globe,
  KeyRound,
  LayoutGrid,
  Link2,
  List,
  Search,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { formatBytes, formatRelativeOrDate } from '../lib/fileUtils';
import type {
  FileRecord,
  FilterType,
  FolderRecord,
  PublicationStatus,
  SortDirection,
  SortField,
  ViewMode,
} from '../types/storage';
import { FileActionMenu, type FileActionType } from './FileActionMenu';
import { FileThumbnail } from './FileThumbnail';
import { FolderActionMenu, type FolderActionType } from './FolderActionMenu';
import { MyPublicationsView } from './MyPublicationsView';

interface FileManagerViewProps {
  folders: FolderRecord[];
  files: FileRecord[];
  currentFolderId: string;
  onNavigateFolder: (folderId: string) => void;
  filter: FilterType;
  onChangeFilter: (filter: FilterType) => void;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  sortField: SortField;
  sortDirection: SortDirection;
  onChangeSort: (field: SortField, dir: SortDirection) => void;
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  selectedIds: Set<string>;
  onToggleSelect: (fileId: string, shiftKey: boolean, orderedIds: string[]) => void;
  onSelectAll: (ids: string[]) => void;
  onClearSelection: () => void;
  onUploadFiles: (files: FileList | File[], targetFolderId?: string) => void;
  onDropEntries: (dataTransfer: DataTransfer, targetFolderId: string) => void;
  onTriggerFilePicker: () => void;
  onTriggerFolderPicker: () => void;
  onNewFolderClick: () => void;
  onPreviewFile: (file: FileRecord, orderedFiles: FileRecord[]) => void;
  onFileAction: (action: FileActionType, file: FileRecord) => void;
  onFolderAction: (action: FolderActionType, folder: FolderRecord) => void;
  pubRefreshSignal: number;
  onConfigurePublication: (file: FileRecord) => void;
  onViewAnalytics: (file: FileRecord) => void;
  onOpenPublicDetails: (fileId: string) => void;
  onBulkUpdatePublications: (
    targetFiles: FileRecord[],
    status: PublicationStatus,
    allowDownload?: boolean
  ) => Promise<void>;
  onBulkDeletePublications: (targetFiles: FileRecord[]) => Promise<void>;
  onCopyPublicUrl: (url: string) => void;
}

const FILTER_TABS: Array<{ id: FilterType; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'images', label: 'Images' },
  { id: 'videos', label: 'Videos' },
  { id: 'documents', label: 'Documents' },
  { id: 'audio', label: 'Audio' },
  { id: 'archives', label: 'Archives' },
  { id: 'software', label: 'Software' },
  { id: 'code', label: 'Code' },
  { id: 'other', label: 'Other' },
  { id: 'shared', label: 'Shared' },
  { id: 'favorites', label: 'Favorites' },
];

export function FileManagerView({
  folders,
  files,
  currentFolderId,
  onNavigateFolder,
  filter,
  onChangeFilter,
  viewMode,
  onChangeViewMode,
  sortField,
  sortDirection,
  onChangeSort,
  searchQuery,
  onChangeSearch,
  selectedIds,
  onToggleSelect,
  onSelectAll,
  onClearSelection,
  onDropEntries,
  onTriggerFilePicker,
  onTriggerFolderPicker,
  onNewFolderClick,
  onPreviewFile,
  onFileAction,
  onFolderAction,
  pubRefreshSignal,
  onConfigurePublication,
  onViewAnalytics,
  onOpenPublicDetails,
  onBulkUpdatePublications,
  onBulkDeletePublications,
  onCopyPublicUrl,
}: FileManagerViewProps) {
  const [sectionTab, setSectionTab] = useState<'vault' | 'publications'>('vault');
  const [dragActive, setDragActive] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(60);
  const dragDepthRef = useRef(0);

  const publishedCount = useMemo(
    () =>
      files.filter(
        (f) => f.publicationStatus === 'public' || f.publicationStatus === 'unlisted'
      ).length,
    [files]
  );

  const folderMap = useMemo(() => {
    const map = new Map<string, FolderRecord>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const breadcrumbs = useMemo(() => {
    const chain: FolderRecord[] = [];
    let cursor = currentFolderId;
    const seen = new Set<string>();
    while (cursor && cursor !== 'root' && !seen.has(cursor)) {
      seen.add(cursor);
      const fld = folderMap.get(cursor);
      if (!fld) break;
      chain.unshift(fld);
      cursor = fld.parentId;
    }
    return chain;
  }, [currentFolderId, folderMap]);

  const isSearchingOrFiltering = searchQuery.trim().length > 0 || filter !== 'all';

  const visibleFolders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = folders.filter((fld) => {
      if (q) return fld.name.toLowerCase().includes(q);
      if (filter === 'shared') return fld.isShared;
      if (filter !== 'all') return false;
      return fld.parentId === currentFolderId;
    });
    return list.sort((a, b) =>
      sortDirection === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name)
    );
  }, [folders, currentFolderId, searchQuery, filter, sortDirection]);

  const visibleFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = files.filter((file) => {
      if (!isSearchingOrFiltering && file.folderId !== currentFolderId) {
        return false;
      }
      if (filter === 'shared' && !file.isShared) return false;
      if (filter === 'favorites' && !file.isFavorite) return false;
      if (
        filter !== 'all' &&
        filter !== 'shared' &&
        filter !== 'favorites' &&
        file.category !== filter
      ) {
        return false;
      }

      if (q) {
        const folderName = (folderMap.get(file.folderId)?.name || 'My Vault').toLowerCase();
        const sizeLabel = formatBytes(file.size).toLowerCase();
        const dateLabel = formatRelativeOrDate(file.createdAt).toLowerCase();
        return (
          file.name.toLowerCase().includes(q) ||
          file.extension.toLowerCase().includes(q) ||
          file.category.toLowerCase().includes(q) ||
          file.mimeType.toLowerCase().includes(q) ||
          folderName.includes(q) ||
          sizeLabel.includes(q) ||
          dateLabel.includes(q)
        );
      }
      return true;
    });

    return filtered.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name);
      } else if (sortField === 'date') {
        cmp = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      } else if (sortField === 'size') {
        cmp = a.size - b.size;
      } else {
        cmp = (a.extension || a.category).localeCompare(b.extension || b.category);
      }
      return sortDirection === 'asc' ? cmp : -cmp;
    });
  }, [
    files,
    currentFolderId,
    isSearchingOrFiltering,
    filter,
    searchQuery,
    folderMap,
    sortField,
    sortDirection,
  ]);

  const orderedFileIds = useMemo(() => visibleFiles.map((f) => f.id), [visibleFiles]);
  const pagedFiles = visibleFiles.slice(0, visibleLimit);

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (e.dataTransfer) {
      onDropEntries(e.dataTransfer, currentFolderId);
    }
  };

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative space-y-6"
    >
      {/* Drag-and-Drop Overlay */}
      {dragActive && (
        <div className="fixed inset-0 z-50 bg-blue-600/15 backdrop-blur-xs border-4 border-dashed border-blue-600 flex items-center justify-center p-6 pointer-events-none">
          <div className="rounded-2xl bg-white dark:bg-[#111827] border border-blue-500 px-8 py-6 shadow-2xl text-center">
            <Upload className="h-10 w-10 text-blue-600 mx-auto mb-3" />
            <p className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Drop files or folders to upload
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Files will be saved into{' '}
              <span className="font-medium text-blue-600 dark:text-blue-400">
                {breadcrumbs.length > 0 ? breadcrumbs[breadcrumbs.length - 1].name : 'My Vault'}
              </span>
            </p>
          </div>
        </div>
      )}

      {/* Segmented Switch: My Vault | My Publications */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-1">
          <button
            type="button"
            onClick={() => setSectionTab('vault')}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors ${
              sectionTab === 'vault'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Vault Files ({files.length})
          </button>
          <button
            type="button"
            onClick={() => {
              onClearSelection();
              setSectionTab('publications');
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors ${
              sectionTab === 'publications'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            My Publications ({publishedCount})
          </button>
        </div>
      </div>

      {sectionTab === 'publications' ? (
        <MyPublicationsView
          files={files}
          refreshSignal={pubRefreshSignal}
          onConfigurePublication={onConfigurePublication}
          onViewAnalytics={onViewAnalytics}
          onOpenPublicDetails={onOpenPublicDetails}
          onBulkUpdateStatus={onBulkUpdatePublications}
          onBulkDelete={onBulkDeletePublications}
          onCopyLink={onCopyPublicUrl}
        />
      ) : (
        <>
      {/* Breadcrumbs & Primary Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <nav aria-label="Folder breadcrumbs" className="flex items-center flex-wrap gap-1.5 text-sm">
          <button
            type="button"
            onClick={() => onNavigateFolder('root')}
            className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
              currentFolderId === 'root' && !isSearchingOrFiltering
                ? 'text-slate-900 dark:text-white bg-slate-200/70 dark:bg-slate-800'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            My Vault
          </button>
          {breadcrumbs.map((crumb, idx) => (
            <React.Fragment key={crumb.id}>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
              <button
                type="button"
                onClick={() => onNavigateFolder(crumb.id)}
                className={`rounded-lg px-2.5 py-1.5 font-medium truncate max-w-[180px] transition-colors ${
                  idx === breadcrumbs.length - 1
                    ? 'text-slate-900 dark:text-white bg-slate-200/70 dark:bg-slate-800'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {crumb.name}
              </button>
            </React.Fragment>
          ))}
        </nav>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onNewFolderClick}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap"
          >
            <FolderPlus className="h-4 w-4" />
            New Folder
          </button>
          <button
            type="button"
            onClick={onTriggerFolderPicker}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap"
          >
            <FolderUp className="h-4 w-4" />
            Upload Folder
          </button>
          <button
            type="button"
            onClick={onTriggerFilePicker}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <Upload className="h-4 w-4" />
            Upload Files
          </button>
        </div>
      </div>

      {/* Search, Filter Tabs, Sort & View Controls */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3.5">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onChangeSearch(e.target.value)}
              placeholder="Search by filename, extension, folder, date, or size..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 pl-10 pr-9 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onChangeSearch('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative flex items-center">
              <ArrowDownUp className="h-3.5 w-3.5 text-slate-400 absolute left-3 pointer-events-none" />
              <select
                aria-label="Sort files"
                value={`${sortField}:${sortDirection}`}
                onChange={(e) => {
                  const [f, d] = e.target.value.split(':') as [SortField, SortDirection];
                  onChangeSort(f, d);
                }}
                className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-8 pr-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="name:asc">Name (A–Z)</option>
                <option value="name:desc">Name (Z–A)</option>
                <option value="date:desc">Newest first</option>
                <option value="date:asc">Oldest first</option>
                <option value="size:desc">Largest first</option>
                <option value="size:asc">Smallest first</option>
                <option value="type:asc">File type</option>
              </select>
            </div>

            <div className="flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-1">
              <button
                type="button"
                onClick={() => onChangeViewMode('grid')}
                aria-label="Grid view"
                className={`p-2 rounded-lg transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onChangeViewMode('list')}
                aria-label="List view"
                className={`p-2 rounded-lg transition-colors ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <List className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Category Filter Bar + Selection Controls */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0 no-scrollbar">
            {FILTER_TABS.map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onChangeFilter(tab.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {visibleFiles.length > 0 && (
            <div className="flex items-center gap-2 shrink-0 text-xs">
              {selectedIds.size < visibleFiles.length ? (
                <button
                  type="button"
                  onClick={() => onSelectAll(orderedFileIds)}
                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  Select all ({visibleFiles.length})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClearSelection}
                  className="font-medium text-slate-600 dark:text-slate-400 hover:underline whitespace-nowrap"
                >
                  Deselect all
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Folders Section */}
      {visibleFolders.length > 0 && (
        <section>
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
            Folders ({visibleFolders.length})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {visibleFolders.map((folder) => {
              const childCount = files.filter((f) => f.folderId === folder.id).length;
              return (
                <div
                  key={folder.id}
                  onClick={() => onNavigateFolder(folder.id)}
                  className="cursor-pointer rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-blue-400 dark:hover:border-blue-600 p-4 flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0"
                      style={{ backgroundColor: `${folder.color}18`, color: folder.color }}
                    >
                      <Folder className="h-5 w-5 fill-current opacity-85" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {folder.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {childCount} file{childCount === 1 ? '' : 's'}
                        {folder.isShared ? ' · Shared' : ''}
                      </p>
                    </div>
                  </div>
                  <FolderActionMenu folder={folder} onAction={onFolderAction} />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Files Section */}
      <section>
        {visibleFiles.length === 0 && visibleFolders.length === 0 ? (
          <div
            onClick={onTriggerFilePicker}
            className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-blue-400 dark:hover:border-blue-600 p-12 text-center transition-colors"
          >
            <Upload className="h-10 w-10 text-slate-400 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {isSearchingOrFiltering ? 'No matching files found' : 'This folder is empty'}
            </h3>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {isSearchingOrFiltering
                ? 'Try clearing your search query or switching to a different file category.'
                : 'Drag and drop files or entire folders here, or click to select files from your device.'}
            </p>
            {isSearchingOrFiltering ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeSearch('');
                  onChangeFilter('all');
                }}
                className="mt-4 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Reset filters
              </button>
            ) : null}
          </div>
        ) : visibleFiles.length > 0 ? (
          <>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                Files ({visibleFiles.length})
              </h2>
            </div>

            {viewMode === 'grid' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {pagedFiles.map((file) => {
                  const selected = selectedIds.has(file.id);
                  return (
                    <div
                      key={file.id}
                      onClick={() => onPreviewFile(file, visibleFiles)}
                      className={`group relative cursor-pointer rounded-2xl border p-4 transition-all ${
                        selected
                          ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/25 ring-1 ring-blue-600/30'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-blue-400 dark:hover:border-blue-600'
                      }`}
                    >
                      {/* Selection Checkbox */}
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={selected}
                        aria-label={`Select ${file.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleSelect(file.id, e.shiftKey, orderedFileIds);
                        }}
                        className={`absolute top-6 left-6 z-10 h-6 w-6 rounded-lg border flex items-center justify-center transition-all ${
                          selected
                            ? 'bg-blue-600 border-blue-600 text-white opacity-100'
                            : 'bg-white/90 dark:bg-slate-900/90 border-slate-300 dark:border-slate-600 text-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                      </button>

                      <FileThumbnail file={file} size="md" />

                      <div className="mt-3.5 flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {file.name}
                            </p>
                            {file.isFavorite && (
                              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500 shrink-0" />
                            )}
                            {file.publicationStatus === 'public' && (
                              <span title="Public" className="inline-flex shrink-0">
                                <Globe className="h-3.5 w-3.5 text-emerald-500" />
                              </span>
                            )}
                            {file.publicationStatus === 'unlisted' && (
                              <span title="Unlisted" className="inline-flex shrink-0">
                                <Link2 className="h-3.5 w-3.5 text-blue-500" />
                              </span>
                            )}
                            {file.passwordProtected && (
                              <span title="Password Protected" className="inline-flex shrink-0">
                                <KeyRound className="h-3.5 w-3.5 text-amber-500" />
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                            {formatBytes(file.size)} · {formatRelativeOrDate(file.createdAt)}
                            {file.publicationStatus === 'public'
                              ? ' · Public'
                              : file.publicationStatus === 'unlisted'
                              ? ' · Unlisted'
                              : file.isShared
                              ? ' · Shared'
                              : ''}
                          </p>
                        </div>
                        <FileActionMenu file={file} onAction={onFileAction} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedFiles.map((file) => {
                    const selected = selectedIds.has(file.id);
                    return (
                      <div
                        key={file.id}
                        onClick={() => onPreviewFile(file, visibleFiles)}
                        className={`cursor-pointer px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                          selected
                            ? 'bg-blue-50/50 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={selected}
                            aria-label={`Select ${file.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleSelect(file.id, e.shiftKey, orderedFileIds);
                            }}
                            className={`h-5 w-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                              selected
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                            }`}
                          >
                            {selected && <Check className="h-3.5 w-3.5 stroke-[2.5]" />}
                          </button>

                          <FileThumbnail file={file} size="sm" />

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                {file.name}
                              </p>
                              {file.isFavorite && (
                                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500 shrink-0" />
                              )}
                              {file.isShared && (
                                <Globe className="h-3.5 w-3.5 text-blue-500 shrink-0" />
                              )}
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                              {file.category} · {formatBytes(file.size)} · {formatRelativeOrDate(file.createdAt)}
                            </p>
                          </div>
                        </div>

                        <div className="hidden md:flex items-center gap-6 shrink-0 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          <span>{file.extension ? `.${file.extension}` : file.category}</span>
                          <span className="w-20 text-right">{formatBytes(file.size)}</span>
                          <span className="w-24 text-right">{formatRelativeOrDate(file.updatedAt)}</span>
                        </div>

                        <FileActionMenu file={file} onAction={onFileAction} />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {visibleFiles.length > visibleLimit && (
              <div className="mt-5 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((n) => n + 60)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-5 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Load more files ({visibleFiles.length - visibleLimit} remaining)
                </button>
              </div>
            )}
          </>
        ) : null}
      </section>
        </>
      )}
    </div>
  );
}
