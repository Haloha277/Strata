import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Check,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flag,
  Globe,
  KeyRound,
  Link2,
  Lock,
  Mail,
  MessageCircle,
  Send,
  Settings,
  Share2,
  ShieldAlert,
  UserCircle,
  X,
} from 'lucide-react';
import {
  formatBytes,
  formatCategoryLabel,
  formatFullDate,
  getPublicFileUrl,
} from '../lib/fileUtils';
import {
  fetchPublicFileDetails,
  recordPublicFileView,
  triggerDownloadUrl,
  unlockProtectedPublicFile,
} from '../services/storageApi';
import type { FileRecord, PublicFileCard, PublicFileDetailsResponse } from '../types/storage';
import { FileThumbnail } from './FileThumbnail';

interface PublicFileDetailsViewProps {
  fileId: string;
  initialFile?: PublicFileCard;
  currentUserUid?: string;
  standalone?: boolean;
  onCloseOrBack: () => void;
  onOpenPreview: (
    file: FileRecord,
    resolveStreamUrl: (target: FileRecord, download: boolean) => Promise<string>,
    allowDownload: boolean
  ) => void;
  onViewPublisher: (identifier: string) => void;
  onReport: (fileId: string, fileName: string) => void;
  onManageAsOwner?: (fileId: string, action: 'edit' | 'analytics') => void;
}

function toFileRecordFromPublic(
  card: PublicFileCard
): FileRecord {
  return {
    id: card.fileId,
    ownerId: card.ownerId,
    folderId: 'root',
    name: card.name,
    extension: card.extension,
    mimeType: card.mimeType,
    category: card.category,
    size: card.size,
    storageKey: '',
    isFavorite: false,
    isShared: true,
    shareToken: '',
    description: card.description,
    publicationStatus: card.publicationStatus,
    passwordProtected: card.passwordProtected,
    allowDownload: card.allowDownload,
    publishedAt: card.publishedAt,
    lastAccessedAt: card.updatedAt,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
  };
}

