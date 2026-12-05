import { Copy, ExternalLink, Globe, Lock, Settings2, Share2, Trash2 } from 'lucide-react';
import { formatFullDate, getShareUrl } from '../lib/fileUtils';
import type { ShareLinkRecord } from '../types/storage';

interface SharedViewProps {
  shares: ShareLinkRecord[];
  onCopyLink: (url: string) => void;
  onManageShare: (share: ShareLinkRecord) => void;
  onRevokeShare: (share: ShareLinkRecord) => void;
  onGoToFiles: () => void;
}

export function SharedView({
  shares,
  onCopyLink,
  onManageShare,
  onRevokeShare,
  onGoToFiles,
}: SharedViewProps) {
  const sorted = [...shares].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            Shared Links &amp; Collections
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Manage public URLs, download permissions, and expiration rules across your shared items.
          </p>
        </div>
      </div>

      {sorted.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-12 text-center">
          <div className="mx-auto mb-3 h-12 w-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <Share2 className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            No shared links yet
          </h2>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Select any file, folder, or multi-file selection in your vault and choose Share to create a public link.
          </p>
          <button
            type="button"
            onClick={onGoToFiles}
            className="mt-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-xs font-medium transition-colors"
          >
            Browse My Files
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {sorted.map((share) => {
            const url = getShareUrl(share.shareToken);
            const expired = Boolean(share.expiresAt && Date.parse(share.expiresAt) < Date.now());
            const statusText = !share.enabled
              ? 'Paused'
              : expired
              ? 'Expired'
              : 'Active';

            return (
              <div
                key={share.shareToken}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                        share.enabled && !expired
                          ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                      }`}
                    >
                      {share.enabled && !expired ? (
                        <Globe className="h-5 w-5" />
                      ) : (
                        <Lock className="h-5 w-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {share.title}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {statusText} · {share.resourceIds.length} file{share.resourceIds.length === 1 ? '' : 's'} ·{' '}
                        {share.permission === 'download' ? 'View & Download' : 'View Only'}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                        {share.expiresAt ? `Expires ${formatFullDate(share.expiresAt)}` : 'No expiration'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 px-3 py-2">
                  <span className="text-xs font-mono text-slate-600 dark:text-slate-300 truncate flex-1">
                    {url}
                  </span>
                  <button
                    type="button"
                    onClick={() => onCopyLink(url)}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 shrink-0"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Page
                  </a>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onManageShare(share)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                      Configure
                    </button>
                    <button
                      type="button"
                      onClick={() => onRevokeShare(share)}
                      className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Revoke
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
