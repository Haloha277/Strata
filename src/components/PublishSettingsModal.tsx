import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
  Lock,
  Shield,
  X,
} from 'lucide-react';
import { getPublicFileUrl } from '../lib/fileUtils';
import type { FileCategory, FileRecord, PublicationStatus } from '../types/storage';

const CATEGORY_OPTIONS: Array<{ id: FileCategory; label: string }> = [
  { id: 'documents', label: 'Documents' },
  { id: 'images', label: 'Images' },
  { id: 'videos', label: 'Videos' },
  { id: 'audio', label: 'Audio' },
  { id: 'archives', label: 'Archives' },
  { id: 'software', label: 'Software' },
  { id: 'code', label: 'Code' },
  { id: 'other', label: 'Other' },
];

interface PublishSettingsModalProps {
  file: FileRecord;
  initialFocus?: 'info' | 'description' | 'category' | 'status' | 'password' | 'permissions';
  onSave: (payload: {
    name: string;
    description: string;
    category: FileCategory;
    publicationStatus: PublicationStatus;
    allowDownload: boolean;
    passwordAction: 'keep' | 'set' | 'remove';
    password?: string;
  }) => Promise<void>;
  onClose: () => void;
}

export function PublishSettingsModal({
  file,
  initialFocus,
  onSave,
  onClose,
}: PublishSettingsModalProps) {
  const [name, setName] = useState(file.name);
  const [description, setDescription] = useState(file.description || '');
  const [category, setCategory] = useState<FileCategory>(file.category || 'other');
  const [status, setStatus] = useState<PublicationStatus>(file.publicationStatus || 'private');
  const [allowDownload, setAllowDownload] = useState<boolean>(file.allowDownload ?? true);
  const [passwordMode, setPasswordMode] = useState<'keep' | 'set' | 'remove'>(
    file.passwordProtected ? 'keep' : 'remove'
  );
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const publicUrl = getPublicFileUrl(file.id);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('File name cannot be empty.');
      return;
    }

    if (passwordMode === 'set' && passwordInput.length < 4) {
      setError('Password protection requires at least 4 characters.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        description: description.trim(),
        category,
        publicationStatus: status,
        allowDownload,
        passwordAction: passwordMode,
        password: passwordMode === 'set' ? passwordInput : undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update publication settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyUrl = async () => {
    await navigator.clipboard.writeText(publicUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Publication settings for ${file.name}`}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.16 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Globe className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                Publication &amp; Access Settings
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{file.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close publication settings"
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
          {error && (
            <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Visibility / Publication Status */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Publication Visibility
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  {
                    id: 'private',
                    title: 'Private',
                    desc: 'Only visible to you in your vault',
                    icon: Lock,
                  },
                  {
                    id: 'unlisted',
                    title: 'Unlisted',
                    desc: 'Direct link only; hidden from Global',
                    icon: Link2,
                  },
                  {
                    id: 'public',
                    title: 'Public',
                    desc: 'Discoverable in Global directory',
                    icon: Globe,
                  },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = status === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    autoFocus={initialFocus === 'status' && active}
                    onClick={() => setStatus(opt.id)}
                    className={`rounded-xl border p-3.5 text-left transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="text-xs font-semibold">{opt.title}</span>
                    </div>
                    <p className="mt-1 text-[11px] opacity-80 leading-snug">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {status !== 'private' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Direct Public Page URL
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={publicUrl}
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-300"
                />
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white px-3 py-1.5 text-xs font-medium hover:bg-slate-800"
                >
                  {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedUrl ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}

          {/* File Name & Category */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pub-file-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Display File Name
              </label>
              <input
                id="pub-file-name"
                type="text"
                autoFocus={initialFocus === 'info'}
                maxLength={255}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label htmlFor="pub-category" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Category
              </label>
              <select
                id="pub-category"
                autoFocus={initialFocus === 'category'}
                value={category}
                onChange={(e) => setCategory(e.target.value as FileCategory)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Description */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="pub-description" className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Public Description
              </label>
              <span className="text-[11px] font-mono tabular-nums text-slate-400">
                {description.length}/2000
              </span>
            </div>
            <textarea
              id="pub-description"
              autoFocus={initialFocus === 'description'}
              rows={3}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe what this file contains, usage instructions, or version notes..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
            />
          </div>

          {/* Download Permission Toggle */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
            <div className="flex items-center gap-3 min-w-0">
              <Shield className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Allow visitor downloads
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  When disabled, visitors can preview the file details without downloading the original file.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              autoFocus={initialFocus === 'permissions'}
              aria-checked={allowDownload}
              onClick={() => setAllowDownload((v) => !v)}
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
                allowDownload ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                  allowDownload ? 'translate-x-5.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {/* Password Protection */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <KeyRound className="h-4 w-4 text-amber-500 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Password Protection
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {file.passwordProtected
                      ? 'Currently password-protected on the server'
                      : 'Optional passphrase required before visitors can preview or download'}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {file.passwordProtected && (
                <button
                  type="button"
                  onClick={() => setPasswordMode('keep')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors ${
                    passwordMode === 'keep'
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Keep Current Password
                </button>
              )}
              <button
                type="button"
                autoFocus={initialFocus === 'password'}
                onClick={() => setPasswordMode('set')}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors ${
                  passwordMode === 'set'
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {file.passwordProtected ? 'Change Password' : 'Set Password'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPasswordMode('remove');
                  setPasswordInput('');
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors ${
                  passwordMode === 'remove'
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                No Password
              </button>
            </div>

            {passwordMode === 'set' && (
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  minLength={4}
                  maxLength={128}
                  placeholder="Enter new access password (min. 4 characters)"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-3.5 pr-10 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 text-xs font-medium transition-colors disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Publication Settings'}
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}
