import {
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileText,
  FileVideo,
  FolderPlus,
  FolderUp,
  HardDrive,
  Layers,
  Package,
  Share2,
  Upload,
} from 'lucide-react';
import { formatBytes, formatRelativeOrDate } from '../lib/fileUtils';
import { getDictionary } from '../lib/i18n';
import type { FileCategory, FileRecord, FilterType, UserProfile } from '../types/storage';
import { FileActionMenu, type FileActionType } from './FileActionMenu';
import { FileThumbnail } from './FileThumbnail';

interface HomeDashboardProps {
  profile: UserProfile;
  files: FileRecord[];
  folderCount: number;
  shareCount: number;
  onUploadFilesClick: () => void;
  onUploadFolderClick: () => void;
  onNewFolderClick: () => void;
  onNavigateFiles: (filter?: FilterType) => void;
  onNavigateShared: () => void;
  onPreviewFile: (file: FileRecord) => void;
  onFileAction: (action: FileActionType, file: FileRecord) => void;
}

const CATEGORY_META: Array<{
  id: FileCategory;
  label: string;
  color: string;
  icon: typeof FileImage;
}> = [
  { id: 'images', label: 'Images', color: '#2563EB', icon: FileImage },
  { id: 'videos', label: 'Videos', color: '#6366F1', icon: FileVideo },
  { id: 'documents', label: 'Documents', color: '#0EA5E9', icon: FileText },
  { id: 'audio', label: 'Audio', color: '#F59E0B', icon: FileAudio },
  { id: 'archives', label: 'Archives', color: '#EA580C', icon: FileArchive },
  { id: 'software', label: 'Software', color: '#8B5CF6', icon: Package },
  { id: 'code', label: 'Code', color: '#10B981', icon: FileCode2 },
  { id: 'other', label: 'Other', color: '#64748B', icon: Layers },
];