export function PublicFileDetailsView({
  fileId,
  initialFile,
  currentUserUid,
  standalone = false,
  onCloseOrBack,
  onOpenPreview,
  onViewPublisher,
  onReport,
  onManageAsOwner,
}: PublicFileDetailsViewProps) {
  const [details, setDetails] = useState<PublicFileDetailsResponse | null>(
    initialFile
      ? {
          file: initialFile,
          requiresPassword: initialFile.passwordProtected,
          unlocked: !initialFile.passwordProtected,
          streamUrl: null,
          downloadUrl: null,
        }
      : null
  );
  // Ephemeral in-memory only — cleared when modal closes or page reloads
  const [unlockToken, setUnlockToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);

  const viewedRecordedRef = useRef(false);

  const loadDetails = useCallback(
    async (token?: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchPublicFileDetails(fileId, token);
        setDetails(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'This file is unavailable or private.');
      } finally {
        setLoading(false);
      }
    },
    [fileId]
  );

  useEffect(() => {
    viewedRecordedRef.current = false;
    setUnlockToken(null);
    setPassword('');
    setUnlockError(null);
    void loadDetails(null);
  }, [fileId, loadDetails]);

  useEffect(() => {
    if (!details || viewedRecordedRef.current) return;
    if (details.requiresPassword && !details.unlocked) return;

    viewedRecordedRef.current = true;
    void recordPublicFileView(fileId, unlockToken).then((counts) => {
      if (counts) {
        setDetails((prev) =>
          prev
            ? {
                ...prev,
                file: {
                  ...prev.file,
                  viewCount: counts.viewCount,
                  downloadCount: counts.downloadCount,
                },
              }
            : prev
        );
      }
    });
  }, [details, fileId, unlockToken]);

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setUnlocking(true);
    setUnlockError(null);
    try {
      const unlockedRes = await unlockProtectedPublicFile(fileId, password);
      setUnlockToken(unlockedRes.unlockToken);
      setPassword('');
      await loadDetails(unlockedRes.unlockToken);
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Incorrect password.');
    } finally {
      setUnlocking(false);
    }
  };

  const publicUrl = getPublicFileUrl(fileId);

  const handleCopyLink = async () => {
    await navigator.clipboard.writeText(publicUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const handlePreview = () => {
    if (!details || (details.requiresPassword && !details.unlocked)) return;
    const fileRecord = toFileRecordFromPublic(details.file);
    onOpenPreview(
      fileRecord,
      async (_target, download) => {
        const base = details.streamUrl || `/api/public/files/${encodeURIComponent(fileId)}/stream`;
        const sep = base.includes('?') ? '&' : '?';
        const tokenParam = unlockToken ? `${sep}unlock=${encodeURIComponent(unlockToken)}` : '';
        if (download) {
          const dlBase = details.downloadUrl || `${base}${sep}download=1`;
          const dlSep = dlBase.includes('?') ? '&' : '?';
          return unlockToken && !dlBase.includes('unlock=')
            ? `${dlBase}${dlSep}unlock=${encodeURIComponent(unlockToken)}`
            : dlBase;
        }
        return unlockToken && !base.includes('unlock=') ? `${base}${tokenParam}` : base;
      },
      details.file.allowDownload
    );
  };

  const handleDownload = () => {
    if (!details || !details.file.allowDownload) return;
    if (details.requiresPassword && !details.unlocked) return;
    const url =
      details.downloadUrl ||
      `/api/public/files/${encodeURIComponent(fileId)}/stream?download=1${
        unlockToken ? `&unlock=${encodeURIComponent(unlockToken)}` : ''
      }`;
    triggerDownloadUrl(url, details.file.name);
    setDetails((prev) =>
      prev
        ? {
            ...prev,
            file: {
              ...prev.file,
              downloadCount: prev.file.downloadCount + 1,
            },
          }
        : prev
    );
  };

  const handleNativeShare = async () => {
    if (!details || !navigator.share) return;
    try {
      await navigator.share({
        title: details.file.name,
        text: details.file.description || `Check out ${details.file.name} on StrataVault`,
        url: publicUrl,
      });
    } catch {
      // dismissed
    }
  };

  const file = details?.file;
  const isOwner = Boolean(currentUserUid && file && file.ownerId === currentUserUid);
  const isLocked = Boolean(details && details.requiresPassword && !details.unlocked);

  const innerBody = (
    <div className="space-y-6">
      {loading && !details && (
        <div className="py-16 text-center">
          <div className="mx-auto h-8 w-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            Loading file details...
          </p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-10 text-center">
          <AlertCircle className="h-10 w-10 text-red-500 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            File Unavailable
          </h3>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {error}
          </p>
        </div>
      )}

      {file && !error && (
        <>
          {/* File Summary Header */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-5 sm:p-6">
            <div className="flex flex-col md:flex-row gap-5 items-start">
              <div className="w-full md:w-56 shrink-0">
                <FileThumbnail
                  file={file}
                  size="lg"
                  directThumbUrl={isLocked ? null : file.thumbnailUrl}
                  locked={isLocked}
                />
              </div>

              <div className="flex-1 min-w-0 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white break-words">
                        {file.name}
                      </h2>
                      {file.passwordProtected && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                          <Lock className="h-3.5 w-3.5" />
                          Protected
                        </span>
                      )}
                    </div>

                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-sans font-medium">
                        {file.publicationStatus === 'public' ? (
                          <Globe className="h-3.5 w-3.5" />
                        ) : (
                          <Link2 className="h-3.5 w-3.5" />
                        )}
                        {file.publicationStatus === 'public' ? 'Public' : 'Unlisted'}
                      </span>
                      <span>·</span>
                      <span>{formatCategoryLabel(file.category)}</span>
                      {file.extension && (
                        <>
                          <span>·</span>
                          <span className="uppercase">.{file.extension}</span>
                        </>
                      )}
                      <span>·</span>
                      <span>{formatBytes(file.size)}</span>
                      <span>·</span>
                      <span>Published {formatFullDate(file.publishedAt || file.createdAt)}</span>
                    </p>
                  </div>

                  {isOwner && onManageAsOwner && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onManageAsOwner(file.fileId, 'edit')}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-100 dark:hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                      >
                        <Settings className="h-3.5 w-3.5" />
                        Edit Settings
                      </button>
                      <button
                        type="button"
                        onClick={() => onManageAsOwner(file.fileId, 'analytics')}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-100 dark:hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                      >
                        <BarChart3 className="h-3.5 w-3.5" />
                        Analytics
                      </button>
                    </div>
                  )}
                </div>

                {/* Publisher Attribution */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onViewPublisher(file.publisher.username || file.publisher.uid)
                    }
                    className="inline-flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-blue-400 dark:hover:border-blue-600 px-3 py-2 text-left transition-colors"
                  >
                    {file.publisher.photoURL ? (
                      <img
                        src={file.publisher.photoURL}
                        alt={file.publisher.displayName}
                        referrerPolicy="no-referrer"
                        className="h-7 w-7 rounded-lg object-cover"
                      />
                    ) : (
                      <UserCircle className="h-7 w-7 text-slate-400" />
                    )}
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                        {file.publisher.displayName}
                      </p>
                      <p className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                        @{file.publisher.username}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1.5">
                      <Eye className="h-3.5 w-3.5 text-indigo-500" />
                      {file.viewCount} views
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Download className="h-3.5 w-3.5 text-emerald-500" />
                      {file.downloadCount} downloads
                    </span>
                  </div>
                </div>

                {file.description && (
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap pt-1">
                    {file.description}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Password Entry Gate OR Unlocked File Actions */}
          {isLocked ? (
            <form
              onSubmit={handleUnlockSubmit}
              className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25 p-6 space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Password Required
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    The publisher protected this file with an access password. Enter the password to unlock preview and download access.
                  </p>
                </div>
              </div>

              {unlockError && (
                <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
                  {unlockError}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter access password..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-3.5 pr-10 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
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
                <button
                  type="submit"
                  disabled={unlocking || !password}
                  className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <Lock className="h-3.5 w-3.5" />
                  {unlocking ? 'Verifying...' : 'Unlock File'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              {/* Primary Action Row */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handlePreview}
                  className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-xs font-semibold transition-colors"
                >
                  <ExternalLink className="h-4 w-4" />
                  Open &amp; Preview
                </button>

                {file.allowDownload ? (
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100 transition-colors"
                  >
                    <Download className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    Download ({formatBytes(file.size)})
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2 text-xs text-slate-500 dark:text-slate-400">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Downloads disabled by publisher
                  </span>
                )}

                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 px-4 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                >
                  {copiedLink ? (
                    <Check className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  {copiedLink ? 'Link Copied' : 'Copy Public Link'}
                </button>

                <button
                  type="button"
                  onClick={() => setShareMenuOpen((v) => !v)}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 px-4 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                >
                  <Share2 className="h-4 w-4" />
                  Share
                </button>

                {!isOwner && (
                  <button
                    type="button"
                    onClick={() => onReport(file.fileId, file.name)}
                    className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900/50 hover:bg-red-50 dark:hover:bg-red-950/30 px-3.5 py-2.5 text-xs font-medium text-red-600 dark:text-red-400 ml-auto transition-colors"
                  >
                    <Flag className="h-3.5 w-3.5" />
                    Report File
                  </button>
                )}
              </div>

              {/* Share Options Drawer */}
              {shareMenuOpen && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={publicUrl}
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-300"
                    />
                    <button
                      type="button"
                      onClick={handleCopyLink}
                      className="rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 text-xs font-medium"
                    >
                      Copy
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                      <button
                        type="button"
                        onClick={handleNativeShare}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Share2 className="h-3.5 w-3.5 text-blue-600" />
                        Device Share
                      </button>
                    )}
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(`${file.name}: ${publicUrl}`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                      WhatsApp
                    </a>
                    <a
                      href={`https://t.me/share/url?url=${encodeURIComponent(publicUrl)}&text=${encodeURIComponent(file.name)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Send className="h-3.5 w-3.5 text-sky-500" />
                      Telegram
                    </a>
                    <a
                      href={`mailto:?subject=${encodeURIComponent(`Shared file: ${file.name}`)}&body=${encodeURIComponent(`${file.name}\n${publicUrl}`)}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Mail className="h-3.5 w-3.5 text-red-500" />
                      Email
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}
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
              Explore Global
            </button>
          </div>
        </header>
        <main className="max-w-5xl mx-auto px-4 sm:px-8 py-8">{innerBody}</main>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Public file details"
      className="fixed inset-0 z-[72] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
      onClick={onCloseOrBack}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.16 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between pb-4 mb-5 border-b border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Public File Details
          </h3>
          <button
            type="button"
            onClick={onCloseOrBack}
            aria-label="Close details"
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {innerBody}
      </motion.div>
    </div>
  );
}
