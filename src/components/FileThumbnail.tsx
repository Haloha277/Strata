import { useEffect, useState } from 'react';
import {
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  File as FileIcon,
  Lock,
  Package,
} from 'lucide-react';
import { isImageThumbnailSupported } from '../lib/fileUtils';
import { getSignedStreamUrl } from '../services/storageApi';
import type { FileCategory } from '../types/storage';

interface ThumbnailFileInput {
  name: string;
  extension: string;
  mimeType: string;
  category: FileCategory;
  storageKey?: string;
}

interface FileThumbnailProps {
  file: ThumbnailFileInput;
  size?: 'sm' | 'md' | 'lg';
  publicShareToken?: string;
  directThumbUrl?: string | null;
  locked?: boolean;
}

export function FileThumbnail({
  file,
  size = 'md',
  publicShareToken,
  directThumbUrl,
  locked = false,
}: FileThumbnailProps) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const canShowImageThumb = !locked && isImageThumbnailSupported(file);

  useEffect(() => {
    let cancelled = false;
    setLoadFailed(false);

    if (!canShowImageThumb) {
      setThumbUrl(null);
      return;
    }

    if (directThumbUrl !== undefined) {
      setThumbUrl(directThumbUrl);
      return;
    }

    if (publicShareToken && file.storageKey) {
      setThumbUrl(
        `/api/public/share/${encodeURIComponent(publicShareToken)}/file/${encodeURIComponent(file.storageKey)}`
      );
      return;
    }

    if (!file.storageKey) {
      setThumbUrl(null);
      return;
    }

    void getSignedStreamUrl(file.storageKey, file.name, file.mimeType, false)
      .then((url) => {
        if (!cancelled) setThumbUrl(url);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [canShowImageThumb, directThumbUrl, file.storageKey, file.name, file.mimeType, publicShareToken]);

  const dimClass =
    size === 'sm'
      ? 'h-10 w-10 rounded-lg'
      : size === 'lg'
      ? 'h-36 w-full rounded-xl'
      : 'h-32 w-full rounded-xl';

  if (locked) {
    const lockIconSize = size === 'sm' ? 'h-4 w-4' : 'h-8 w-8';
    return (
      <div
        className={`${dimClass} bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex flex-col items-center justify-center shrink-0 select-none border border-amber-200/70 dark:border-amber-900/50`}
      >
        <Lock className={lockIconSize} />
        {size !== 'sm' && (
          <span className="mt-2 text-[11px] font-mono font-medium uppercase tracking-wider">
            Password Protected
          </span>
        )}
      </div>
    );
  }

  if (canShowImageThumb && thumbUrl && !loadFailed) {
    return (
      <div className={`${dimClass} overflow-hidden bg-slate-100 dark:bg-slate-800/70 shrink-0 relative`}>
        <img
          src={thumbUrl}
          alt={file.name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setLoadFailed(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  const ext = file.extension.toLowerCase();
  let Icon = FileIcon;
  let iconBg = 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300';

  if (file.category === 'images') {
    Icon = FileImage;
    iconBg = 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400';
  } else if (file.category === 'videos') {
    Icon = FileVideo;
    iconBg = 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400';
  } else if (file.category === 'audio') {
    Icon = FileAudio;
    iconBg = 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400';
  } else if (file.category === 'archives') {
    Icon = FileArchive;
    iconBg = 'bg-orange-50 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400';
  } else if (file.category === 'software') {
    Icon = Package;
    iconBg = 'bg-violet-50 dark:bg-violet-950/60 text-violet-600 dark:text-violet-400';
  } else if (
    file.category === 'code' ||
    ['ts', 'tsx', 'js', 'jsx', 'json', 'py', 'html', 'css', 'sql', 'sh', 'yaml', 'yml', 'xml', 'go', 'rs'].includes(ext)
  ) {
    Icon = FileCode2;
    iconBg = 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400';
  } else if (['csv', 'xls', 'xlsx'].includes(ext)) {
    Icon = FileSpreadsheet;
    iconBg = 'bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400';
  } else if (file.category === 'documents') {
    Icon = FileText;
    iconBg = 'bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400';
  }

  const iconSize = size === 'sm' ? 'h-5 w-5' : 'h-9 w-9';

  return (
    <div className={`${dimClass} ${iconBg} flex flex-col items-center justify-center shrink-0 select-none`}>
      <Icon className={iconSize} />
      {size !== 'sm' && file.extension && (
        <span className="mt-2 text-[11px] font-mono font-medium uppercase tracking-wider opacity-80">
          {file.extension}
        </span>
      )}
    </div>
  );
}
