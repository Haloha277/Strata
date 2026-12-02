import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Folder, FolderPlus, Info, Pencil, Trash2, X } from 'lucide-react';
import { formatBytes, formatFullDate } from '../lib/fileUtils';
import type { FileRecord, FolderRecord } from '../types/storage';

const FOLDER_COLORS = ['#2563EB', '#0EA5E9', '#10B981', '#F59E0B', '#EC4899', '#6366F1'];

export function NewFolderModal({
  onConfirm,
  onClose,
}: {
  onConfirm: (name: string, color: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(FOLDER_COLORS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(name.trim(), color);
      onClose();
    } catch (err) {
      setError(formatModalError(err, 'Failed to create folder.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title="Create New Folder" icon={FolderPlus} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            Folder Name
          </label>
          <input
            type="text"
            autoFocus
            required
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project Assets"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div>
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">Folder Color</p>
          <div className="flex items-center gap-2.5">
            {FOLDER_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={`Select color ${c}`}
                style={{ backgroundColor: c }}
                className={`h-7 w-7 rounded-full transition-transform ${
                  color === c ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-[#111827] scale-110' : ''
                }`}
              />
            ))}
          </div>
        </div>
        {error && (
          <p className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 break-words">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-medium disabled:opacity-50"
          >
            {busy ? 'Creating...' : 'Create Folder'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function RenameModal({
  initialName,
  kind,
  onConfirm,
  onClose,
}: {
  initialName: string;
  kind: 'file' | 'folder';
  onConfirm: (newName: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || name.trim() === initialName) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(name.trim());
      onClose();
    } catch (err) {
      setError(formatModalError(err, 'Rename failed.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={`Rename ${kind === 'folder' ? 'Folder' : 'File'}`} icon={Pencil} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            New Name
          </label>
          <input
            type="text"
            autoFocus
            required
            maxLength={kind === 'folder' ? 200 : 255}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        {error && (
          <p className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 break-words">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-medium disabled:opacity-50"
          >
            {busy ? 'Saving...' : 'Rename'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function FolderPickerModal({
  mode,
  itemLabel,
  folders,
  excludedFolderIds,
  initialFolderId,
  onConfirm,
  onClose,
}: {
  mode: 'move' | 'copy';
  itemLabel: string;
  folders: FolderRecord[];
  excludedFolderIds?: Set<string>;
  initialFolderId: string;
  onConfirm: (targetFolderId: string) => Promise<void>;
  onClose: () => void;
}) {
  const [selectedFolderId, setSelectedFolderId] = useState(initialFolderId || 'root');
  const [busy, setBusy] = useState(false);

  const availableFolders = folders.filter((f) => !excludedFolderIds?.has(f.id));

  const submit = async () => {
    setBusy(true);
    try {
      await onConfirm(selectedFolderId);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      title={`${mode === 'move' ? 'Move' : 'Copy'} ${itemLabel}`}
      icon={Folder}
      onClose={onClose}
    >
      <div className="space-y-4">
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Choose the destination folder in your cloud vault:
        </p>

        <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
          <button
            type="button"
            onClick={() => setSelectedFolderId('root')}
            className={`w-full flex items-center gap-3 px-4 py-3 text-left text-sm transition-colors ${
              selectedFolderId === 'root'
                ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-medium'
                : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
            }`}
          >
            <Folder className="h-4 w-4 text-blue-600 shrink-0" />
            <span>My Vault (Root)</span>
          </button>

          {availableFolders.map((folder) => (
            <button
              key={folder.id}
              type="button"
              onClick={() => setSelectedFolderId(folder.id)}
              className={`w-full flex items-center gap-3 px-4 py-3 text-left text-sm transition-colors ${
                selectedFolderId === folder.id
                  ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-medium'
                  : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <Folder className="h-4 w-4 shrink-0" style={{ color: folder.color }} />
              <span className="truncate">{folder.name}</span>
            </button>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={submit}
            className="rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-medium disabled:opacity-50"
          >
            {busy ? 'Applying...' : mode === 'move' ? 'Move Here' : 'Copy Here'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function FileInfoModal({
  file,
  folderName,
  onClose,
}: {
  file: FileRecord;
  folderName: string;
  onClose: () => void;
}) {
  const rows = [
    { label: 'File Name', value: file.name },
    { label: 'Category', value: file.category },
    { label: 'MIME Type', value: file.mimeType },
    { label: 'Extension', value: file.extension ? `.${file.extension}` : 'None' },
    { label: 'Size', value: `${formatBytes(file.size)} (${file.size.toLocaleString()} bytes)` },
    { label: 'Location', value: folderName },
    { label: 'Uploaded', value: formatFullDate(file.createdAt) },
    { label: 'Last Modified', value: formatFullDate(file.updatedAt) },
    { label: 'Last Accessed', value: formatFullDate(file.lastAccessedAt) },
    { label: 'Sharing', value: file.isShared ? 'Public link active' : 'Private (Owner only)' },
  ];

  return (
    <ModalShell title="File Information" icon={Info} onClose={onClose}>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map((row) => (
          <div key={row.label} className="py-2.5 flex items-center justify-between gap-4 text-xs">
            <span className="text-slate-500 dark:text-slate-400 shrink-0">{row.label}</span>
            <span className="text-slate-900 dark:text-slate-100 font-medium text-right break-all tabular-nums">
              {row.value}
            </span>
          </div>
        ))}
      </div>
      <div className="flex justify-end pt-4">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl bg-slate-900 dark:bg-slate-800 text-white px-4 py-2 text-xs font-medium"
        >
          Done
        </button>
      </div>
    </ModalShell>
  );
}

export function DeleteConfirmModal({
  title,
  description,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(formatModalError(err, 'Failed to delete item.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={title} icon={Trash2} destructive onClose={onClose}>
      <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{description}</p>
      {error && (
        <p className="mt-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 break-words">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-5">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={handleConfirm}
          className="rounded-xl bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-xs font-medium disabled:opacity-50"
        >
          {busy ? 'Deleting...' : confirmLabel}
        </button>
      </div>
    </ModalShell>
  );
}

function formatModalError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    return parsed.error || raw;
  } catch {
    return raw;
  }
}

function ModalShell({
  title,
  icon: Icon,
  destructive = false,
  onClose,
  children,
}: {
  title: string;
  icon: typeof Folder;
  destructive?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 6 }}
        transition={{ duration: 0.15 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${
                destructive
                  ? 'bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400'
                  : 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400'
              }`}
            >
              <Icon className="h-4 w-4" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-6">{children}</div>
      </motion.div>
    </div>
  );
}
