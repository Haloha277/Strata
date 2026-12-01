import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
  Settings,
  Trash2,
} from 'lucide-react';
import {
  formatBytes,
  formatCategoryLabel,
  formatRelativeOrDate,
  getPublicFileUrl,
} from '../lib/fileUtils';
import { fetchMyPublications } from '../services/storageApi';
import type {
  FileRecord,
  OwnerPublicationItem,
  PublicationStatus,
} from '../types/storage';

interface MyPublicationsViewProps {
  files: FileRecord[];
  refreshSignal: number;
  onConfigurePublication: (file: FileRecord) => void;
  onViewAnalytics: (file: FileRecord) => void;
  onOpenPublicDetails: (fileId: string) => void;
  onBulkUpdateStatus: (
    targetFiles: FileRecord[],
    status: PublicationStatus,
    allowDownload?: boolean
  ) => Promise<void>;
  onBulkDelete: (targetFiles: FileRecord[]) => Promise<void>;
  onCopyLink: (url: string) => void;
}

type PubFilter = 'all' | 'public' | 'unlisted' | 'protected';

export function MyPublicationsView({
  files,
  refreshSignal,
  onConfigurePublication,
  onViewAnalytics,
  onOpenPublicDetails,
  onBulkUpdateStatus,
  onBulkDelete,
  onCopyLink,
}: MyPublicationsViewProps) {
  const [serverItems, setServerItems] = useState<OwnerPublicationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<PubFilter>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmAction, setConfirmAction] = useState<
    | null
    | {
        title: string;
        description: string;
        confirmLabel: string;
        destructive?: boolean;
        run: () => Promise<void>;
      }
  >(null);
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetchMyPublications()
      .then((list) => {
        if (active) setServerItems(list);
      })
      .catch(() => {
        // fallback cleanly to Firestore records if offline
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshSignal, files.length]);

  const statsMap = useMemo(() => {
    const map = new Map<string, OwnerPublicationItem>();
    for (const item of serverItems) {
      map.set(item.fileId, item);
    }
    return map;
  }, [serverItems]);

  const publishedFiles = useMemo(() => {
    return files
      .filter((f) => f.publicationStatus === 'public' || f.publicationStatus === 'unlisted')
      .filter((f) => {
        if (filter === 'public') return f.publicationStatus === 'public';
        if (filter === 'unlisted') return f.publicationStatus === 'unlisted';
        if (filter === 'protected') return Boolean(f.passwordProtected);
        return true;
      })
      .sort(
        (a, b) =>
          Date.parse(b.publishedAt || b.updatedAt) - Date.parse(a.publishedAt || a.updatedAt)
      );
  }, [files, filter]);

  const selectedFiles = publishedFiles.filter((f) => selectedIds.has(f.id));

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedIds.size === publishedFiles.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(publishedFiles.map((f) => f.id)));
    }
  };

  const requestBulkStatus = (status: PublicationStatus, allowDownload?: boolean) => {
    if (selectedFiles.length === 0) return;
    const count = selectedFiles.length;
    const labelMap: Record<PublicationStatus, string> = {
      public: 'Make Public',
      unlisted: 'Make Unlisted',
      private: 'Unpublish to Private',
    };
    setConfirmAction({
      title: `${labelMap[status]} (${count} file${count === 1 ? '' : 's'})`,
      description:
        status === 'public'
          ? 'Selected files will become discoverable in the Global directory.'
          : status === 'unlisted'
          ? 'Selected files will be hidden from Global search and only accessible via direct links.'
          : 'Selected files will be unpublished and removed from Global and public link access.',
      confirmLabel: labelMap[status],
      destructive: status === 'private',
      run: async () => {
        await onBulkUpdateStatus(selectedFiles, status, allowDownload);
        setSelectedIds(new Set());
      },
    });
  };

  const requestBulkDelete = () => {
    if (selectedFiles.length === 0) return;
    const count = selectedFiles.length;
    setConfirmAction({
      title: `Permanently delete ${count} published file${count === 1 ? '' : 's'}?`,
      description:
        'This permanently deletes the files from your cloud vault, removes all public links, and clears publication analytics. This cannot be undone.',
      confirmLabel: 'Delete Permanently',
      destructive: true,
      run: async () => {
        await onBulkDelete(selectedFiles);
        setSelectedIds(new Set());
      },
    });
  };

  return (
    <div className="space-y-5">
      {/* Filter & Bulk Controls */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'all', label: 'All Published' },
              { id: 'public', label: 'Public' },
              { id: 'unlisted', label: 'Unlisted' },
              { id: 'protected', label: 'Password Protected' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setFilter(t.id);
                setSelectedIds(new Set());
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === t.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {publishedFiles.length > 0 && (
          <button
            type="button"
            onClick={toggleAll}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline self-start sm:self-auto"
          >
            {selectedIds.size === publishedFiles.length
              ? 'Deselect all'
              : `Select all (${publishedFiles.length})`}
          </button>
        )}
      </div>

      {/* Inline Bulk Publication Action Bar */}
      {selectedFiles.length > 0 && (
        <div className="rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-semibold text-blue-800 dark:text-blue-200 tabular-nums">
            {selectedFiles.length} publication{selectedFiles.length === 1 ? '' : 's'} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => requestBulkStatus('public')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Globe className="h-3.5 w-3.5 text-emerald-500" />
              Make Public
            </button>
            <button
              type="button"
              onClick={() => requestBulkStatus('unlisted')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Link2 className="h-3.5 w-3.5 text-blue-500" />
              Make Unlisted
            </button>
            <button
              type="button"
              onClick={() => requestBulkStatus('private')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <EyeOff className="h-3.5 w-3.5 text-slate-500" />
              Unpublish
            </button>
            <button
              type="button"
              onClick={requestBulkDelete}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 text-xs font-medium"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </div>
        </div>
      )}

      {/* List */}
      {loading && publishedFiles.length === 0 ? (
        <div className="py-12 text-center">
          <div className="mx-auto h-7 w-7 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
        </div>
      ) : publishedFiles.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-12 text-center">
          <Globe className="h-10 w-10 text-slate-400 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            No published files yet
          </h3>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            Your vault files remain private until you explicitly publish them as Public (discoverable in Global) or Unlisted (direct link only).
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {publishedFiles.map((file) => {
            const stats = statsMap.get(file.id);
            const selected = selectedIds.has(file.id);
            const views = stats?.viewCount ?? 0;
            const downloads = stats?.downloadCount ?? 0;

            return (
              <div
                key={file.id}
                className={`rounded-2xl border p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
                  selected
                    ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/25'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={selected}
                    aria-label={`Select ${file.name}`}
                    onClick={() => toggleSelect(file.id)}
                    className={`mt-0.5 h-5 w-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                      selected
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                    }`}
                  >
                    {selected && <Check className="h-3.5 w-3.5 stroke-[2.5]" />}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenPublicDetails(file.id)}
                        className="text-sm font-semibold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 truncate text-left"
                      >
                        {file.name}
                      </button>

                      {file.publicationStatus === 'public' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          <Globe className="h-3.5 w-3.5" />
                          Public
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400">
                          <Link2 className="h-3.5 w-3.5" />
                          Unlisted
                        </span>
                      )}

                      {file.passwordProtected && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                          <KeyRound className="h-3.5 w-3.5" />
                          Password Protected
                        </span>
                      )}
                    </div>

                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>{formatCategoryLabel(file.category)}</span>
                      <span>·</span>
                      <span>{formatBytes(file.size)}</span>
                      <span>·</span>
                      <span>Published {formatRelativeOrDate(file.publishedAt || file.updatedAt)}</span>
                      <span>·</span>
                      <span>{file.allowDownload === false ? 'Preview only' : 'Downloads enabled'}</span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 shrink-0">
                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <Eye className="h-3.5 w-3.5 text-indigo-500" />
                      {views}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Download className="h-3.5 w-3.5 text-emerald-500" />
                      {downloads}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onCopyLink(getPublicFileUrl(file.id))}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy URL
                    </button>
                    <button
                      type="button"
                      onClick={() => onViewAnalytics(file)}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <BarChart3 className="h-3.5 w-3.5" />
                      Analytics
                    </button>
                    <button
                      type="button"
                      onClick={() => onConfigurePublication(file)}
                      className="inline-flex items-center gap-1 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 text-xs font-medium"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      Manage
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Confirmation Dialog */}
      {confirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          onClick={() => !processing && setConfirmAction(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div
                className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                  confirmAction.destructive
                    ? 'bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-red-400'
                    : 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400'
                }`}
              >
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {confirmAction.title}
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {confirmAction.description}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={processing}
                onClick={() => setConfirmAction(null)}
                className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={processing}
                onClick={async () => {
                  setProcessing(true);
                  try {
                    await confirmAction.run();
                    setConfirmAction(null);
                  } finally {
                    setProcessing(false);
                  }
                }}
                className={`rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                  confirmAction.destructive
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {processing ? 'Applying...' : confirmAction.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
