import React, { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  HardDrive,
  LogOut,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
  Trash2,
  UserCheck,
  UserCircle,
} from 'lucide-react';
import { formatBytes, formatFullDate, getPublisherProfileUrl } from '../lib/fileUtils';
import { getDictionary } from '../lib/i18n';
import type { FileRecord, LanguageCode, ThemeMode, UserProfile } from '../types/storage';

interface ProfileSettingsViewProps {
  profile: UserProfile;
  files: FileRecord[];
  folderCount: number;
  emailVerified: boolean;
  onUpdateProfile: (displayName: string) => Promise<void>;
  onUpdatePublicProfile: (data: {
    displayName: string;
    username: string;
    bio: string;
    publicProfileEnabled: boolean;
  }) => Promise<void>;
  onViewPublicProfile: (identifier: string) => void;
  onChangePreferences: (theme: ThemeMode, language: LanguageCode) => Promise<void>;
  onSignOut: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
}

export function ProfileSettingsView({
  profile,
  files,
  folderCount,
  emailVerified,
  onUpdateProfile,
  onUpdatePublicProfile,
  onViewPublicProfile,
  onChangePreferences,
  onSignOut,
  onDeleteAccount,
}: ProfileSettingsViewProps) {
  const dict = getDictionary(profile.language);
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [savingName, setSavingName] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const defaultHandle =
    profile.username ||
    `${profile.displayName.toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'creator'}_${profile.uid.slice(-4).toLowerCase()}`.slice(0, 32);
  const [username, setUsername] = useState(defaultHandle);
  const [bio, setBio] = useState(profile.bio || '');
  const [discoverable, setDiscoverable] = useState(profile.publicProfileEnabled ?? true);
  const [savingPublic, setSavingPublic] = useState(false);
  const [publicSaved, setPublicSaved] = useState(false);
  const [publicError, setPublicError] = useState<string | null>(null);
  const [copiedProfileUrl, setCopiedProfileUrl] = useState(false);

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  const usedBytes = files.reduce((acc, f) => acc + f.size, 0);
  const quotaBytes = profile.storageQuotaBytes || 10 * 1024 * 1024 * 1024;
  const pct = Math.min(100, (usedBytes / quotaBytes) * 100);
  const publicProfileUrl = getPublisherProfileUrl(username.trim() || profile.uid);

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;
    setSavingName(true);
    try {
      await onUpdateProfile(displayName.trim());
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } finally {
      setSavingName(false);
    }
  };

  const handleSavePublicProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setPublicError(null);
    const cleanUser = username.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (cleanUser.length < 3) {
      setPublicError('Username must be at least 3 characters (letters, numbers, _ or -).');
      return;
    }
    setSavingPublic(true);
    try {
      await onUpdatePublicProfile({
        displayName: displayName.trim() || profile.displayName,
        username: cleanUser,
        bio: bio.trim(),
        publicProfileEnabled: discoverable,
      });
      setUsername(cleanUser);
      setPublicSaved(true);
      setTimeout(() => setPublicSaved(false), 1800);
    } catch (err) {
      setPublicError(err instanceof Error ? err.message : 'Failed to save public profile.');
    } finally {
      setSavingPublic(false);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (deleteConfirmText !== 'DELETE') return;
    setDeleting(true);
    try {
      await onDeleteAccount();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
          {dict.profile.title}
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{dict.profile.subtitle}</p>
      </div>

      {/* Account Information */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-4">
            <img
              src={profile.photoURL || '/src/assets/images/user_profile_avatar_1796127768461.jpg'}
              alt={profile.displayName}
              referrerPolicy="no-referrer"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src =
                  '/src/assets/images/user_profile_avatar_1796127768461.jpg';
              }}
              className="h-16 w-16 rounded-2xl object-cover border border-slate-200 dark:border-slate-700"
            />
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {profile.displayName}
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">{profile.email}</p>
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                Member since {formatFullDate(profile.createdAt)}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors self-start sm:self-auto"
          >
            <LogOut className="h-4 w-4" />
            {dict.actions.signOut}
          </button>
        </div>

        <form onSubmit={handleSaveName} className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
          <div className="flex-1">
            <label htmlFor="profile-display-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Display Name
            </label>
            <input
              id="profile-display-name"
              type="text"
              maxLength={100}
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <button
            type="submit"
            disabled={savingName || !displayName.trim()}
            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-xs font-medium transition-colors disabled:opacity-50"
          >
            {savedNotice ? <Check className="h-4 w-4" /> : null}
            {savingName ? 'Saving...' : savedNotice ? 'Saved' : 'Update Name'}
          </button>
        </form>
      </section>

      {/* Public Publisher Profile */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <UserCircle className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Public Publisher Profile
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Shown alongside files you publish to Global. Your email address and private files are never exposed.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onViewPublicProfile(username.trim() || profile.uid)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 self-start sm:self-auto"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Preview Public Profile
          </button>
        </div>

        <form onSubmit={handleSavePublicProfile} className="space-y-4">
          {publicError && (
            <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
              {publicError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pub-username" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Public Username (@handle)
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                  @
                </span>
                <input
                  id="pub-username"
                  type="text"
                  maxLength={32}
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-7 pr-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Public Profile URL
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={publicProfileUrl}
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 py-2.5 text-xs font-mono text-slate-600 dark:text-slate-300"
                />
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(publicProfileUrl);
                    setCopiedProfileUrl(true);
                    setTimeout(() => setCopiedProfileUrl(false), 1800);
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {copiedProfileUrl ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="pub-bio" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Creator Bio
            </label>
            <textarea
              id="pub-bio"
              rows={2}
              maxLength={400}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Tell Global visitors what you publish..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
            <label className="inline-flex items-center gap-3 cursor-pointer">
              <button
                type="button"
                role="switch"
                aria-checked={discoverable}
                onClick={() => setDiscoverable((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
                  discoverable ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                    discoverable ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Allow visitors to view my public profile page
              </span>
            </label>

            <button
              type="submit"
              disabled={savingPublic}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 text-xs font-medium transition-colors disabled:opacity-50"
            >
              {publicSaved ? <Check className="h-4 w-4" /> : null}
              {savingPublic ? 'Saving...' : publicSaved ? 'Saved' : 'Save Public Profile'}
            </button>
          </div>
        </form>
      </section>

      {/* Storage Summary */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Storage Allocation
            </h2>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {formatBytes(usedBytes)} / {formatBytes(quotaBytes)} ({pct.toFixed(1)}%)
          </span>
        </div>
        <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <div className="h-full rounded-full bg-blue-600" style={{ width: `${Math.max(1, pct)}%` }} />
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          {files.length} persistent files across {folderCount} folders. Files remain stored in the cloud vault across sessions and devices.
        </p>
      </section>

      {/* Theme & Language */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
            {dict.profile.appearance}
          </h2>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'light', label: 'Light', icon: Sun },
                { id: 'dark', label: 'Dark', icon: Moon },
                { id: 'system', label: 'System', icon: Monitor },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = profile.theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void onChangePreferences(opt.id, profile.language)}
                  className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border p-3 text-xs font-medium transition-colors ${
                    active
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3 flex items-center gap-2">
            <Globe className="h-4 w-4 text-slate-400" />
            {dict.profile.language}
          </h2>
          <select
            aria-label="Interface language"
            value={profile.language}
            onChange={(e) => void onChangePreferences(profile.theme, e.target.value as LanguageCode)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="en">English (US)</option>
            <option value="es">Español</option>
            <option value="fr">Français</option>
            <option value="de">Deutsch</option>
            <option value="ja">日本語</option>
          </select>
        </div>
      </section>

      {/* Security Overview */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {dict.profile.security}
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600 dark:text-slate-400">
          <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-3.5 flex items-start gap-2.5">
            <UserCheck className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium text-slate-900 dark:text-slate-100">
                Identity Verification: {emailVerified ? 'Verified' : 'Pending Verification'}
              </p>
              <p className="mt-0.5">
                All private uploads, previews, and downloads require cryptographic Firebase ID token verification.
              </p>
            </div>
          </div>
          <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-3.5 flex items-start gap-2.5">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium text-slate-900 dark:text-slate-100">Owner-Scoped Vault Isolation</p>
              <p className="mt-0.5">
                Database records and server storage directories are strictly isolated per authenticated user ID.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Account Deletion */}
      <section className="rounded-2xl border border-red-200 dark:border-red-900/50 bg-red-50/40 dark:bg-red-950/20 p-6">
        <h2 className="text-sm font-semibold text-red-700 dark:text-red-400">
          {dict.profile.dangerZone}
        </h2>
        <p className="mt-1 text-xs text-red-600/90 dark:text-red-300/80 leading-relaxed">
          Deleting your account permanently removes your profile, folders, shared links, and all uploaded files from cloud storage. This cannot be undone.
        </p>

        {!confirmDeleteOpen ? (
          <button
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
            className="mt-4 inline-flex items-center gap-2 rounded-xl border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 hover:bg-red-50 dark:hover:bg-red-950/60 text-red-600 dark:text-red-400 px-4 py-2 text-xs font-medium transition-colors"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {dict.profile.deleteAccount}
          </button>
        ) : (
          <div className="mt-4 space-y-3 max-w-md">
            <p className="text-xs font-medium text-red-700 dark:text-red-300">
              Type <span className="font-mono font-bold">DELETE</span> to permanently erase your vault and account:
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="DELETE"
                className="flex-1 rounded-xl border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={deleteConfirmText !== 'DELETE' || deleting}
                onClick={handleConfirmDeleteAccount}
                className="rounded-xl bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-xs font-medium disabled:opacity-50"
              >
                {deleting ? 'Erasing...' : 'Confirm Delete'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteOpen(false);
                  setDeleteConfirmText('');
                }}
                className="rounded-xl px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
