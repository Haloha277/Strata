export type FileCategory =
  | 'images'
  | 'videos'
  | 'documents'
  | 'audio'
  | 'archives'
  | 'software'
  | 'code'
  | 'other';

export type PublicationStatus = 'private' | 'unlisted' | 'public';

export type ThemeMode = 'light' | 'dark' | 'system';

export type LanguageCode = 'en' | 'es' | 'fr' | 'de' | 'ja';

export type NavTab = 'home' | 'files' | 'global' | 'shared' | 'recent' | 'profile';

export type ViewMode = 'grid' | 'list';

export type FilterType =
  | 'all'
  | 'images'
  | 'videos'
  | 'documents'
  | 'audio'
  | 'archives'
  | 'software'
  | 'code'
  | 'other'
  | 'shared'
  | 'favorites';

export type GlobalSortOption =
  | 'recent_published'
  | 'recent_updated'
  | 'most_downloaded'
  | 'most_popular'
  | 'name_asc'
  | 'name_desc';

export type SortField = 'name' | 'date' | 'size' | 'type';

export type SortDirection = 'asc' | 'desc';

export type SharePermission = 'view' | 'download';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  username?: string;
  bio?: string;
  publicProfileEnabled?: boolean;
  photoURL: string;
  theme: ThemeMode;
  language: LanguageCode;
  storageQuotaBytes: number;
  createdAt: string;
  updatedAt: string;
}

export interface FolderRecord {
  id: string;
  ownerId: string;
  name: string;
  parentId: string; // 'root' or parent folderId
  color: string;
  isShared: boolean;
  shareToken: string;
  createdAt: string;
  updatedAt: string;
}

export interface FileRecord {
  id: string;
  ownerId: string;
  folderId: string; // 'root' or folderId
  name: string;
  extension: string;
  mimeType: string;
  category: FileCategory;
  size: number;
  storageKey: string;
  isFavorite: boolean;
  isShared: boolean;
  shareToken: string;
  description?: string;
  publicationStatus?: PublicationStatus;
  passwordProtected?: boolean;
  allowDownload?: boolean;
  publishedAt?: string;
  lastAccessedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShareLinkRecord {
  shareToken: string;
  ownerId: string;
  resourceType: 'file' | 'folder' | 'collection';
  resourceId: string;
  resourceIds: string[];
  title: string;
  permission: SharePermission;
  enabled: boolean;
  expiresAt: string; // ISO string or ''
  createdAt: string;
  updatedAt: string;
}

export interface PublicSharePayload {
  shareToken: string;
  resourceType: 'file' | 'folder' | 'collection';
  title: string;
  permission: SharePermission;
  expiresAt: string;
  createdAt?: string;
  updatedAt: string;
  items: Array<{
    fileId: string;
    storageKey: string;
    name: string;
    mimeType: string;
    size: number;
    extension: string;
    category: FileCategory;
  }>;
}

export interface PublicPublisherSummary {
  uid: string;
  username: string;
  displayName: string;
  photoURL: string;
  bio?: string;
  discoverable: boolean;
}

export interface PublicFileCard {
  fileId: string;
  ownerId: string;
  name: string;
  extension: string;
  mimeType: string;
  category: FileCategory;
  size: number;
  description: string;
  publicationStatus: PublicationStatus;
  passwordProtected: boolean;
  allowDownload: boolean;
  publishedAt: string;
  createdAt: string;
  updatedAt: string;
  viewCount: number;
  downloadCount: number;
  publisher: PublicPublisherSummary;
  thumbnailUrl: string | null;
}

export interface GlobalDiscoveryResponse {
  items: PublicFileCard[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasMore: boolean;
  discovery?: {
    trending: PublicFileCard[];
    recentlyPublished: PublicFileCard[];
    popular: PublicFileCard[];
    recentlyUpdated: PublicFileCard[];
    featuredCategories: Array<{
      category: FileCategory;
      count: number;
      totalDownloads: number;
      totalViews: number;
    }>;
    totalPublicFiles: number;
  };
}

export interface PublicFileDetailsResponse {
  file: PublicFileCard;
  requiresPassword: boolean;
  unlocked: boolean;
  streamUrl: string | null;
  downloadUrl: string | null;
}

export interface OwnerPublicationItem {
  fileId: string;
  ownerId: string;
  storageKey: string;
  name: string;
  extension: string;
  mimeType: string;
  category: FileCategory;
  size: number;
  description: string;
  publicationStatus: PublicationStatus;
  passwordProtected: boolean;
  allowDownload: boolean;
  publishedAt: string;
  createdAt: string;
  updatedAt: string;
  viewCount: number;
  downloadCount: number;
}

export interface FileAnalyticsPayload {
  fileId: string;
  fileName: string;
  publicationStatus: PublicationStatus;
  totalViews: number;
  totalDownloads: number;
  conversionRate: number;
  recentActivity: Array<{
    id: string;
    type: 'view' | 'download';
    timestamp: string;
    viewerType: 'visitor' | 'member';
  }>;
  dailyTrends: Array<{
    date: string;
    views: number;
    downloads: number;
  }>;
}

export interface PublicProfilePayload {
  profile: PublicPublisherSummary;
  stats: {
    publicFileCount: number;
    totalDownloads: number;
    totalViews: number;
  };
  files: PublicFileCard[];
}

export interface UploadTask {
  localId: string;
  file: File;
  fileName: string;
  folderId: string;
  size: number;
  uploadedBytes: number;
  progress: number; // 0-100
  status: 'queued' | 'uploading' | 'finalizing' | 'completed' | 'failed' | 'cancelled';
  error?: string;
  abortController?: AbortController;
  uploadSessionId?: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}
