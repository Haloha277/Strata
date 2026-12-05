import { memo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, RefreshCw, UploadCloud, X } from 'lucide-react';
import { formatBytes } from '../lib/fileUtils';
import type { UploadTask } from '../types/storage';

interface UploadQueueDrawerProps {
  tasks: UploadTask[];
  onCancelTask: (localId: string) => void;
  onRetryTask: (localId: string) => void;
  onClearCompleted: () => void;
}

export const UploadQueueDrawer = memo(function UploadQueueDrawer({
  tasks,
  onCancelTask,
  onRetryTask,
  onClearCompleted,
}: UploadQueueDrawerProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (tasks.length === 0) return null;

  const totalBytes = tasks.reduce((acc, t) => acc + t.size, 0);
  const uploadedBytes = tasks.reduce(
    (acc, t) => acc + (t.status === 'completed' ? t.size : t.uploadedBytes),
    0
  );
  const overallProgress = totalBytes > 0 ? Math.min(100, Math.round((uploadedBytes / totalBytes) * 100)) : 100;
  const activeCount = tasks.filter((t) => t.status === 'queued' || t.status === 'uploading' || t.status === 'finalizing').length;
  const failedCount = tasks.filter((t) => t.status === 'failed').length;

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 16 }}
      className="fixed bottom-20 md:bottom-6 right-4 z-50 w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-2xl shadow-slate-900/15 dark:shadow-black/60 overflow-hidden"
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
        <div className="flex items-center gap-2.5 min-w-0">
          <UploadCloud className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {activeCount > 0
                ? `Uploading ${activeCount} file${activeCount > 1 ? 's' : ''} (${overallProgress}%)`
                : failedCount > 0
                ? `${failedCount} upload${failedCount > 1 ? 's' : ''} failed`
                : 'All uploads complete'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums font-mono">
              {formatBytes(uploadedBytes)} / {formatBytes(totalBytes)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {activeCount === 0 && (
            <button
              type="button"
              onClick={onClearCompleted}
              className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Expand upload queue' : 'Collapse upload queue'}
            className="rounded-lg p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            {collapsed ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Overall progress bar */}
      <div className="h-1 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
        <div
          className={`h-full w-full origin-left transition-transform duration-150 will-change-transform ${
            failedCount > 0 && activeCount === 0 ? 'bg-red-500' : 'bg-blue-600'
          }`}
          style={{ transform: `scaleX(${overallProgress / 100})` }}
        />
      </div>

      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div
            initial={{ height: 0 }}
            animate={{ height: 'auto' }}
            exit={{ height: 0 }}
            className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800"
          >
            {tasks.map((task) => (
              <div key={task.localId} className="px-4 py-3 flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {task.fileName}
                    </p>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {task.status === 'completed'
                        ? 'Done'
                        : task.status === 'finalizing'
                        ? 'Saving...'
                        : task.status === 'failed'
                        ? 'Failed'
                        : task.status === 'cancelled'
                        ? 'Cancelled'
                        : `${task.progress}%`}
                    </span>
                  </div>

                  {task.status === 'failed' && task.error ? (
                    <p className="mt-1 text-[11px] text-red-600 dark:text-red-400 flex items-start gap-1">
                      <AlertCircle className="h-3 w-3 shrink-0 mt-0.5" />
                      <span className="break-words leading-snug">{task.error}</span>
                    </p>
                  ) : (
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full w-full rounded-full origin-left transition-transform duration-150 will-change-transform ${
                          task.status === 'completed'
                            ? 'bg-emerald-500'
                            : task.status === 'cancelled'
                            ? 'bg-slate-400'
                            : 'bg-blue-600'
                        }`}
                        style={{
                          transform: `scaleX(${(task.status === 'completed' ? 100 : task.progress) / 100})`,
                        }}
                      />
                    </div>
                  )}
                </div>

                <div className="shrink-0 flex items-center gap-1">
                  {task.status === 'completed' && (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  )}
                  {(task.status === 'uploading' || task.status === 'queued') && (
                    <button
                      type="button"
                      onClick={() => onCancelTask(task.localId)}
                      aria-label={`Cancel upload ${task.fileName}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {(task.status === 'failed' || task.status === 'cancelled') && (
                    <button
                      type="button"
                      onClick={() => onRetryTask(task.localId)}
                      aria-label={`Retry upload ${task.fileName}`}
                      className="p-1.5 rounded-lg text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
});
