import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Flag, X } from 'lucide-react';
import { reportPublicFile } from '../services/storageApi';

interface ReportFileModalProps {
  fileId: string;
  fileName: string;
  onSubmitted: () => void;
  onClose: () => void;
}

const REPORT_REASONS = [
  { id: 'copyright', label: 'Copyright or IP infringement' },
  { id: 'malware', label: 'Malware, phishing, or unsafe file' },
  { id: 'spam', label: 'Spam or misleading content' },
  { id: 'inappropriate', label: 'Inappropriate or abusive content' },
  { id: 'other', label: 'Other policy concern' },
];

export function ReportFileModal({
  fileId,
  fileName,
  onSubmitted,
  onClose,
}: ReportFileModalProps) {
  const [reason, setReason] = useState('copyright');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await reportPublicFile(fileId, reason, details.trim());
      onSubmitted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit report.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Report ${fileName}`}
      className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.15 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
              <Flag className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Report Public File
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{fileName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report modal"
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="report-reason" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Reason for report
            </label>
            <select
              id="report-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {REPORT_REASONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="report-details" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Additional Details
            </label>
            <textarea
              id="report-details"
              rows={3}
              maxLength={1000}
              required={reason === 'other'}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Provide context to help moderators review this file..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
            />
          </div>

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
              disabled={busy}
              className="rounded-xl bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-xs font-medium disabled:opacity-50"
            >
              {busy ? 'Submitting...' : 'Submit Report'}
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}
