import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Copy,
  FileArchive,
  FolderInput,
  FolderOpen,
  Link2,
  MoreVertical,
  Pencil,
  Share2,
  Trash2,
} from 'lucide-react';
import type { FolderRecord } from '../types/storage';

export type FolderActionType =
  | 'open'
  | 'zip'
  | 'share'
  | 'copyLink'
  | 'rename'
  | 'move'
  | 'copy'
  | 'delete';

interface FolderActionMenuProps {
  folder: FolderRecord;
  onAction: (action: FolderActionType, folder: FolderRecord) => void;
}

export function FolderActionMenu({ folder, onAction }: FolderActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = 212;
    const estimatedHeight = 310;
    let left = rect.right - menuWidth;
    if (left < 12) left = 12;
    if (left + menuWidth > window.innerWidth - 12) left = window.innerWidth - menuWidth - 12;

    let top = rect.bottom + 6;
    if (top + estimatedHeight > window.innerHeight - 16) {
      top = Math.max(12, rect.top - estimatedHeight - 6);
    }
    setCoords({ top, left });
  };

  useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  const groups: Array<
    Array<{ id: FolderActionType; label: string; icon: typeof FolderOpen; destructive?: boolean }>
  > = [
    [
      { id: 'open', label: 'Open Folder', icon: FolderOpen },
      { id: 'zip', label: 'Download as ZIP', icon: FileArchive },
    ],
    [
      { id: 'share', label: 'Share Folder', icon: Share2 },
      { id: 'copyLink', label: 'Copy Link', icon: Link2 },
    ],
    [
      { id: 'rename', label: 'Rename', icon: Pencil },
      { id: 'move', label: 'Move', icon: FolderInput },
      { id: 'copy', label: 'Copy Folder', icon: Copy },
    ],
    [{ id: 'delete', label: 'Delete Folder', icon: Trash2, destructive: true }],
  ];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Folder actions for ${folder.name}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
      >
        <MoreVertical className="h-4 w-4" />
      </button>

      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={menuRef}
              role="menu"
              initial={{ opacity: 0, scale: 0.95, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -4 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
              style={{ top: coords.top, left: coords.left }}
              onClick={(e) => e.stopPropagation()}
              className="fixed z-[80] w-52 rounded-xl border border-slate-200 dark:border-slate-700/90 bg-white dark:bg-[#111827] p-1.5 shadow-xl shadow-slate-900/12 dark:shadow-black/50"
            >
              {groups.map((group, gIdx) => (
                <div key={gIdx}>
                  {gIdx > 0 && <div className="my-1 border-t border-slate-100 dark:border-slate-800" />}
                  {group.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpen(false);
                          onAction(item.id, folder);
                        }}
                        className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                          item.destructive
                            ? 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
}
