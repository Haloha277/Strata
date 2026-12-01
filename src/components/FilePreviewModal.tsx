import React, { useEffect, useState } from 'react';
import JSZip from 'jszip';
import { motion } from 'motion/react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileArchive,
  File as FileIcon,
  Folder,
  Maximize2,
  Minimize2,
  Share2,
  X,
} from 'lucide-react';
import { formatBytes, getPreviewKind } from '../lib/fileUtils';
import { getSignedStreamUrl, triggerDownloadUrl } from '../services/storageApi';
import type { FileRecord } from '../types/storage';

interface FilePreviewModalProps {
  files: FileRecord[];
  initialIndex: number;
  onClose: () => void;
  onShare?: (file: FileRecord) => void;
  publicShareToken?: string;
  allowDownload?: boolean;
  resolveStreamUrl?: (file: FileRecord, download: boolean) => Promise<string>;
}

interface ZipEntryInfo {
  name: string;
  dir: boolean;
  size: number;
}

function renderHighlightedLine(line: string, lineIndex: number) {
  const tokens = line.split(/(\s+|[{}()[\].,:;]|"[^"]*"|'[^']*'|`[^`]*`|\/\/.*$)/g).filter(Boolean);
  return (
    <div key={lineIndex} className="flex leading-6 hover:bg-slate-800/40 px-2 rounded">
      <span className="w-10 shrink-0 select-none text-right pr-4 text-slate-500 font-mono text-xs tabular-nums">
        {lineIndex + 1}
      </span>
      <span className="font-mono text-xs whitespace-pre text-slate-200">
        {tokens.map((tok, i) => {
          if (tok.startsWith('//') || tok.startsWith('#')) {
            return (
              <span key={i} className="text-slate-500 italic">
                {tok}
              </span>
            );
          }
          if (
            (tok.startsWith('"') && tok.endsWith('"')) ||
            (tok.startsWith("'") && tok.endsWith("'")) ||
            (tok.startsWith('`') && tok.endsWith('`'))
          ) {
            return (
              <span key={i} className="text-emerald-400">
                {tok}
              </span>
            );
          }
          if (
            /^(const|let|var|function|return|import|export|from|type|interface|async|await|if|else|for|while|class|def|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|true|false|null|undefined)$/.test(
              tok
            )
          ) {
            return (
              <span key={i} className="text-sky-400 font-medium">
                {tok}
              </span>
            );
          }
          if (/^\d+(\.\d+)?$/.test(tok)) {
            return (
              <span key={i} className="text-amber-300">
                {tok}
              </span>
            );
          }
          return <React.Fragment key={i}>{tok}</React.Fragment>;
        })}
      </span>
    </div>
  );
}

export function FilePreviewModal({
  files,
  initialIndex,
  onClose,
  onShare,
  publicShareToken,
  allowDownload = true,
  resolveStreamUrl,
}: FilePreviewModalProps) {
  const [index, setIndex] = useState(Math.max(0, Math.min(initialIndex, files.length - 1)));
  const [fullscreen, setFullscreen] = useState(false);
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [zipEntries, setZipEntries] = useState<ZipEntryInfo[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const file = files[index];
  const kind = file ? getPreviewKind(file) : 'unsupported';

  useEffect(() => {
    setIndex(Math.max(0, Math.min(initialIndex, files.length - 1)));
  }, [initialIndex, files.length]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' && index < files.length - 1) setIndex((i) => i + 1);
      if (e.key === 'ArrowLeft' && index > 0) setIndex((i) => i - 1);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [index, files.length, onClose]);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setStreamUrl(null);
    setTextContent(null);
    setZipEntries(null);

    const load = async () => {
      try {
        const url = resolveStreamUrl
          ? await resolveStreamUrl(file, false)
          : publicShareToken
          ? `/api/public/share/${encodeURIComponent(publicShareToken)}/file/${encodeURIComponent(file.storageKey)}`
          : await getSignedStreamUrl(file.storageKey, file.name, file.mimeType, false);

        if (cancelled) return;
        setStreamUrl(url);

        if (kind === 'code') {
          if (file.size > 2 * 1024 * 1024) {
            setError('Text preview is limited to files under 2 MB. Download the file to view it locally.');
          } else {
            const res = await fetch(url);
            if (!res.ok) throw new Error('Could not load text content.');
            const text = await res.text();
            if (!cancelled) setTextContent(text);
          }
        } else if (kind === 'zip') {
          if (file.size > 40 * 1024 * 1024) {
            setError('Archive inspection is limited to ZIP files under 40 MB.');
          } else {
            const res = await fetch(url);
            if (!res.ok) throw new Error('Could not read ZIP archive.');
            const buf = await res.arrayBuffer();
            const zip = await JSZip.loadAsync(buf);
            const entries: ZipEntryInfo[] = [];
            zip.forEach((relativePath, entry) => {
              const data = entry as JSZip.JSZipObject & { _data?: { uncompressedSize?: number } };
              entries.push({
                name: relativePath,
                dir: entry.dir,
                size: data._data?.uncompressedSize || 0,
              });
            });
            entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
            if (!cancelled) setZipEntries(entries);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to preview this file.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [file, kind, publicShareToken, resolveStreamUrl]);

  if (!file) return null;

  const handleDownload = async () => {
    try {
      const url = resolveStreamUrl
        ? await resolveStreamUrl(file, true)
        : publicShareToken
        ? `/api/public/share/${encodeURIComponent(publicShareToken)}/file/${encodeURIComponent(file.storageKey)}?download=1`
        : await getSignedStreamUrl(file.storageKey, file.name, file.mimeType, true);
      triggerDownloadUrl(url, file.name);
    } catch {
      // handled gracefully
    }
  };

  const handleCopyText = async () => {
    if (!textContent) return;
    await navigator.clipboard.writeText(textContent);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Previewing ${file.name}`}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-2 sm:p-6"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.97 }}
        transition={{ duration: 0.16 }}
        onClick={(e) => e.stopPropagation()}
        className={`flex flex-col bg-[#0F172A] border border-slate-800 text-slate-100 shadow-2xl overflow-hidden ${
          fullscreen ? 'w-full h-full rounded-none' : 'w-full max-w-6xl h-[88vh] rounded-2xl'
        }`}
      >
        {/* Top Preview Bar */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-slate-800 bg-slate-900/90 shrink-0">
          <div className="min-w-0 flex items-center gap-3">
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-semibold text-white truncate">{file.name}</h3>
              <p className="text-xs text-slate-400 font-mono tabular-nums">
                {formatBytes(file.size)}
                {files.length > 1 && ` · ${index + 1} of ${files.length}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {allowDownload && (
              <button
                type="button"
                onClick={handleDownload}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 text-xs font-medium transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Download</span>
              </button>
            )}
            {onShare && (
              <button
                type="button"
                onClick={() => onShare(file)}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 px-3 py-2 text-xs font-medium transition-colors"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Share</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen preview'}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-300 transition-colors"
            >
              {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-300 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main Preview Viewport */}
        <div className="relative flex-1 min-h-0 flex items-center justify-center bg-[#090D16] overflow-auto p-4 sm:p-6">
          {files.length > 1 && (
            <>
              <button
                type="button"
                disabled={index === 0}
                onClick={() => setIndex((i) => Math.max(0, i - 1))}
                aria-label="Previous file"
                className="absolute left-3 sm:left-5 top-1/2 -translate-y-1/2 z-20 h-11 w-11 rounded-full bg-slate-900/90 border border-slate-700 text-white flex items-center justify-center hover:bg-slate-800 disabled:opacity-30 transition-all"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                disabled={index === files.length - 1}
                onClick={() => setIndex((i) => Math.min(files.length - 1, i + 1))}
                aria-label="Next file"
                className="absolute right-3 sm:right-5 top-1/2 -translate-y-1/2 z-20 h-11 w-11 rounded-full bg-slate-900/90 border border-slate-700 text-white flex items-center justify-center hover:bg-slate-800 disabled:opacity-30 transition-all"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          {loading && (
            <div className="flex flex-col items-center gap-3 text-slate-400">
              <div className="h-8 w-8 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
              <p className="text-xs">Loading preview...</p>
            </div>
          )}

          {!loading && error && (
            <div className="max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center">
              <FileIcon className="h-10 w-10 text-slate-400 mx-auto mb-3" />
              <p className="text-sm text-slate-200">{error}</p>
              {allowDownload && (
                <button
                  type="button"
                  onClick={handleDownload}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-medium"
                >
                  <Download className="h-4 w-4" />
                  Download File
                </button>
              )}
            </div>
          )}

          {!loading && !error && kind === 'image' && streamUrl && (
            <img
              src={streamUrl}
              alt={file.name}
              referrerPolicy="no-referrer"
              className="max-h-full max-w-full object-contain rounded-lg shadow-lg"
            />
          )}

          {!loading && !error && kind === 'video' && streamUrl && (
            <video
              key={streamUrl}
              src={streamUrl}
              controls
              playsInline
              className="max-h-full max-w-full rounded-xl bg-black shadow-xl"
            />
          )}

          {!loading && !error && kind === 'audio' && streamUrl && (
            <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center shadow-lg">
              <div className="mx-auto mb-5 h-16 w-16 rounded-2xl bg-amber-500/15 text-amber-400 flex items-center justify-center">
                <span className="font-mono text-sm font-semibold uppercase">{file.extension || 'AUDIO'}</span>
              </div>
              <p className="text-base font-semibold text-white truncate">{file.name}</p>
              <p className="text-xs text-slate-400 mt-1 mb-6 font-mono tabular-nums">
                {formatBytes(file.size)}
              </p>
              <audio key={streamUrl} src={streamUrl} controls className="w-full" />
            </div>
          )}

          {!loading && !error && kind === 'pdf' && streamUrl && (
            <iframe
              src={streamUrl}
              title={file.name}
              className="w-full h-full rounded-xl border border-slate-800 bg-white"
            />
          )}

          {!loading && !error && kind === 'code' && textContent !== null && (
            <div className="w-full h-full max-w-4xl rounded-xl border border-slate-800 bg-[#0D1117] flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800 bg-slate-900/70">
                <span className="text-xs font-mono text-slate-400 uppercase">
                  {file.extension || 'text'} · {textContent.split('\n').length} lines
                </span>
                <button
                  type="button"
                  onClick={handleCopyText}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800"
                >
                  {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedCode ? 'Copied' : 'Copy Text'}
                </button>
              </div>
              <div className="flex-1 overflow-auto p-4">
                {textContent.split('\n').map((line, idx) => renderHighlightedLine(line, idx))}
              </div>
            </div>
          )}

          {!loading && !error && kind === 'zip' && zipEntries && (
            <div className="w-full max-w-2xl max-h-full rounded-2xl border border-slate-800 bg-slate-900 flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
                <div className="flex items-center gap-2.5">
                  <FileArchive className="h-5 w-5 text-orange-400" />
                  <div>
                    <h4 className="text-sm font-semibold text-white">ZIP Archive Contents</h4>
                    <p className="text-xs text-slate-400 tabular-nums">
                      {zipEntries.length} item{zipEntries.length === 1 ? '' : 's'}
                    </p>
                  </div>
                </div>
                {allowDownload && (
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 text-xs font-medium"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download ZIP
                  </button>
                )}
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80">
                {zipEntries.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-400">This ZIP archive is empty.</p>
                ) : (
                  zipEntries.map((entry) => (
                    <div key={entry.name} className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {entry.dir ? (
                          <Folder className="h-4 w-4 text-blue-400 shrink-0" />
                        ) : (
                          <FileIcon className="h-4 w-4 text-slate-400 shrink-0" />
                        )}
                        <span className="truncate font-mono text-slate-200">{entry.name}</span>
                      </div>
                      {!entry.dir && (
                        <span className="font-mono tabular-nums text-slate-400 shrink-0">
                          {formatBytes(entry.size)}
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {!loading && !error && kind === 'unsupported' && (
            <div className="max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center">
              <FileIcon className="h-12 w-12 text-slate-400 mx-auto mb-3" />
              <h4 className="text-base font-semibold text-white">Preview not available</h4>
              <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                This file format ({file.extension || file.mimeType}) cannot be rendered directly in the browser.
              </p>
              {allowDownload && (
                <button
                  type="button"
                  onClick={handleDownload}
                  className="mt-5 inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-sm font-medium"
                >
                  <Download className="h-4 w-4" />
                  Download ({formatBytes(file.size)})
                </button>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
