import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Lock,
  Mail,
  MessageCircle,
  RefreshCw,
  Send,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { getShareUrl } from '../lib/fileUtils';
import { createOrUpdateShareLink, revokeAndDeleteShare } from '../services/vaultApi';
import type { FileRecord, ShareLinkRecord, SharePermission } from '../types/storage';

interface ShareModalProps {
  ownerId: string;
  resourceType: 'file' | 'folder' | 'collection';
  resourceId: string;
  title: string;
  files: FileRecord[];
  existingShare?: ShareLinkRecord;
  onClose: () => void;
  onProvisioned?: () => void;
  onSuccess: (message: string, shareUrl?: string) => void;
  onError: (message: string) => void;
}

function toLocalDatetimeInputValue(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function extractFriendlyError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const raw = err.message || fallback;
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed.error) return parsed.error;
    } catch {
      // ignore JSON parse failure
    }
  }
  return raw;
}

export function ShareModal({
  ownerId,
  resourceType,
  resourceId,
  title,
  files,
  existingShare,
  onClose,
  onProvisioned,
  onSuccess,
  onError,
}: ShareModalProps) {
  const [enabled, setEnabled] = useState(existingShare ? existingShare.enabled : true);
  const [permission, setPermission] = useState<SharePermission>(existingShare?.permission || 'download');
  const [expiryMode, setExpiryMode] = useState<'never' | '24h' | '7d' | '30d' | 'custom'>(
    existingShare?.expiresAt ? 'custom' : 'never'
  );
  const [customExpiry, setCustomExpiry] = useState(
    existingShare?.expiresAt ? toLocalDatetimeInputValue(existingShare.expiresAt) : ''
  );
  const [shareToken, setShareToken] = useState(existingShare?.shareToken || '');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [provisionError, setProvisionError] = useState<string | null>(null);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onProvisionedRef = useRef(onProvisioned);
  onProvisionedRef.current = onProvisioned;

  const autoProvisionPromiseRef = useRef<Promise<string> | null>(null);
  const hasAttemptedAutoProvisionRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const computeExpiresAt = (): string => {
    if (expiryMode === 'never') return '';
    const now = Date.now();
    if (expiryMode === '24h') return new Date(now + 24 * 3600 * 1000).toISOString();
    if (expiryMode === '7d') return new Date(now + 7 * 24 * 3600 * 1000).toISOString();
    if (expiryMode === '30d') return new Date(now + 30 * 24 * 3600 * 1000).toISOString();
    if (customExpiry) {
      const parsed = new Date(customExpiry);
      return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
    }
    return '';
  };

  const runProvision = useCallback(() => {
    if (files.length === 0) return;
    setSaving(true);
    setProvisionError(null);
    if (!autoProvisionPromiseRef.current) {
      autoProvisionPromiseRef.current = createOrUpdateShareLink({
        ownerId,
        resourceType,
        resourceId,
        title,
        permission: 'download',
        enabled: true,
        expiresAt: '',
        files,
      });
    }
    void autoProvisionPromiseRef.current
      .then((token) => {
        if (!mountedRef.current) return;
        setShareToken(token);
        setProvisionError(null);
        onProvisionedRef.current?.();
      })
      .catch((err) => {
        autoProvisionPromiseRef.current = null;
        if (!mountedRef.current) return;
        const msg = extractFriendlyError(err, 'Could not create share link.');
        setProvisionError(msg);
        onErrorRef.current(msg);
      })
      .finally(() => {
        if (mountedRef.current) setSaving(false);
      });
  }, [files, ownerId, resourceId, resourceType, title]);

  useEffect(() => {
    // Automatically provision an active link once when opening share modal for an unshared resource
    if (!existingShare && files.length > 0 && !shareToken && !hasAttemptedAutoProvisionRef.current) {
      hasAttemptedAutoProvisionRef.current = true;
      runProvision();
    }
  }, [existingShare, files.length, shareToken, runProvision]);

  const publicUrl = shareToken ? getShareUrl(shareToken) : '';

  const handleToggleEnabled = async () => {
    const nextEnabled = !enabled;
    setEnabled(nextEnabled);
    if (!shareToken || files.length === 0) return;

    setSaving(true);
    setProvisionError(null);
    try {
      const token = await createOrUpdateShareLink({
        ownerId,
        existingToken: shareToken,
        resourceType,
        resourceId,
        title,
        permission,
        enabled: nextEnabled,
        expiresAt: computeExpiresAt(),
        files,
      });
      setShareToken(token);
      onSuccess(
        nextEnabled ? 'Public link is now active' : 'Public access paused',
        getShareUrl(token)
      );
    } catch (err) {
      setEnabled(!nextEnabled);
      onError(extractFriendlyError(err, 'Failed to update share status.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSettings = async () => {
    if (files.length === 0) {
      onError('Cannot share an empty folder or selection.');
      return;
    }
    setSaving(true);
    setProvisionError(null);
    try {
      const token = await createOrUpdateShareLink({
        ownerId,
        existingToken: shareToken || undefined,
        resourceType,
        resourceId,
        title,
        permission,
        enabled,
        expiresAt: computeExpiresAt(),
        files,
      });
      setShareToken(token);
      onSuccess('Share settings saved', getShareUrl(token));
    } catch (err) {
      onError(extractFriendlyError(err, 'Failed to update share settings.'));
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      onSuccess('Public share link copied to clipboard');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onError('Could not copy link automatically. Copy it from the link box instead.');
    }
  };

  const handleNativeShare = async () => {
    if (!publicUrl || !navigator.share) return;
    try {
      await navigator.share({
        title: `StrataVault: ${title}`,
        text: `Download "${title}" on StrataVault`,
        url: publicUrl,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const handleAppShare = (platform: 'whatsapp' | 'telegram' | 'email' | 'discord') => {
    if (!publicUrl) return;
    const text = encodeURIComponent(`Shared via StrataVault — ${title}: ${publicUrl}`);
    const urlEncoded = encodeURIComponent(publicUrl);
    if (platform === 'whatsapp') {
      window.open(`https://wa.me/?text=${text}`, '_blank', 'noopener,noreferrer');
    } else if (platform === 'telegram') {
      window.open(`https://t.me/share/url?url=${urlEncoded}&text=${encodeURIComponent(title)}`, '_blank', 'noopener,noreferrer');
    } else if (platform === 'email') {
      window.location.href = `mailto:?subject=${encodeURIComponent(`Shared: ${title}`)}&body=${text}`;
    } else if (platform === 'discord') {
      void navigator.clipboard.writeText(`**${title}**\n${publicUrl}`);
      onSuccess('Discord share message copied — paste into any channel');
    }
  };

  const handleRevoke = async () => {
    if (!existingShare && !shareToken) return;
    setSaving(true);
    try {
      await revokeAndDeleteShare(
        existingShare || {
          shareToken,
          ownerId,
          resourceType,
          resourceId,
          resourceIds: files.map((f) => f.id),
          title,
          permission,
          enabled,
          expiresAt: '',
          createdAt: '',
          updatedAt: '',
        }
      );
      onSuccess('Share link revoked permanently');
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to revoke share link.');
    } finally {
      setSaving(false);
    }
  };

  const includedCount = Math.min(files.length, 50);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Share ${title}`}
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.16 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
              Share “{title}”
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {includedCount} file{includedCount === 1 ? '' : 's'} included
              {files.length > 50 ? ' (max 50 files per share link)' : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
          {files.length === 0 ? (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/30 p-4 text-xs text-amber-800 dark:text-amber-300">
              This folder has no files yet. Upload files into it first to generate a shareable link.
            </div>
          ) : (
            <>
              {provisionError && (
                <div className="flex items-start justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-3.5 text-xs text-red-700 dark:text-red-300">
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span className="break-words">{provisionError}</span>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={runProvision}
                    className="inline-flex items-center gap-1 rounded-lg bg-red-600 hover:bg-red-700 text-white px-2.5 py-1.5 font-medium shrink-0 disabled:opacity-60"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry
                  </button>
                </div>
              )}

              {/* Public Access Toggle */}
              <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${
                      enabled
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                    }`}
                  >
                    {enabled ? <Globe className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {enabled ? 'Public link active' : 'Public access paused'}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {enabled
                        ? 'Anyone with this link can open the download page'
                        : 'External visitors cannot open this link right now'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  disabled={saving}
                  onClick={handleToggleEnabled}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-60 ${
                    enabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                      enabled ? 'translate-x-5.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              {/* Public Link Bar */}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Dedicated Download Page Link
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={publicUrl || (saving ? 'Generating link...' : '')}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3.5 py-2.5 text-xs font-mono text-slate-700 dark:text-slate-200 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!publicUrl}
                    onClick={handleCopy}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 text-xs font-medium transition-colors disabled:opacity-50 shrink-0"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  {publicUrl && (
                    <a
                      href={publicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open download page in new tab"
                      aria-label="Open download page in new tab"
                      className="min-h-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </div>

              {/* Permission & Expiration */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Access Permission
                  </label>
                  <select
                    value={permission}
                    onChange={(e) => setPermission(e.target.value as SharePermission)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="download">View &amp; Download</option>
                    <option value="view">View Only (No Downloads)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Link Expiration
                  </label>
                  <select
                    value={expiryMode}
                    onChange={(e) => setExpiryMode(e.target.value as typeof expiryMode)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="never">Never expires</option>
                    <option value="24h">Expires in 24 hours</option>
                    <option value="7d">Expires in 7 days</option>
                    <option value="30d">Expires in 30 days</option>
                    <option value="custom">Custom date &amp; time</option>
                  </select>
                </div>
              </div>

              {expiryMode === 'custom' && (
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    <Calendar className="h-3.5 w-3.5" />
                    Custom Expiration Date
                  </label>
                  <input
                    type="datetime-local"
                    value={customExpiry}
                    onChange={(e) => setCustomExpiry(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}

              {/* Direct App Sharing */}
              <div>
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                  Share directly via apps
                </p>
                <div className="flex flex-wrap gap-2">
                  {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                    <button
                      type="button"
                      disabled={!publicUrl}
                      onClick={handleNativeShare}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Share2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                      Device Share
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!publicUrl}
                    onClick={() => handleAppShare('whatsapp')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                    WhatsApp
                  </button>
                  <button
                    type="button"
                    disabled={!publicUrl}
                    onClick={() => handleAppShare('telegram')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Send className="h-3.5 w-3.5 text-sky-500" />
                    Telegram
                  </button>
                  <button
                    type="button"
                    disabled={!publicUrl}
                    onClick={() => handleAppShare('email')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Mail className="h-3.5 w-3.5 text-red-500" />
                    Email
                  </button>
                  <button
                    type="button"
                    disabled={!publicUrl}
                    onClick={() => handleAppShare('discord')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Copy className="h-3.5 w-3.5 text-indigo-500" />
                    Discord
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
          {shareToken ? (
            <button
              type="button"
              disabled={saving}
              onClick={handleRevoke}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Revoke Link
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800"
            >
              Close
            </button>
            {files.length > 0 && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveSettings}
                className="rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-medium transition-colors disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Settings'}
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
