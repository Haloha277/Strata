import { useState } from 'react';
import { Check, Clock, Globe, Star, UploadCloud } from 'lucide-react';
import { formatBytes, formatRelativeOrDate } from '../lib/fileUtils';
import type { FileRecord } from '../types/storage';
import { FileActionMenu, type FileActionType } from './FileActionMenu';
import { FileThumbnail } from './FileThumbnail';

interface RecentViewProps {
  files: FileRecord[];
  selectedIds: Set<string>;
  onToggleSelect: (fileId: string, shiftKey: boolean, orderedIds: string[]) => void;
  onPreviewFile: (file: FileRecord, orderedFiles: FileRecord[]) => void;
  onFileAction: (action: FileActionType, file: FileRecord) => void;
  onUploadClick: () => void;
}

export function RecentView({
  files,
  selectedIds,
  onToggleSelect,
  onPreviewFile,
  onFileAction,
  onUploadClick,
}: RecentViewProps) {
  const [mode, setMode] = useState<'uploaded' | 'accessed'>('uploaded');

  const sorted = [...files]
    .sort((a, b) =>
      mode === 'uploaded'
        ? Date.parse(b.createdAt) - Date.parse(a.createdAt)
        : Date.parse(b.lastAccessedAt) - Date.parse(a.lastAccessedAt)
    )
    .slice(0, 50);

  const orderedIds = sorted.map((f) => f.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            Recent Activity
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Quickly return to your latest uploads and recently opened files.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] self-start">
          <button
            type="button"
            onClick={() => setMode('uploaded')}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'uploaded'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Recently Uploaded
          </button>
          <button
            type="button"
            onClick={() => setMode('accessed')}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'accessed'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Recently Accessed
          </button>
        </div>
      </div>

      {sorted.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-12 text-center">
          <Clock className="h-10 w-10 text-slate-400 mx-auto mb-3" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            No recent activity yet
          </h2>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Upload files to your vault and they will appear here in chronological order.
          </p>
          <button
            type="button"
            onClick={onUploadClick}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-xs font-medium"
          >
            <UploadCloud className="h-4 w-4" />
            Upload Files
          </button>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
          {sorted.map((file) => {
            const selected = selectedIds.has(file.id);
            return (
              <div
                key={file.id}
                onClick={() => onPreviewFile(file, sorted)}
                className={`cursor-pointer px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 transition-colors ${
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
                      onToggleSelect(file.id, e.shiftKey, orderedIds);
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
                      {file.isShared && <Globe className="h-3.5 w-3.5 text-blue-500 shrink-0" />}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                      {formatBytes(file.size)} ·{' '}
                      {mode === 'uploaded'
                        ? `Uploaded ${formatRelativeOrDate(file.createdAt)}`
                        : `Opened ${formatRelativeOrDate(file.lastAccessedAt)}`}
                    </p>
                  </div>
                </div>

                <FileActionMenu file={file} onAction={onFileAction} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
