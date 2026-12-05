import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertCircle,
  ArrowDownToLine,
  Check,
  Cloud,
  Copy,
  Download,
  Eye,
  FileArchive,
  FolderOpen,
  Lock,
  QrCode,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  formatBytes,
  formatCategoryLabel,
  formatFullDate,
  getDirectDownloadUrl,
  getPreviewKind,
  getPublicFileUrl,
  getShareUrl,
} from '../lib/fileUtils';
import {
  downloadSingleFile,
  downloadZipArchive,
  fetchPublicResourceForDownload,
} from '../services/storageApi';
import type { FileRecord, PublicSharePayload } from '../types/storage';
import { FilePreviewModal } from './FilePreviewModal';
import { FileThumbnail } from './FileThumbnail';

interface PublicShareViewProps {
  shareToken: string;
  autoDownload?: boolean;
  onGoHome: () => void;
}

interface ActiveFileDownload {
  fileId: string;
  downloadedBytes: number;
  totalBytes: number;
}

interface ActiveZipDownload {
  completedFiles: number;
  totalFiles: number;
}

export function PublicShareView({
  shareToken,
  autoDownload = false,
  onGoHome,
}: PublicShareViewProps) {
  const [payload, setPayload] = useState<(PublicSharePayload & { requiresPassword?: boolean }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedDirectUrl, setCopiedDirectUrl] = useState(false);
  const [showFolderQr, setShowFolderQr] = useState(false);
  const [fileQuery, setFileQuery] = useState('');

  const [activeDownload, setActiveDownload] = useState<ActiveFileDownload | null>(null);
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(() => new Set());
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const [zipProgress, setZipProgress] = useState<ActiveZipDownload | null>(null);
  const [zipCompleted, setZipCompleted] = useState(false);

  const autoDownloadTriggeredRef = useRef(false);

  const loadShare = useCallback(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setDownloadError(null);

    void fetchPublicResourceForDownload(shareToken)
      .then((data) => {
        if (active) setPayload(data);
      })
      .catch((err) => {
        if (active) {
          let message = 'Unable to load shared files.';
          if (err instanceof Error) {
            const raw = err.message;
            if (raw.startsWith('{')) {
              try {
                const parsed = JSON.parse(raw) as { error?: string };
                message = parsed.error || message;
              } catch {
                message = raw;
              }
            } else {
              message = raw;
            }
          }
          setError(message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [shareToken]);

  useEffect(() => {
    autoDownloadTriggeredRef.current = false;
    return loadShare();
  }, [loadShare]);

  useEffect(() => {
    if (!payload) return;
    const previousTitle = document.title;
    document.title = `${payload.title} — Download · StrataVault`;
    return () => {
      document.title = previousTitle;
    };
  }, [payload]);

  const mappedFiles: FileRecord[] = useMemo(
    () =>
      (payload?.items || []).map((item) => ({
        id: item.fileId,
        ownerId: 'shared',
        folderId: 'root',
        name: item.name,
        extension: item.extension,
        mimeType: item.mimeType,
        category: item.category,
        size: item.size,
        storageKey: item.storageKey || item.fileId,
        isFavorite: false,
        isShared: true,
        shareToken,
        lastAccessedAt: payload?.updatedAt || '',
        createdAt: payload?.createdAt || payload?.updatedAt || '',
        updatedAt: payload?.updatedAt || '',
      })),
    [payload, shareToken]
  );

  const filteredFiles = useMemo(() => {
    const q = fileQuery.trim().toLowerCase();
    if (!q) return mappedFiles;
    return mappedFiles.filter(
      (f) => f.name.toLowerCase().includes(q) || f.extension.toLowerCase().includes(q)
    );
  }, [mappedFiles, fileQuery]);

  const totalSize = useMemo(
    () => (payload?.items || []).reduce((acc, item) => acc + (Number(item.size) || 0), 0),
    [payload]
  );

  const shareUrl = getShareUrl(shareToken);
  const directDownloadUrl = getDirectDownloadUrl(shareToken);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      setDownloadError('Could not copy link automatically. Copy it directly from your browser address bar.');
    }
  };

  const handleCopyDirectUrl = async () => {
    try {
      await navigator.clipboard.writeText(directDownloadUrl);
      setCopiedDirectUrl(true);
      setTimeout(() => setCopiedDirectUrl(false), 1800);
    } catch {
      setDownloadError('Could not copy direct download link automatically.');
    }
  };

  const handleDownloadFile = useCallback(
    async (
      fileId: string,
      storageKey: string,
      name: string,
      expectedSize: number,
      mimeType = 'application/octet-stream'
    ) => {
      if (activeDownload || zipProgress) return;
      setDownloadError(null);
      setActiveDownload({
        fileId,
        downloadedBytes: 0,
        totalBytes: Math.max(1, expectedSize),
      });

      try {
        await downloadSingleFile(storageKey || fileId, name, mimeType, (downloadedBytes, totalBytes) => {
          setActiveDownload({
            fileId,
            downloadedBytes,
            totalBytes: Math.max(1, totalBytes || expectedSize),
          });
        });
        setDownloadedIds((prev) => {
          const next = new Set(prev);
          next.add(fileId);
          return next;
        });
      } catch (err) {
        setDownloadError(
          err instanceof Error
            ? err.message
            : `Failed to download "${name}". Please check your connection and try again.`
        );
      } finally {
        setActiveDownload(null);
      }
    },
    [activeDownload, zipProgress]
  );

  // Trigger instant automatic download when opened via /download/:id for unlocked single files
  useEffect(() => {
    if (
      autoDownload &&
      !autoDownloadTriggeredRef.current &&
      !loading &&
      !error &&
      payload &&
      !payload.requiresPassword &&
      payload.permission === 'download' &&
      mappedFiles.length === 1
    ) {
      autoDownloadTriggeredRef.current = true;
      const target = mappedFiles[0];
      void handleDownloadFile(
        target.id,
        target.storageKey,
        target.name,
        target.size,
        target.mimeType
      );
    }
  }, [autoDownload, loading, error, payload, mappedFiles, handleDownloadFile]);

  const handleDownloadZip = async () => {
    if (!payload || activeDownload || zipProgress || payload.items.length === 0) return;
    setDownloadError(null);
    setZipCompleted(false);
    setZipProgress({ completedFiles: 0, totalFiles: payload.items.length });

    try {
      await downloadZipArchive(
        payload.items.map((item) => ({
          storageKey: item.fileId || item.storageKey,
          name: item.name,
        })),
        `${payload.title || 'Shared-Files'}.zip`,
        (completedFiles, totalFiles) => {
          setZipProgress({ completedFiles, totalFiles });
        }
      );
      setZipCompleted(true);
    } catch (err) {
      setDownloadError(
        err instanceof Error
          ? err.message
          : 'Failed to package files into a ZIP archive. Try downloading individual files below.'
      );
    } finally {
      setZipProgress(null);
    }
  };

  const isSingleFile = mappedFiles.length === 1;
  const singleFile = isSingleFile ? mappedFiles[0] : null;
  const singleFileCanPreview = singleFile ? getPreviewKind(singleFile) !== 'unsupported' : false;

  const singleFilePct =
    singleFile && activeDownload?.fileId === singleFile.id
      ? Math.min(100, Math.round((activeDownload.downloadedBytes / activeDownload.totalBytes) * 100))
      : 0;

  const zipPct = zipProgress
    ? Math.min(100, Math.round((zipProgress.completedFiles / Math.max(1, zipProgress.totalFiles)) * 100))
    : 0;

  return (
    <div className="dark min-h-screen flex flex-col bg-[#090D16] text-slate-100 selection:bg-blue-600/30">
      {/* Focused Public Download Header */}
      <header className="border-b border-slate-800 bg-[#111827]/95 backdrop-blur-md px-4 sm:px-8 h-16 flex items-center">
        <div className="max-w-4xl w-full mx-auto flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onGoHome}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 text-left"
          >
            <div className="h-9 w-9 rounded-xl bg-blue-600 flex items-center justify-center shrink-0">
              <Cloud className="h-4.5 w-4.5 text-white" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-white">
              StrataVault
            </span>
          </button>

          <button
            type="button"
            onClick={onGoHome}
            className="min-h-[44px] inline-flex items-center justify-center rounded-xl border border-slate-700 bg-slate-900/70 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            Open Dashboard
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-8 py-8 sm:py-12">
        {loading && (
          <div className="max-w-2xl mx-auto rounded-2xl border border-slate-800 bg-[#111827] p-12 text-center">
            <div className="mx-auto h-8 w-8 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
            <p className="mt-3 text-sm text-slate-400">
              {autoDownload ? 'Preparing file for download...' : 'Loading file download page...'}
            </p>
          </div>
        )}

        {!loading && error && (
          <div className="max-w-md mx-auto rounded-2xl border border-slate-800 bg-[#111827] p-8 text-center">
            <div className="mx-auto mb-4 h-12 w-12 rounded-xl bg-red-950/50 border border-red-900/50 text-red-400 flex items-center justify-center">
              <AlertCircle className="h-6 w-6" />
            </div>
            <h1 className="font-display text-lg font-bold text-white">
              Download Link Unavailable
            </h1>
            <p className="mt-2 text-sm text-slate-400 leading-relaxed">{error}</p>
            <div className="mt-6 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={loadShare}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Try Again
              </button>
              <button
                type="button"
                onClick={onGoHome}
                className="min-h-[44px] inline-flex items-center rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 text-xs font-medium transition-colors"
              >
                Open Dashboard
              </button>
            </div>
          </div>
        )}

        {!loading && !error && payload?.requiresPassword && singleFile && (
          <div className="max-w-md mx-auto rounded-2xl border border-slate-800 bg-[#111827] p-8 text-center">
            <div className="mx-auto mb-4 h-12 w-12 rounded-xl bg-amber-950/50 border border-amber-900/50 text-amber-400 flex items-center justify-center">
              <Lock className="h-6 w-6" />
            </div>
            <h1 className="font-display text-lg font-bold text-white">Password Protected File</h1>
            <p className="mt-2 text-sm text-slate-400 leading-relaxed">
              “{singleFile.name}” requires a password before it can be previewed or downloaded.
            </p>
            <a
              href={getPublicFileUrl(singleFile.id)}
              className="mt-6 min-h-[46px] inline-flex items-center justify-center rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-sm font-medium transition-colors"
            >
              Unlock &amp; Download
            </a>
          </div>
        )}

        {!loading && !error && payload && !payload.requiresPassword && mappedFiles.length === 0 && (
          <div className="max-w-md mx-auto rounded-2xl border border-slate-800 bg-[#111827] p-8 text-center">
            <div className="mx-auto mb-4 h-12 w-12 rounded-xl bg-slate-800 text-slate-400 flex items-center justify-center">
              <FolderOpen className="h-6 w-6" />
            </div>
            <h1 className="font-display text-lg font-bold text-white">No Files Available</h1>
            <p className="mt-2 text-sm text-slate-400">
              The files in “{payload.title}” were removed by the owner.
            </p>
          </div>
        )}

        {/* SINGLE-FILE MEDIAFIRE-STYLE PREMIUM DARK DOWNLOAD PAGE */}
        {!loading && !error && payload && !payload.requiresPassword && singleFile && (
          <div className="max-w-3xl mx-auto space-y-5">
            <section className="rounded-2xl border border-slate-800 bg-[#111827] overflow-hidden">
              {/* File Identity Header */}
              <div className="p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center gap-5">
                <div className="w-full sm:w-28 shrink-0">
                  <FileThumbnail file={singleFile} size="md" publicShareToken={shareToken} />
                </div>
                <div className="min-w-0 flex-1">
                  <h1 className="font-display text-xl sm:text-2xl font-bold text-white break-words text-balance">
                    {singleFile.name}
                  </h1>
                  <p className="mt-2 text-xs sm:text-sm text-slate-400 tabular-nums">
                    {formatBytes(singleFile.size)}
                    {singleFile.extension ? ` · ${singleFile.extension.toUpperCase()}` : ''} ·{' '}
                    {formatCategoryLabel(singleFile.category)} · Uploaded{' '}
                    {formatFullDate(payload.createdAt || payload.updatedAt)}
                  </p>
                </div>
              </div>

              {/* Dominant MediaFire-Style Download Bar */}
              <div className="px-6 sm:px-8 pb-6 sm:pb-8">
                <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-4 sm:p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    {payload.permission === 'download' ? (
                      <button
                        type="button"
                        disabled={Boolean(activeDownload)}
                        onClick={() =>
                          void handleDownloadFile(
                            singleFile.id,
                            singleFile.storageKey,
                            singleFile.name,
                            singleFile.size,
                            singleFile.mimeType
                          )
                        }
                        className="min-h-[52px] flex-1 inline-flex items-center justify-center gap-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-6 py-3 text-sm sm:text-base font-semibold transition-colors disabled:opacity-75"
                      >
                        {activeDownload?.fileId === singleFile.id ? (
                          <>
                            <span className="h-4 w-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                            <span className="tabular-nums">Downloading... {singleFilePct}%</span>
                          </>
                        ) : downloadedIds.has(singleFile.id) ? (
                          <>
                            <Check className="h-5 w-5" />
                            <span className="tabular-nums">
                              Download Again ({formatBytes(singleFile.size)})
                            </span>
                          </>
                        ) : (
                          <>
                            <Download className="h-5 w-5" />
                            <span className="tabular-nums">
                              Download ({formatBytes(singleFile.size)})
                            </span>
                          </>
                        )}
                      </button>
                    ) : (
                      <div className="min-h-[52px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-medium text-slate-300">
                        <Lock className="h-4 w-4 shrink-0" />
                        Downloads disabled by owner
                      </div>
                    )}

                    <div className="flex items-center gap-2 shrink-0">
                      {singleFileCanPreview && (
                        <button
                          type="button"
                          onClick={() => setPreviewIndex(0)}
                          className="min-h-[52px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-[#111827] px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800 transition-colors"
                        >
                          <Eye className="h-4 w-4" />
                          Preview
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleCopyLink}
                        className="min-h-[52px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-[#111827] px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800 transition-colors"
                      >
                        {copiedLink ? (
                          <Check className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                        {copiedLink ? 'Copied' : 'Copy Link'}
                      </button>
                    </div>
                  </div>

                  {activeDownload?.fileId === singleFile.id && (
                    <div>
                      <div className="flex items-center justify-between text-xs font-mono text-slate-400 tabular-nums mb-1.5">
                        <span>
                          {formatBytes(activeDownload.downloadedBytes)} /{' '}
                          {formatBytes(activeDownload.totalBytes)}
                        </span>
                        <span>{singleFilePct}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full w-full bg-blue-500 origin-left transition-transform duration-150"
                          style={{
                            transform: `scaleX(${Math.max(
                              0.03,
                              Math.min(1, activeDownload.downloadedBytes / activeDownload.totalBytes)
                            )})`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {downloadError && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-red-900/60 bg-red-950/40 px-4 py-3 text-xs text-red-300">
                      <span className="flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        {downloadError}
                      </span>
                      {payload.permission === 'download' && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleDownloadFile(
                              singleFile.id,
                              singleFile.storageKey,
                              singleFile.name,
                              singleFile.size,
                              singleFile.mimeType
                            )
                          }
                          className="font-semibold underline underline-offset-2 shrink-0 text-left sm:text-right"
                        >
                          Retry download
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Hairline File Details + Scannable Mobile QR Code */}
              <div className="border-t border-slate-800 px-6 sm:px-8 py-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
                <dl className="md:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 text-xs">
                  <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-800/80">
                    <dt className="text-slate-400">Original filename</dt>
                    <dd className="font-medium text-slate-100 truncate max-w-[180px]" title={singleFile.name}>
                      {singleFile.name}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-800/80">
                    <dt className="text-slate-400">File size</dt>
                    <dd className="font-mono font-medium text-slate-100 tabular-nums">
                      {formatBytes(singleFile.size)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-800/80">
                    <dt className="text-slate-400">File type</dt>
                    <dd className="font-mono font-medium text-slate-100 truncate max-w-[180px]">
                      {singleFile.mimeType}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-800/80">
                    <dt className="text-slate-400">Upload date</dt>
                    <dd className="font-medium text-slate-100 tabular-nums">
                      {formatFullDate(payload.createdAt || payload.updatedAt)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-800/80">
                    <dt className="text-slate-400">Access</dt>
                    <dd className="font-medium text-slate-100">
                      {payload.permission === 'download' ? 'View & Download' : 'View Only'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-800/80">
                    <dt className="text-slate-400">Expiration</dt>
                    <dd className="font-medium text-slate-100 tabular-nums">
                      {payload.expiresAt ? formatFullDate(payload.expiresAt) : 'Never expires'}
                    </dd>
                  </div>

                  {payload.permission === 'download' && (
                    <div className="sm:col-span-2 flex items-center justify-between gap-3 pt-1">
                      <span className="text-slate-400">Direct download link</span>
                      <button
                        type="button"
                        onClick={handleCopyDirectUrl}
                        className="inline-flex items-center gap-1.5 font-mono text-[11px] text-blue-400 hover:text-blue-300 transition-colors"
                      >
                        <ArrowDownToLine className="h-3.5 w-3.5" />
                        {copiedDirectUrl ? 'Direct URL copied' : 'Copy /download link'}
                      </button>
                    </div>
                  )}
                </dl>

                {/* Scannable QR Code for Phone Downloads */}
                <div className="md:col-span-4 flex flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-center">
                  <div className="rounded-xl bg-white p-2.5">
                    <QRCodeSVG
                      value={shareUrl}
                      size={104}
                      bgColor="#ffffff"
                      fgColor="#090d16"
                      level="M"
                    />
                  </div>
                  <span className="mt-2.5 text-xs font-medium text-slate-300">
                    Scan to open on phone
                  </span>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* MULTI-FILE / FOLDER MEDIAFIRE-STYLE DARK DOWNLOAD PAGE */}
        {!loading && !error && payload && !payload.requiresPassword && mappedFiles.length > 1 && (
          <div className="space-y-6">
            <section className="rounded-2xl border border-slate-800 bg-[#111827] p-6 sm:p-7 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="h-12 w-12 rounded-xl bg-blue-950/60 border border-blue-900/50 text-blue-400 flex items-center justify-center shrink-0">
                    <FolderOpen className="h-6 w-6" />
                  </div>
                  <div className="min-w-0">
                    <h1 className="font-display text-xl sm:text-2xl font-bold text-white break-words">
                      {payload.title}
                    </h1>
                    <p className="mt-1 text-xs sm:text-sm text-slate-400 tabular-nums">
                      {mappedFiles.length} files · {formatBytes(totalSize)} · Uploaded{' '}
                      {formatFullDate(payload.createdAt || payload.updatedAt)}
                      {payload.expiresAt ? ` · Expires ${formatFullDate(payload.expiresAt)}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowFolderQr((v) => !v)}
                    aria-label="Toggle QR code"
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors"
                  >
                    <QrCode className="h-4 w-4" />
                    QR
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors"
                  >
                    {copiedLink ? (
                      <Check className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    {copiedLink ? 'Copied' : 'Copy Link'}
                  </button>

                  {payload.permission === 'download' ? (
                    <button
                      type="button"
                      disabled={Boolean(zipProgress || activeDownload)}
                      onClick={handleDownloadZip}
                      className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-5 py-2.5 text-sm font-semibold transition-colors disabled:opacity-75"
                    >
                      {zipProgress ? (
                        <>
                          <span className="h-4 w-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                          <span className="tabular-nums">
                            Packaging {zipProgress.completedFiles}/{zipProgress.totalFiles}
                          </span>
                        </>
                      ) : zipCompleted ? (
                        <>
                          <Check className="h-4 w-4" />
                          <span className="tabular-nums">ZIP Downloaded</span>
                        </>
                      ) : (
                        <>
                          <FileArchive className="h-4 w-4" />
                          <span className="tabular-nums">
                            Download All as ZIP ({formatBytes(totalSize)})
                          </span>
                        </>
                      )}
                    </button>
                  ) : (
                    <div className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-700 px-4 py-2 text-xs text-slate-400">
                      <Lock className="h-4 w-4" />
                      Downloads disabled by owner
                    </div>
                  )}
                </div>
              </div>

              {showFolderQr && (
                <div className="flex flex-col sm:flex-row items-center gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                  <div className="rounded-xl bg-white p-2.5 shrink-0">
                    <QRCodeSVG
                      value={shareUrl}
                      size={96}
                      bgColor="#ffffff"
                      fgColor="#090d16"
                      level="M"
                    />
                  </div>
                  <div className="text-center sm:text-left min-w-0">
                    <p className="text-sm font-semibold text-white">Scan to open folder on mobile</p>
                    <p className="mt-1 text-xs font-mono text-slate-400 break-all">{shareUrl}</p>
                  </div>
                </div>
              )}

              {zipProgress && (
                <div>
                  <div className="flex items-center justify-between text-xs font-mono text-slate-400 tabular-nums mb-1.5">
                    <span>
                      Archiving {zipProgress.completedFiles} of {zipProgress.totalFiles} files...
                    </span>
                    <span>{zipPct}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full w-full bg-blue-500 origin-left transition-transform duration-150"
                      style={{
                        transform: `scaleX(${Math.max(
                          0.04,
                          Math.min(1, zipProgress.completedFiles / Math.max(1, zipProgress.totalFiles))
                        )})`,
                      }}
                    />
                  </div>
                </div>
              )}

              {downloadError && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-red-900/60 bg-red-950/40 px-4 py-3 text-xs text-red-300">
                  <span className="flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    {downloadError}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDownloadError(null)}
                    className="font-medium underline shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </section>

            {/* Shared Folder File List */}
            <section className="rounded-2xl border border-slate-800 bg-[#111827] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs font-medium text-slate-400 tabular-nums">
                  {filteredFiles.length} of {mappedFiles.length} files shown
                </p>
                {mappedFiles.length > 6 && (
                  <div className="relative w-full sm:w-64">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={fileQuery}
                      onChange={(e) => setFileQuery(e.target.value)}
                      placeholder="Filter files..."
                      className="w-full rounded-xl border border-slate-700 bg-slate-900/70 pl-8 pr-3 py-2 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                )}
              </div>

              <div className="divide-y divide-slate-800">
                {filteredFiles.map((file) => {
                  const origIdx = mappedFiles.findIndex((f) => f.id === file.id);
                  const canPreview = getPreviewKind(file) !== 'unsupported';
                  const isDownloadingThis = activeDownload?.fileId === file.id;
                  const rowPct = isDownloadingThis
                    ? Math.min(
                        100,
                        Math.round(
                          (activeDownload.downloadedBytes / activeDownload.totalBytes) * 100
                        )
                      )
                    : 0;
                  const rowDone = downloadedIds.has(file.id);

                  return (
                    <div
                      key={file.id}
                      className="px-5 py-3.5 hover:bg-slate-900/45 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setPreviewIndex(origIdx >= 0 ? origIdx : 0)}
                          className="flex items-center gap-3.5 min-w-0 flex-1 text-left"
                        >
                          <FileThumbnail file={file} size="sm" publicShareToken={shareToken} />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-100 truncate">
                              {file.name}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-400 font-mono tabular-nums">
                              {formatBytes(file.size)}
                              {file.extension ? ` · ${file.extension.toUpperCase()}` : ''}
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          {canPreview && (
                            <button
                              type="button"
                              onClick={() => setPreviewIndex(origIdx >= 0 ? origIdx : 0)}
                              aria-label={`Preview ${file.name}`}
                              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">Preview</span>
                            </button>
                          )}

                          {payload.permission === 'download' && (
                            <button
                              type="button"
                              disabled={Boolean(activeDownload || zipProgress)}
                              onClick={() =>
                                void handleDownloadFile(
                                  file.id,
                                  file.storageKey,
                                  file.name,
                                  file.size,
                                  file.mimeType
                                )
                              }
                              aria-label={`Download ${file.name}`}
                              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-3.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-70"
                            >
                              {isDownloadingThis ? (
                                <>
                                  <span className="h-3.5 w-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
                                  <span className="tabular-nums">{rowPct}%</span>
                                </>
                              ) : rowDone ? (
                                <>
                                  <Check className="h-3.5 w-3.5" />
                                  <span className="hidden sm:inline">Downloaded</span>
                                </>
                              ) : (
                                <>
                                  <Download className="h-3.5 w-3.5" />
                                  <span className="hidden sm:inline">Download</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {isDownloadingThis && (
                        <div className="mt-2.5">
                          <div className="h-1 w-full rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full w-full bg-blue-500 origin-left transition-transform duration-150"
                              style={{
                                transform: `scaleX(${Math.max(
                                  0.03,
                                  Math.min(
                                    1,
                                    activeDownload.downloadedBytes / activeDownload.totalBytes
                                  )
                                )})`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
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
