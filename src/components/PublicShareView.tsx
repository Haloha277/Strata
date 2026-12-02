import { useEffect, useState } from 'react';
import { AlertCircle, Cloud, Download, Eye, FileArchive, Lock } from 'lucide-react';
import { formatBytes, formatFullDate } from '../lib/fileUtils';
import { downloadSingleFile, downloadZipArchive, fetchPublicShare } from '../services/storageApi';
import type { FileRecord, PublicSharePayload } from '../types/storage';
import { FilePreviewModal } from './FilePreviewModal';
import { FileThumbnail } from './FileThumbnail';

interface PublicShareViewProps {
  shareToken: string;
  onGoHome: () => void;
}

export function PublicShareView({ shareToken, onGoHome }: PublicShareViewProps) {
  const [payload, setPayload] = useState<PublicSharePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void fetchPublicShare(shareToken)
      .then((data) => {
        if (active) setPayload(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load shared files.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [shareToken]);

  const mappedFiles: FileRecord[] = (payload?.items || []).map((item) => ({
    id: item.fileId,
    ownerId: 'shared',
    folderId: 'root',
    name: item.name,
    extension: item.extension,
    mimeType: item.mimeType,
    category: item.category,
    size: item.size,
    storageKey: item.storageKey,
    isFavorite: false,
    isShared: true,
    shareToken,
    lastAccessedAt: payload?.updatedAt || '',
    createdAt: payload?.updatedAt || '',
    updatedAt: payload?.updatedAt || '',
  }));

  const handleDownloadFile = (storageKey: string, name: string, mimeType = 'application/octet-stream') => {
    void downloadSingleFile(storageKey, name, mimeType);
  };

  const handleDownloadZip = () => {
    if (!payload) return;
    void downloadZipArchive(
      payload.items.map((item) => ({ storageKey: item.fileId || item.storageKey, name: item.name })),
      `${payload.title || 'Shared-Files'}.zip`
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 sm:px-8 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-xl bg-blue-600 flex items-center justify-center">
              <Cloud className="h-4 w-4 text-white" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight">StrataVault</span>
          </div>
          <button
            type="button"
            onClick={onGoHome}
            className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            Open My Vault
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-8 py-8">
        {loading && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-12 text-center">
            <div className="mx-auto h-8 w-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
            <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">Loading shared vault...</p>
          </div>
        )}

        {!loading && error && (
          <div className="max-w-md mx-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center">
            <div className="mx-auto mb-4 h-12 w-12 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 flex items-center justify-center">
              <AlertCircle className="h-6 w-6" />
            </div>
            <h1 className="text-lg font-semibold">Share Link Unavailable</h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{error}</p>
          </div>
        )}

        {!loading && !error && payload && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="font-display text-2xl font-bold">{payload.title}</h1>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {payload.items.length} file{payload.items.length === 1 ? '' : 's'} ·{' '}
                  {formatBytes(payload.items.reduce((acc, i) => acc + i.size, 0))} ·{' '}
                  {payload.permission === 'download' ? 'View & Download' : 'View Only'}
                  {payload.expiresAt ? ` · Expires ${formatFullDate(payload.expiresAt)}` : ''}
                </p>
              </div>

              {payload.permission === 'download' ? (
                payload.items.length > 1 ? (
                  <button
                    type="button"
                    onClick={handleDownloadZip}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-sm font-medium transition-colors shrink-0"
                  >
                    <FileArchive className="h-4 w-4" />
                    Download All as ZIP
                  </button>
                ) : payload.items.length === 1 ? (
                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadFile(
                        payload.items[0].fileId || payload.items[0].storageKey,
                        payload.items[0].name,
                        payload.items[0].mimeType
                      )
                    }
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-sm font-medium transition-colors shrink-0"
                  >
                    <Download className="h-4 w-4" />
                    Download File
                  </button>
                ) : null
              ) : (
                <div className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Lock className="h-4 w-4" />
                  Downloads disabled by owner
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {mappedFiles.map((file, idx) => (
                <div
                  key={file.id}
                  onClick={() => setPreviewIndex(idx)}
                  className="cursor-pointer rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 hover:border-blue-400 dark:hover:border-blue-600 transition-colors"
                >
                  <FileThumbnail file={file} size="md" publicShareToken={shareToken} />
                  <div className="mt-3.5 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{file.name}</p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {formatBytes(file.size)}
                        {file.extension ? ` · ${file.extension.toUpperCase()}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setPreviewIndex(idx)}
                        aria-label={`Preview ${file.name}`}
                        className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                      {payload.permission === 'download' && (
                        <button
                          type="button"
                          onClick={() => handleDownloadFile(file.id || file.storageKey, file.name, file.mimeType)}
                          aria-label={`Download ${file.name}`}
                          className="p-2 rounded-lg text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                        >
                          <Download className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {previewIndex !== null && mappedFiles.length > 0 && (
        <FilePreviewModal
          files={mappedFiles}
          initialIndex={previewIndex}
          onClose={() => setPreviewIndex(null)}
          publicShareToken={shareToken}
          allowDownload={payload?.permission === 'download'}
        />
      )}
    </div>
  );
}
