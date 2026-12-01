import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FolderInput,
  MoreHorizontal,
  Share2,
  Star,
  Trash2,
  X,
} from 'lucide-react';

export type BulkActionType =
  | 'open'
  | 'download'
  | 'zip'
  | 'share'
  | 'move'
  | 'copy'
  | 'favorite'
  | 'delete';

interface BulkActionToolbarProps {
  selectedCount: number;
  totalVisibleCount: number;
  onAction: (action: BulkActionType) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
}

export function BulkActionToolbar({
  selectedCount,
  totalVisibleCount,
  onAction,
  onSelectAll,
  onClearSelection,
}: BulkActionToolbarProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  return (
    <AnimatePresence>
      {selectedCount > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 16, scale: 0.98 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="fixed bottom-20 md:bottom-24 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-4xl"
        >
          <div className="relative rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/96 dark:bg-[#111827]/96 backdrop-blur-md px-3 sm:px-4 py-2.5 shadow-2xl shadow-slate-900/15 dark:shadow-black/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClearSelection}
                  aria-label="Clear selection"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
                <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                  {selectedCount} selected
                </span>
                {selectedCount < totalVisibleCount && (
                  <button
                    type="button"
                    onClick={onSelectAll}
                    className="hidden sm:inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors whitespace-nowrap"
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    Select all ({totalVisibleCount})
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar">
                <ToolbarBtn icon={ExternalLink} label="Open" onClick={() => onAction('open')} />
                <ToolbarBtn icon={Download} label="Download" onClick={() => onAction('download')} />
                <ToolbarBtn icon={FileArchive} label="ZIP" onClick={() => onAction('zip')} />
                <ToolbarBtn icon={Share2} label="Share" onClick={() => onAction('share')} />
                <span className="hidden lg:inline-flex items-center gap-1">
                  <ToolbarBtn icon={FolderInput} label="Move" onClick={() => onAction('move')} />
                  <ToolbarBtn icon={Copy} label="Copy" onClick={() => onAction('copy')} />
                  <ToolbarBtn icon={Star} label="Favorite" onClick={() => onAction('favorite')} />
                </span>
                <ToolbarBtn
                  icon={Trash2}
                  label="Delete"
                  destructive
                  onClick={() => onAction('delete')}
                />

                <button
                  type="button"
                  onClick={() => setMoreOpen((v) => !v)}
                  aria-label="More bulk actions"
                  className="min-h-[38px] flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <MoreHorizontal className="h-4 w-4" />
                  <span className="hidden sm:inline">More</span>
                </button>
              </div>
            </div>

            <AnimatePresence>
              {moreOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 6 }}
                  transition={{ duration: 0.14 }}
                  className="absolute right-3 bottom-full mb-2 w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] p-1.5 shadow-xl"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onAction('move');
                    }}
                    className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <FolderInput className="h-3.5 w-3.5 text-slate-400" />
                    Move to folder
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onAction('copy');
                    }}
                    className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Copy className="h-3.5 w-3.5 text-slate-400" />
                    Copy to folder
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onAction('favorite');
                    }}
                    className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Star className="h-3.5 w-3.5 text-slate-400" />
                    Add to Favorites
                  </button>
                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onSelectAll();
                    }}
                    className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <CheckSquare className="h-3.5 w-3.5 text-slate-400" />
                    Select all ({totalVisibleCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onClearSelection();
                    }}
                    className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="h-3.5 w-3.5 text-slate-400" />
                    Deselect all
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function ToolbarBtn({
  icon: Icon,
  label,
  destructive = false,
  onClick,
}: {
  icon: typeof Download;
  label: string;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-[38px] flex items-center gap-1.5 rounded-xl px-2.5 sm:px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
        destructive
          ? 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
      }`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