export function HomeDashboard({
  profile,
  files,
  folderCount,
  shareCount,
  onUploadFilesClick,
  onUploadFolderClick,
  onNewFolderClick,
  onNavigateFiles,
  onNavigateShared,
  onPreviewFile,
  onFileAction,
}: HomeDashboardProps) {
  const dict = getDictionary(profile.language);
  const hour = new Date().getHours();
  const greeting =
    hour < 12
      ? dict.home.greetingMorning
      : hour < 18
      ? dict.home.greetingAfternoon
      : dict.home.greetingEvening;

  const totalUsed = files.reduce((acc, f) => acc + f.size, 0);
  const quota = profile.storageQuotaBytes || 10 * 1024 * 1024 * 1024;
  const available = Math.max(0, quota - totalUsed);
  const usedPct = Math.min(100, (totalUsed / quota) * 100);

  const categoryStats = CATEGORY_META.map((cat) => {
    const matching = files.filter((f) => f.category === cat.id);
    const bytes = matching.reduce((acc, f) => acc + f.size, 0);
    return {
      ...cat,
      count: matching.length,
      bytes,
      pctOfQuota: quota > 0 ? (bytes / quota) * 100 : 0,
    };
  });

  const recentUploads = [...files]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 6);

  const recentlyAccessed = [...files]
    .sort((a, b) => Date.parse(b.lastAccessedAt) - Date.parse(a.lastAccessedAt))
    .slice(0, 4);

  return (
    <div className="space-y-8">
      {/* Greeting & Quick Upload Hero */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-center gap-4 min-w-0">
            <img
              src={profile.photoURL || '/src/assets/images/user_profile_avatar_1796127768461.jpg'}
              alt={profile.displayName}
              referrerPolicy="no-referrer"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src =
                  '/src/assets/images/user_profile_avatar_1796127768461.jpg';
              }}
              className="h-14 w-14 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
            <div className="min-w-0">
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 truncate">
                {greeting}, {profile.displayName}
              </h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                {profile.email} · {files.length} files · {folderCount} folders · {shareCount} active shares
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onUploadFilesClick}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap"
            >
              <Upload className="h-4 w-4" />
              {dict.actions.uploadFiles}
            </button>
            <button
              type="button"
              onClick={onUploadFolderClick}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap"
            >
              <FolderUp className="h-4 w-4" />
              {dict.actions.uploadFolder}
            </button>
          </div>
        </div>

        {/* Storage Usage Visualization */}
        <div className="mt-8 pt-6 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-3">
            <div className="flex items-center gap-2.5">
              <HardDrive className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {dict.home.storageTitle}
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 font-mono tabular-nums">
              <span className="font-semibold text-slate-900 dark:text-white">{formatBytes(totalUsed)}</span>{' '}
              {dict.home.usedOf} {formatBytes(quota)} · {formatBytes(available)} {dict.home.available} (
              {usedPct.toFixed(1)}%)
            </p>
          </div>

          <div className="h-3 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
            {categoryStats.map((cat) =>
              cat.bytes > 0 ? (
                <div
                  key={cat.id}
                  title={`${cat.label}: ${formatBytes(cat.bytes)}`}
                  style={{
                    width: `${Math.max(0.8, cat.pctOfQuota)}%`,
                    backgroundColor: cat.color,
                  }}
                  className="h-full transition-all duration-300"
                />
              ) : null
            )}
          </div>

          {/* Category Breakdown Grid */}
          <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
            {categoryStats.map((cat) => {
              const Icon = cat.icon;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onNavigateFiles(cat.id)}
                  className="text-left rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 hover:border-blue-400 dark:hover:border-blue-600 p-4 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Icon className="h-4 w-4 shrink-0" style={{ color: cat.color }} />
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {cat.count}
                    </span>
                  </div>
                  <p className="mt-3 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {cat.label}
                  </p>
                  <p className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {formatBytes(cat.bytes)}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Quick Actions Strip */}
      <section>
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
          {dict.home.quickActions}
        </h2>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <QuickActionCard
            icon={Upload}
            title={dict.actions.uploadFiles}
            subtitle="Multi-file & drag-and-drop"
            onClick={onUploadFilesClick}
          />
          <QuickActionCard
            icon={FolderPlus}
            title={dict.actions.newFolder}
            subtitle="Organize nested directories"
            onClick={onNewFolderClick}
          />
          <QuickActionCard
            icon={FolderUp}
            title={dict.actions.uploadFolder}
            subtitle="Preserve folder uploads"
            onClick={onUploadFolderClick}
          />
          <QuickActionCard
            icon={Share2}
            title="Manage Shared Links"
            subtitle={`${shareCount} active public link${shareCount === 1 ? '' : 's'}`}
            onClick={onNavigateShared}
          />
        </div>
      </section>

      {/* Recent Uploads & Recently Accessed */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <section className="xl:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6">
          <div className="flex items-center justify-between gap-4 mb-5">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {dict.home.recentUploads}
            </h2>
            <button
              type="button"
              onClick={() => onNavigateFiles('all')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              {dict.home.viewAllFiles}
            </button>
          </div>

          {recentUploads.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-10 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No files uploaded yet</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Upload your first document, image, video, or archive to store it permanently in your cloud vault.
              </p>
              <button
                type="button"
                onClick={onUploadFilesClick}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-medium"
              >
                <Upload className="h-3.5 w-3.5" />
                {dict.actions.uploadFiles}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {recentUploads.map((file) => (
                <div
                  key={file.id}
                  onClick={() => onPreviewFile(file)}
                  className="group cursor-pointer rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 hover:border-blue-400 dark:hover:border-blue-600 p-3.5 transition-colors"
                >
                  <FileThumbnail file={file} size="md" />
                  <div className="mt-3 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {file.name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                        {formatBytes(file.size)} · {formatRelativeOrDate(file.createdAt)}
                      </p>
                    </div>
                    <FileActionMenu file={file} onAction={onFileAction} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
            {dict.home.recentlyAccessed}
          </h2>

          {recentlyAccessed.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
              Files you preview or download will appear here for fast access.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentlyAccessed.map((file) => (
                <div
                  key={file.id}
                  onClick={() => onPreviewFile(file)}
                  className="cursor-pointer py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 -mx-2 px-2 rounded-xl transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <FileThumbnail file={file} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {file.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                        {formatBytes(file.size)} · {formatRelativeOrDate(file.lastAccessedAt)}
                      </p>
                    </div>
                  </div>
                  <FileActionMenu file={file} onAction={onFileAction} />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function QuickActionCard({
  icon: Icon,
  title,
  subtitle,
  onClick,
}: {
  icon: typeof Upload;
  title: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-blue-400 dark:hover:border-blue-600 p-5 transition-colors"
    >
      <div className="h-9 w-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3">
        <Icon className="h-4 w-4" />
      </div>
      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</p>
      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
    </button>
  );
}
