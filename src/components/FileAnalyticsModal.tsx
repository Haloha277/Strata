import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { BarChart3, Download, Eye, TrendingUp, X } from 'lucide-react';
import { formatRelativeOrDate } from '../lib/fileUtils';
import { fetchFileAnalytics } from '../services/storageApi';
import type { FileAnalyticsPayload } from '../types/storage';

interface FileAnalyticsModalProps {
  fileId: string;
  fileName: string;
  onClose: () => void;
}

export function FileAnalyticsModal({ fileId, fileName, onClose }: FileAnalyticsModalProps) {
  const [data, setData] = useState<FileAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void fetchFileAnalytics(fileId)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load analytics.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fileId]);

  const maxDaily =
    data?.dailyTrends.reduce((m, d) => Math.max(m, d.views + d.downloads), 0) || 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Analytics for ${fileName}`}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.16 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <BarChart3 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                Publication Analytics
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{fileName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close analytics"
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[78vh] overflow-y-auto">
          {loading && (
            <div className="py-12 text-center">
              <div className="mx-auto h-7 w-7 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
              <p className="mt-2 text-xs text-slate-500">Loading engagement metrics...</p>
            </div>
          )}

          {!loading && error && (
            <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-4 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {!loading && !error && data && (
            <>
              {/* Key Metrics */}
              <div className="grid grid-cols-3 gap-3.5">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 p-4">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <Eye className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    Total Views
                  </div>
                  <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {data.totalViews.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 p-4">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <Download className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Downloads
                  </div>
                  <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {data.totalDownloads.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 p-4">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <TrendingUp className="h-3.5 w-3.5 text-indigo-500" />
                    Download Rate
                  </div>
                  <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {data.conversionRate}%
                  </p>
                </div>
              </div>

              {/* 14-Day Engagement Trend */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                <div className="flex items-center justify-between mb-4">
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    14-Day Access Trend
                  </h4>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Views (blue) · Downloads (emerald)
                  </span>
                </div>
                <div className="h-28 flex items-end gap-1.5">
                  {data.dailyTrends.map((day) => {
                    const total = day.views + day.downloads;
                    const heightPct = total > 0 ? Math.max(8, Math.round((total / maxDaily) * 100)) : 4;
                    const dlPct = total > 0 ? Math.round((day.downloads / total) * 100) : 0;
                    return (
                      <div
                        key={day.date}
                        title={`${day.date}: ${day.views} views, ${day.downloads} downloads`}
                        className="flex-1 flex flex-col items-center gap-1 h-full justify-end"
                      >
                        <div
                          className="w-full rounded-t-md bg-blue-500/85 dark:bg-blue-500/80 overflow-hidden flex flex-col justify-end transition-all"
                          style={{ height: `${heightPct}%`, opacity: total > 0 ? 1 : 0.25 }}
                        >
                          {day.downloads > 0 && (
                            <div
                              className="w-full bg-emerald-500"
                              style={{ height: `${dlPct}%` }}
                            />
                          )}
                        </div>
                        <span className="text-[9px] font-mono text-slate-400 hidden sm:inline">
                          {day.date.slice(5)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Recent Activity */}
              <div>
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2.5">
                  Recent Deduplicated Activity
                </h4>
                {data.recentActivity.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    No visitor views or downloads recorded yet for this publication.
                  </p>
                ) : (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
                    {data.recentActivity.map((evt) => (
                      <div
                        key={evt.id}
                        className="px-4 py-2.5 flex items-center justify-between text-xs"
                      >
                        <div className="flex items-center gap-2.5">
                          {evt.type === 'download' ? (
                            <Download className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Eye className="h-3.5 w-3.5 text-blue-500" />
                          )}
                          <span className="font-medium text-slate-800 dark:text-slate-200 capitalize">
                            {evt.type}
                          </span>
                          <span className="text-slate-400">· {evt.viewerType}</span>
                        </div>
                        <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatRelativeOrDate(evt.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}
