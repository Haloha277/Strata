import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Cloud,
  Copy,
  Download,
  Eye,
  FileText,
  Lock,
  X,
} from 'lucide-react';
import {
  formatBytes,
  formatCategoryLabel,
  formatRelativeOrDate,
  getPublisherProfileUrl,
} from '../lib/fileUtils';
import { fetchPublicPublisherProfile } from '../services/storageApi';
import type { PublicFileCard, PublicProfilePayload } from '../types/storage';
import { FileThumbnail } from './FileThumbnail';

interface PublisherProfileViewProps {
  identifier: string;
  standalone?: boolean;
  onCloseOrBack: () => void;
  onSelectFile: (file: PublicFileCard) => void;
}

export function PublisherProfileView({
  identifier,
  standalone = false,
  onCloseOrBack,
  onSelectFile,
}: PublisherProfileViewProps) {
  const [payload, setPayload] = useState<PublicProfilePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void fetchPublicPublisherProfile(identifier)
      .then((res) => {
        if (active) setPayload(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load publisher profile.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [identifier]);

  const handleCopyProfileUrl = async () => {
    if (!payload) return;
    const url = getPublisherProfileUrl(payload.profile.username || payload.profile.uid);
    await navigator.clipboard.writeText(url);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  const innerContent = (
    <div className="space-y-6">
      {loading && (
        <div className="py-12 text-center">
          <div className="mx-auto h-8 w-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
          <p className="mt-3 text-xs text-slate-500">Loading publisher profile...</p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-8 text-center">
          <AlertCircle className="h-9 w-9 text-red-500 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Profile Unavailable
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{error}</p>
        </div>
      )}

      {!loading && !error && payload && (
        <>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <img
                src={
                  payload.profile.photoURL ||
                  '/src/assets/images/user_profile_avatar_1796127768461.jpg'
                }
                alt={payload.profile.displayName}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).src =
                    '/src/assets/images/user_profile_avatar_1796127768461.jpg';
                }}
                className="h-16 w-16 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
              <div className="min-w-0">
                <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white truncate">
                  {payload.profile.displayName}
                </h2>
                <p className="text-xs font-mono text-blue-600 dark:text-blue-400">
                  @{payload.profile.username}
                </p>
                {payload.profile.bio && (
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                    {payload.profile.bio}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleCopyProfileUrl}
              className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-100 dark:hover:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 shrink-0"
            >
              {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedUrl ? 'Profile Link Copied' : 'Copy Profile Link'}
            </button>
          </div>

          {/* Public Stats */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-blue-600" />
                Public Files
              </p>
              <p className="mt-1.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {payload.stats.publicFileCount}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Download className="h-3.5 w-3.5 text-emerald-600" />
                Total Downloads
              </p>
              <p className="mt-1.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {payload.stats.totalDownloads}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Eye className="h-3.5 w-3.5 text-indigo-500" />
                Total Views
              </p>
              <p className="mt-1.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {payload.stats.totalViews}
              </p>
            </div>
          </div>

          {/* Public Files List */}
          <div>
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
              Published Public Files ({payload.files.length})
            </h3>
            {payload.files.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                This publisher has no publicly listed files yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {payload.files.map((file) => (
                  <button
                    key={file.fileId}
                    type="button"
                    onClick={() => onSelectFile(file)}
                    className="text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-blue-400 dark:hover:border-blue-600 p-4 transition-colors"
                  >
                    <div className="flex items-start gap-3">
                      <FileThumbnail
                        file={file}
                        size="sm"
                        directThumbUrl={file.thumbnailUrl}
                        locked={file.passwordProtected}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {file.name}
                          </p>
                          {file.passwordProtected && (
                            <Lock className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                          {formatCategoryLabel(file.category)} · {formatBytes(file.size)} ·{' '}
                          {file.downloadCount} downloads · {formatRelativeOrDate(file.publishedAt || file.updatedAt)}
                        </p>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );

  if (standalone) {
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
              onClick={onCloseOrBack}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Global
            </button>
          </div>
        </header>
        <main className="max-w-5xl mx-auto px-4 sm:px-8 py-8">{innerContent}</main>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Publisher profile"
      className="fixed inset-0 z-[78] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
      onClick={onCloseOrBack}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[86vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between pb-4 mb-5 border-b border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Publisher Profile
          </h3>
          <button
            type="button"
            onClick={onCloseOrBack}
            aria-label="Close profile"
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {innerContent}
      </div>
    </div>
  );
}
