import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  BarChart3,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileEdit,
  Flag,
  Globe,
  KeyRound,
  Link2,
  MoreVertical,
  Pencil,
  Share2,
  Shield,
  Tag,
  Text,
  Trash2,
  UserCircle,
} from 'lucide-react';
import type { PublicFileCard } from '../types/storage';

export type GlobalFileActionType =
  | 'open'
  | 'preview'
  | 'download'
  | 'copyPublicLink'
  | 'share'
  | 'viewPublisherProfile'
  | 'report'
  | 'editInfo'
  | 'rename'
  | 'changeDescription'
  | 'changeCategory'
  | 'changeStatus'
  | 'setPassword'
  | 'configurePermissions'
  | 'viewAnalytics'
  | 'unpublish'
  | 'delete';

interface GlobalFileActionMenuProps {
  file: PublicFileCard;
  isOwner: boolean;
  onAction: (action: GlobalFileActionType, file: PublicFileCard) => void;
}

export function GlobalFileActionMenu({ file, isOwner, onAction }: GlobalFileActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = 248;
    const estimatedHeight = isOwner ? 520 : 280;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;

    let left = rect.right - menuWidth;
    if (left < 12) left = 12;
    if (left + menuWidth > viewportW - 12) left = viewportW - menuWidth - 12;

    let top = rect.bottom + 6;
    if (top + estimatedHeight > viewportH - 16) {
      top = Math.max(12, Math.min(viewportH - estimatedHeight - 16, rect.top - estimatedHeight - 6));
    }

    setCoords({ top, left });
  };

  useLayoutEffect(() => {
    if (open) {
      updatePosition();
    }
  }, [open, isOwner]);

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
    const handleScrollOrResize = () => updatePosition();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]');
        if (!items || items.length === 0) return;
        const activeIdx = Array.from(items).indexOf(document.activeElement as HTMLButtonElement);
        const nextIdx =
          e.key === 'ArrowDown'
            ? (activeIdx + 1) % items.length
            : (activeIdx - 1 + items.length) % items.length;
        items[nextIdx]?.focus();
      }
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open]);

  const handleTriggerClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setOpen((prev) => !prev);
  };

  const triggerAction = (action: GlobalFileActionType) => {
    setOpen(false);
    onAction(action, file);
  };

  type MenuItem = {
    id: GlobalFileActionType;
    label: string;
    icon: typeof ExternalLink;
    destructive?: boolean;
  };

  const ownerGroups: MenuItem[][] = [
    [
      { id: 'open', label: 'Open', icon: ExternalLink },
      { id: 'preview', label: 'Preview', icon: Eye },
      { id: 'download', label: 'Download', icon: Download },
      { id: 'copyPublicLink', label: 'Copy Public Link', icon: Link2 },
    ],
    [
      { id: 'editInfo', label: 'Edit File Information', icon: FileEdit },
      { id: 'rename', label: 'Rename', icon: Pencil },
      { id: 'changeDescription', label: 'Change Description', icon: Text },
      { id: 'changeCategory', label: 'Change Category', icon: Tag },
      { id: 'changeStatus', label: 'Change Publication Status', icon: Globe },
      { id: 'setPassword', label: 'Set or Change Password', icon: KeyRound },
      { id: 'configurePermissions', label: 'Configure Access Permissions', icon: Shield },
    ],
    [
      { id: 'viewAnalytics', label: 'View Analytics', icon: BarChart3 },
      { id: 'unpublish', label: 'Unpublish', icon: EyeOff },
    ],
    [{ id: 'delete', label: 'Delete', icon: Trash2, destructive: true }],
  ];

  const visitorGroups: MenuItem[][] = [
    [
      { id: 'open', label: 'Open', icon: ExternalLink },
      { id: 'preview', label: 'Preview', icon: Eye },
      ...(file.allowDownload
        ? [{ id: 'download' as GlobalFileActionType, label: 'Download', icon: Download }]
        : []),
    ],
    [
      { id: 'copyPublicLink', label: 'Copy Public Link', icon: Link2 },
      { id: 'share', label: 'Share', icon: Share2 },
      { id: 'viewPublisherProfile', label: 'View Publisher Profile', icon: UserCircle },
    ],
    [{ id: 'report', label: 'Report File', icon: Flag, destructive: true }],
  ];

  const groups = isOwner ? ownerGroups : visitorGroups;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${file.name}`}
        onClick={handleTriggerClick}
        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
      >
        <MoreVertical className="h-4 w-4" />
      </button>

      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={menuRef}
              role="menu"
              aria-label={`Public file actions for ${file.name}`}
              initial={{ opacity: 0, scale: 0.95, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -4 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
              style={{ top: coords.top, left: coords.left }}
              onClick={(e) => e.stopPropagation()}
              className="fixed z-[85] w-62 max-h-[82vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700/90 bg-white dark:bg-[#111827] p-1.5 shadow-xl shadow-slate-900/12 dark:shadow-black/50"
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
                        onClick={() => triggerAction(item.id)}
                        className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:bg-slate-100 dark:focus-visible:bg-slate-800 ${
                          item.destructive
                            ? 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            item.destructive
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        />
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
