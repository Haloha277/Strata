import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import { createRequire } from 'module';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';

const require = createRequire(import.meta.url);
const archiver = require('archiver') as (
  format: 'zip',
  options?: import('archiver').ArchiverOptions
) => import('archiver').Archiver;

dotenv.config();

const PORT = 3000;
const VAULT_ROOT = path.resolve(process.cwd(), 'storage_vault');
const BLOBS_INDEX_PATH = path.resolve(VAULT_ROOT, '_blobs.json');
const SHARES_INDEX_PATH = path.resolve(VAULT_ROOT, '_shares.json');
const PUBLICATIONS_INDEX_PATH = path.resolve(VAULT_ROOT, '_publications.json');
const PUB_SECRETS_INDEX_PATH = path.resolve(VAULT_ROOT, '_pub_secrets.json');
const PUB_PROFILES_INDEX_PATH = path.resolve(VAULT_ROOT, '_pub_profiles.json');
const ANALYTICS_INDEX_PATH = path.resolve(VAULT_ROOT, '_analytics.json');
const REPORTS_INDEX_PATH = path.resolve(VAULT_ROOT, '_reports.json');
const MAX_SINGLE_FILE_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB
const DEFAULT_QUOTA_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB
const TICKET_SECRET = process.env.TICKET_SECRET || crypto.randomBytes(32).toString('hex');

fs.mkdirSync(VAULT_ROOT, { recursive: true });

type PublicationStatus = 'private' | 'unlisted' | 'public';
type FileCategoryType =
  | 'images'
  | 'videos'
  | 'documents'
  | 'audio'
  | 'archives'
  | 'software'
  | 'code'
  | 'other';

const VALID_CATEGORIES = new Set<FileCategoryType>([
  'images',
  'videos',
  'documents',
  'audio',
  'archives',
  'software',
  'code',
  'other',
]);

interface BlobMeta {
  storageKey: string;
  ownerId: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

interface ShareRecord {
  shareToken: string;
  ownerId: string;
  resourceType: 'file' | 'folder' | 'collection';
  resourceId: string;
  title: string;
  permission: 'view' | 'download';
  enabled: boolean;
  expiresAt: string;
  items: Array<{
    fileId: string;
    storageKey: string;
    name: string;
    mimeType: string;
    size: number;
    extension: string;
    category: string;
  }>;
  updatedAt: string;
}

interface PublicationRecord {
  fileId: string;
  ownerId: string;
  storageKey: string;
  name: string;
  extension: string;
  mimeType: string;
  category: FileCategoryType;
  size: number;
  description: string;
  publicationStatus: PublicationStatus;
  passwordProtected: boolean;
  allowDownload: boolean;
  publishedAt: string;
  createdAt: string;
  updatedAt: string;
}

interface PublicationSecret {
  salt: string;
  hash: string;
  updatedAt: string;
}

interface PublicProfileRecord {
  uid: string;
  username: string;
  displayName: string;
  photoURL: string;
  bio: string;
  discoverable: boolean;
  updatedAt: string;
}

interface AnalyticsEventEntry {
  id: string;
  type: 'view' | 'download';
  timestamp: string;
  viewerType: 'visitor' | 'member';
}

interface FileAnalyticsRecord {
  views: number;
  downloads: number;
  daily: Record<string, { views: number; downloads: number }>;
  recentActivity: AnalyticsEventEntry[];
}

interface FileReportRecord {
  reportId: string;
  fileId: string;
  ownerId: string;
  fileName: string;
  reporterUid: string | null;
  reason: string;
  details: string;
  createdAt: string;
}

interface UploadSession {
  uploadId: string;
  ownerId: string;
  fileName: string;
  mimeType: string;
  totalSize: number;
  receivedBytes: number;
  tempPath: string;
  createdAt: number;
}

interface AuthenticatedRequest extends Request {
  uid?: string;
  email?: string;
}

const activeUploads = new Map<string, UploadSession>();
const passwordAttemptMap = new Map<string, { failures: number; windowStart: number; lockedUntil: number }>();
const engagementDedupeMap = new Map<string, number>();

function readJsonStore<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonStoreAtomic(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

let blobsCache: Record<string, BlobMeta> = readJsonStore<Record<string, BlobMeta>>(BLOBS_INDEX_PATH, {});
let sharesCache: Record<string, ShareRecord> = readJsonStore<Record<string, ShareRecord>>(SHARES_INDEX_PATH, {});
let publicationsCache: Record<string, PublicationRecord> = readJsonStore<Record<string, PublicationRecord>>(
  PUBLICATIONS_INDEX_PATH,
  {}
);
let pubSecretsCache: Record<string, PublicationSecret> = readJsonStore<Record<string, PublicationSecret>>(
  PUB_SECRETS_INDEX_PATH,
  {}
);
let pubProfilesCache: Record<string, PublicProfileRecord> = readJsonStore<Record<string, PublicProfileRecord>>(
  PUB_PROFILES_INDEX_PATH,
  {}
);
let analyticsCache: Record<string, FileAnalyticsRecord> = readJsonStore<Record<string, FileAnalyticsRecord>>(
  ANALYTICS_INDEX_PATH,
  {}
);
let reportsCache: FileReportRecord[] = readJsonStore<FileReportRecord[]>(REPORTS_INDEX_PATH, []);

function saveBlobsCache(): void {
  writeJsonStoreAtomic(BLOBS_INDEX_PATH, blobsCache);
}

function saveSharesCache(): void {
  writeJsonStoreAtomic(SHARES_INDEX_PATH, sharesCache);
}

function savePublicationsCache(): void {
  writeJsonStoreAtomic(PUBLICATIONS_INDEX_PATH, publicationsCache);
}

function savePubSecretsCache(): void {
  writeJsonStoreAtomic(PUB_SECRETS_INDEX_PATH, pubSecretsCache);
}

function savePubProfilesCache(): void {
  writeJsonStoreAtomic(PUB_PROFILES_INDEX_PATH, pubProfilesCache);
}

function saveAnalyticsCache(): void {
  writeJsonStoreAtomic(ANALYTICS_INDEX_PATH, analyticsCache);
}

function saveReportsCache(): void {
  writeJsonStoreAtomic(REPORTS_INDEX_PATH, reportsCache);
}

function isValidId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function sanitizeFileName(name: string): string {
  const cleaned = path.basename(String(name || 'file')).replace(/[\r\n\0<>:"/\\|?*]+/g, '_').trim();
  return cleaned.slice(0, 255) || 'untitled';
}

function getUserVaultDir(uid: string): string {
  if (!isValidId(uid)) throw new Error('Invalid user identifier');
  const userDir = path.resolve(VAULT_ROOT, uid);
  if (!userDir.startsWith(VAULT_ROOT + path.sep)) {
    throw new Error('Path confinement violation');
  }
  fs.mkdirSync(userDir, { recursive: true });
  return userDir;
}

function resolveUserFilePath(uid: string, fileKey: string): string {
  if (!isValidId(uid) || !/^[a-zA-Z0-9._-]{1,160}$/.test(fileKey)) {
    throw new Error('Invalid file path key');
  }
  const userDir = getUserVaultDir(uid);
  const resolved = path.resolve(userDir, fileKey);
  if (!resolved.startsWith(userDir + path.sep)) {
    throw new Error('Path confinement violation');
  }
  return resolved;
}

function getUserUsedBytes(uid: string): number {
  let total = 0;
  for (const meta of Object.values(blobsCache)) {
    if (meta.ownerId === uid) total += meta.size;
  }
  return total;
}

function signTicket(payload: Record<string, unknown>, ttlSeconds = 300): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = Buffer.from(JSON.stringify({ ...payload, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', TICKET_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyTicket<T extends Record<string, unknown>>(token: string): (T & { exp: number }) | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    const expected = crypto.createHmac('sha256', TICKET_SECRET).update(body).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as T & { exp: number };
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

// Initialize Firebase Admin (for ID token verification only — works on all projects without IAM)
const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
let adminAuthEnabled = false;
if (fs.existsSync(firebaseConfigPath)) {
  try {
    const fbConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as { projectId?: string };
    if (fbConfig.projectId && fbConfig.projectId !== 'remixed-project-id') {
      const app = getApps().length ? getApp() : initializeApp({ projectId: fbConfig.projectId });
      getAuth(app);
      adminAuthEnabled = true;
    }
  } catch (err) {
    console.error('Failed to initialize Firebase Admin for token verification:', err);
  }
}

function hashPassword(password: string): PublicationSecret {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash, updatedAt: new Date().toISOString() };
}

function verifyPasswordHash(password: string, secret: PublicationSecret): boolean {
  try {
    const derived = crypto.scryptSync(password, secret.salt, 64);
    const stored = Buffer.from(secret.hash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

function normalizeUsername(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 32);
}

function ensurePublisherProfile(uid: string, displayName?: string, photoURL?: string): PublicProfileRecord {
  const existing = pubProfilesCache[uid];
  if (existing) {
    let changed = false;
    if (displayName && displayName.trim() && existing.displayName !== displayName.trim().slice(0, 100)) {
      existing.displayName = displayName.trim().slice(0, 100);
      changed = true;
    }
    if (typeof photoURL === 'string' && photoURL !== existing.photoURL && photoURL.length <= 1024) {
      existing.photoURL = photoURL;
      changed = true;
    }
    if (changed) {
      existing.updatedAt = new Date().toISOString();
      savePubProfilesCache();
    }
    return existing;
  }

  const baseSlug = normalizeUsername(displayName || 'creator') || 'creator';
  const suffix = uid.slice(-4).toLowerCase().replace(/[^a-z0-9]/g, 'x');
  let candidate = `${baseSlug.slice(0, 24)}_${suffix}`;
  const taken = Object.values(pubProfilesCache).some(
    (p) => p.uid !== uid && p.username.toLowerCase() === candidate.toLowerCase()
  );
  if (taken) {
    candidate = `${baseSlug.slice(0, 20)}_${crypto.randomBytes(2).toString('hex')}`;
  }

  const created: PublicProfileRecord = {
    uid,
    username: candidate,
    displayName: (displayName || 'Vault Publisher').trim().slice(0, 100) || 'Vault Publisher',
    photoURL: typeof photoURL === 'string' ? photoURL.slice(0, 1024) : '',
    bio: '',
    discoverable: true,
    updatedAt: new Date().toISOString(),
  };
  pubProfilesCache[uid] = created;
  savePubProfilesCache();
  return created;
}

function getAnalyticsForFile(fileId: string): FileAnalyticsRecord {
  return (
    analyticsCache[fileId] || {
      views: 0,
      downloads: 0,
      daily: {},
      recentActivity: [],
    }
  );
}

function getVisitorKey(req: Request): string {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const ua = String(req.headers['user-agent'] || '').slice(0, 120);
  return crypto.createHash('sha256').update(`${ip}|${ua}`).digest('hex').slice(0, 24);
}

function recordEngagementEvent(fileId: string, type: 'view' | 'download', viewerType: 'visitor' | 'member', visitorKey: string): boolean {
  const dedupeKey = `${visitorKey}:${fileId}:${type}`;
  const now = Date.now();
  const lastAt = engagementDedupeMap.get(dedupeKey) || 0;
  // Deduplicate rapid repeats within 10 minutes
  if (now - lastAt < 10 * 60 * 1000) {
    return false;
  }
  engagementDedupeMap.set(dedupeKey, now);
  if (engagementDedupeMap.size > 10000) {
    const cutoff = now - 15 * 60 * 1000;
    for (const [k, ts] of engagementDedupeMap.entries()) {
      if (ts < cutoff) engagementDedupeMap.delete(k);
    }
  }

  const rec = analyticsCache[fileId] || {
    views: 0,
    downloads: 0,
    daily: {},
    recentActivity: [],
  };
  const dateKey = new Date().toISOString().slice(0, 10);
  if (!rec.daily[dateKey]) {
    rec.daily[dateKey] = { views: 0, downloads: 0 };
  }
  if (type === 'view') {
    rec.views += 1;
    rec.daily[dateKey].views += 1;
  } else {
    rec.downloads += 1;
    rec.daily[dateKey].downloads += 1;
  }

  rec.recentActivity.unshift({
    id: `evt_${crypto.randomBytes(6).toString('hex')}`,
    type,
    timestamp: new Date().toISOString(),
    viewerType,
  });
  if (rec.recentActivity.length > 50) {
    rec.recentActivity = rec.recentActivity.slice(0, 50);
  }

  // Keep last 60 days of daily buckets
  const sortedDays = Object.keys(rec.daily).sort();
  if (sortedDays.length > 60) {
    for (const oldDay of sortedDays.slice(0, sortedDays.length - 60)) {
      delete rec.daily[oldDay];
    }
  }

  analyticsCache[fileId] = rec;
  saveAnalyticsCache();
  return true;
}

function computeRecentVelocityScore(analytics: FileAnalyticsRecord): number {
  const now = Date.now();
  let recentScore = 0;
  for (const [day, counts] of Object.entries(analytics.daily)) {
    const ts = Date.parse(day);
    if (!Number.isNaN(ts) && now - ts <= 7 * 24 * 60 * 60 * 1000) {
      recentScore += counts.views + counts.downloads * 3;
    }
  }
  return recentScore;
}

function isImagePreviewable(mimeType: string, extension: string): boolean {
  const ext = extension.toLowerCase();
  return (
    ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'avif'].includes(ext) ||
    (mimeType || '').toLowerCase().startsWith('image/')
  );
}

function toPublicFileProjection(pub: PublicationRecord, unlocked = false) {
  const profile = ensurePublisherProfile(pub.ownerId);
  const analytics = getAnalyticsForFile(pub.fileId);
  const canExposeStream = !pub.passwordProtected || unlocked;
  return {
    fileId: pub.fileId,
    ownerId: pub.ownerId,
    name: pub.name,
    extension: pub.extension,
    mimeType: pub.mimeType,
    category: pub.category,
    size: pub.size,
    description: pub.description,
    publicationStatus: pub.publicationStatus,
    passwordProtected: pub.passwordProtected,
    allowDownload: pub.allowDownload,
    publishedAt: pub.publishedAt,
    createdAt: pub.createdAt,
    updatedAt: pub.updatedAt,
    viewCount: analytics.views,
    downloadCount: analytics.downloads,
    publisher: {
      uid: profile.uid,
      username: profile.username,
      displayName: profile.displayName,
      photoURL: profile.photoURL,
      discoverable: profile.discoverable,
    },
    thumbnailUrl:
      canExposeStream && isImagePreviewable(pub.mimeType, pub.extension)
        ? `/api/public/files/${encodeURIComponent(pub.fileId)}/stream`
        : null,
  };
}

async function getOptionalUid(req: Request): Promise<string | null> {
  if (!adminAuthEnabled) return null;
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  try {
    const decoded = await getAuth().verifyIdToken(authHeader.slice(7).trim());
    return isValidId(decoded.uid) ? decoded.uid : null;
  } catch {
    return null;
  }
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!adminAuthEnabled) {
    res.status(503).json({ error: 'Authentication service is not configured.' });
    return;
  }
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }
  try {
    const decoded = await getAuth().verifyIdToken(idToken);
    if (!isValidId(decoded.uid)) {
      res.status(401).json({ error: 'Invalid user identity.' });
      return;
    }
    req.uid = decoded.uid;
    req.email = decoded.email;
    next();
  } catch {
    res.status(401).json({ error: 'Authentication session expired or invalid.' });
  }
}

function serveFileWithRange(
  req: Request,
  res: Response,
  filePath: string,
  fileName: string,
  mimeType: string,
  asAttachment: boolean,
  options?: { noStore?: boolean }
): void {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'File object not found in storage.' });
    return;
  }
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const safeName = sanitizeFileName(fileName);
  const encodedName = encodeURIComponent(safeName);
  const dispositionType = asAttachment ? 'attachment' : 'inline';

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', mimeType || 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `${dispositionType}; filename="${safeName.replace(/"/g, '')}"; filename*=UTF-8''${encodedName}`
  );
  res.setHeader('Cache-Control', options?.noStore ? 'no-store, no-cache, must-revalidate' : 'private, max-age=60');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const rangeHeader = req.headers.range;
  if (rangeHeader && fileSize > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(fileSize));
  if (fileSize === 0) {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

function streamZipArchive(
  res: Response,
  archiveName: string,
  entries: Array<{ filePath: string; name: string }>
): void {
  const safeArchiveName = sanitizeFileName(archiveName.endsWith('.zip') ? archiveName : `${archiveName}.zip`);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${safeArchiveName.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(safeArchiveName)}`
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to generate ZIP archive.' });
    } else {
      res.end();
    }
  });
  archive.pipe(res);

  const usedNames = new Map<string, number>();
  for (const entry of entries) {
    if (!fs.existsSync(entry.filePath)) continue;
    const baseName = sanitizeFileName(entry.name);
    const count = usedNames.get(baseName.toLowerCase()) || 0;
    usedNames.set(baseName.toLowerCase(), count + 1);

    let entryName = baseName;
    if (count > 0) {
      const ext = path.extname(baseName);
      const stem = ext ? baseName.slice(0, -ext.length) : baseName;
      entryName = `${stem} (${count})${ext}`;
    }
    archive.file(entry.filePath, { name: entryName });
  }

  void archive.finalize();
}

function isShareExpired(share: ShareRecord): boolean {
  if (!share.expiresAt) return false;
  const ts = Date.parse(share.expiresAt);
  return !Number.isNaN(ts) && ts < Date.now();
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  const uploadStorage = multer.diskStorage({
    destination: (req, _file, cb) => {
      try {
        const authReq = req as AuthenticatedRequest;
        const dir = getUserVaultDir(authReq.uid || '');
        cb(null, dir);
      } catch (err) {
        cb(err instanceof Error ? err : new Error('Storage path error'), '');
      }
    },
    filename: (_req, _file, cb) => {
      cb(null, `.tmp_${crypto.randomBytes(12).toString('hex')}`);
    },
  });

  const uploadMiddleware = multer({
    storage: uploadStorage,
    limits: { fileSize: MAX_SINGLE_FILE_BYTES },
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Single-request multipart upload (reliable fallback & small/medium files)
  app.post('/api/upload', requireAuth, uploadMiddleware.single('file'), (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const uploaded = req.file;
    if (!uploaded) {
      res.status(400).json({ error: 'No file payload provided.' });
      return;
    }

    try {
      const usedBytes = getUserUsedBytes(uid);
      if (usedBytes + uploaded.size > DEFAULT_QUOTA_BYTES) {
        fs.unlinkSync(uploaded.path);
        res.status(413).json({ error: 'Storage quota exceeded (10 GB limit).' });
        return;
      }

      const storageKey = `blob_${crypto.randomBytes(12).toString('hex')}`;
      const finalPath = resolveUserFilePath(uid, storageKey);
      fs.renameSync(uploaded.path, finalPath);

      const originalName = sanitizeFileName(req.body?.fileName || uploaded.originalname || 'file');
      const mimeType = typeof uploaded.mimetype === 'string' && uploaded.mimetype
        ? uploaded.mimetype.slice(0, 160)
        : 'application/octet-stream';

      const meta: BlobMeta = {
        storageKey,
        ownerId: uid,
        fileName: originalName,
        mimeType,
        size: uploaded.size,
        createdAt: new Date().toISOString(),
      };
      blobsCache[storageKey] = meta;
      saveBlobsCache();

      res.status(201).json({
        storageKey,
        size: uploaded.size,
        mimeType,
        fileName: originalName,
      });
    } catch {
      if (uploaded && fs.existsSync(uploaded.path)) {
        try { fs.unlinkSync(uploaded.path); } catch { /* ignore */ }
      }
      res.status(500).json({ error: 'Failed to persist uploaded file.' });
    }
  });

  // Resumable chunked upload: Initialize session
  app.post('/api/upload/init', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const { fileName, mimeType, totalSize } = req.body as {
      fileName?: string;
      mimeType?: string;
      totalSize?: number;
    };

    if (typeof totalSize !== 'number' || totalSize < 0 || totalSize > MAX_SINGLE_FILE_BYTES) {
      res.status(400).json({ error: 'Invalid file size.' });
      return;
    }

    const usedBytes = getUserUsedBytes(uid);
    if (usedBytes + totalSize > DEFAULT_QUOTA_BYTES) {
      res.status(413).json({ error: 'Storage quota exceeded (10 GB limit).' });
      return;
    }

    try {
      const uploadId = `up_${crypto.randomBytes(12).toString('hex')}`;
      const tempPath = resolveUserFilePath(uid, `.part_${uploadId}`);
      fs.writeFileSync(tempPath, Buffer.alloc(0));

      const session: UploadSession = {
        uploadId,
        ownerId: uid,
        fileName: sanitizeFileName(fileName || 'file'),
        mimeType: typeof mimeType === 'string' && mimeType ? mimeType.slice(0, 160) : 'application/octet-stream',
        totalSize,
        receivedBytes: 0,
        tempPath,
        createdAt: Date.now(),
      };
      activeUploads.set(uploadId, session);
      res.status(201).json({ uploadId, chunkSize: 1024 * 1024 });
    } catch {
      res.status(500).json({ error: 'Could not initialize upload session.' });
    }
  });

  // Resumable chunked upload: Receive binary chunk
  app.put(
    '/api/upload/chunk/:uploadId',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '8mb' }),
    (req: AuthenticatedRequest, res) => {
      const uid = req.uid!;
      const uploadId = String(req.params.uploadId || '');
      const session = activeUploads.get(uploadId);
      if (!session || session.ownerId !== uid) {
        res.status(404).json({ error: 'Upload session not found.' });
        return;
      }

      const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const offsetParam = Number(req.query.offset ?? session.receivedBytes);
      if (!Number.isFinite(offsetParam) || offsetParam < 0 || offsetParam > session.totalSize) {
        res.status(400).json({ error: 'Invalid chunk offset.' });
        return;
      }

      try {
        const fd = fs.openSync(session.tempPath, 'r+');
        try {
          fs.writeSync(fd, chunk, 0, chunk.length, offsetParam);
        } finally {
          fs.closeSync(fd);
        }
        session.receivedBytes = Math.max(session.receivedBytes, offsetParam + chunk.length);
        res.json({ receivedBytes: session.receivedBytes });
      } catch {
        res.status(500).json({ error: 'Failed to write upload chunk.' });
      }
    }
  );

  // Resumable chunked upload: Finalize & verify
  app.post('/api/upload/complete/:uploadId', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const uploadId = String(req.params.uploadId || '');
    const session = activeUploads.get(uploadId);
    if (!session || session.ownerId !== uid) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }

    try {
      const stat = fs.statSync(session.tempPath);
      if (stat.size !== session.totalSize) {
        res.status(409).json({
          error: `Incomplete upload: received ${stat.size} of ${session.totalSize} bytes.`,
        });
        return;
      }

      const storageKey = `blob_${crypto.randomBytes(12).toString('hex')}`;
      const finalPath = resolveUserFilePath(uid, storageKey);
      fs.renameSync(session.tempPath, finalPath);
      activeUploads.delete(uploadId);

      const meta: BlobMeta = {
        storageKey,
        ownerId: uid,
        fileName: session.fileName,
        mimeType: session.mimeType,
        size: stat.size,
        createdAt: new Date().toISOString(),
      };
      blobsCache[storageKey] = meta;
      saveBlobsCache();

      res.status(201).json({
        storageKey,
        size: stat.size,
        mimeType: session.mimeType,
        fileName: session.fileName,
      });
    } catch {
      res.status(500).json({ error: 'Failed to finalize uploaded file.' });
    }
  });

  // Cancel & cleanup chunked upload
  app.delete('/api/upload/cancel/:uploadId', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const uploadId = String(req.params.uploadId || '');
    const session = activeUploads.get(uploadId);
    if (session && session.ownerId === uid) {
      activeUploads.delete(uploadId);
      if (fs.existsSync(session.tempPath)) {
        try { fs.unlinkSync(session.tempPath); } catch { /* ignore */ }
      }
    }
    res.json({ cancelled: true });
  });

  // Issue short-lived signed stream/download ticket for authenticated file owner
  app.post('/api/files/ticket', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const { storageKey, fileName, mimeType } = req.body as {
      storageKey?: string;
      fileName?: string;
      mimeType?: string;
    };
    if (!isValidId(storageKey)) {
      res.status(400).json({ error: 'Invalid storageKey.' });
      return;
    }
    const meta = blobsCache[storageKey];
    if (!meta || meta.ownerId !== uid) {
      res.status(403).json({ error: 'Access denied to requested file.' });
      return;
    }
    try {
      const filePath = resolveUserFilePath(uid, storageKey);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'File does not exist in storage vault.' });
        return;
      }
      const ticket = signTicket(
        {
          kind: 'file',
          uid,
          storageKey,
          fileName: sanitizeFileName(fileName || meta.fileName),
          mimeType: typeof mimeType === 'string' && mimeType ? mimeType : meta.mimeType,
        },
        300
      );
      res.json({ ticket });
    } catch {
      res.status(500).json({ error: 'Failed to issue file access ticket.' });
    }
  });

  // Stream or download private file using short-lived signed ticket
  app.get('/api/files/stream', (req, res) => {
    const ticketParam = typeof req.query.ticket === 'string' ? req.query.ticket : '';
    const decoded = verifyTicket<{
      kind: string;
      uid: string;
      storageKey: string;
      fileName: string;
      mimeType: string;
    }>(ticketParam);

    if (!decoded || decoded.kind !== 'file' || !isValidId(decoded.uid) || !isValidId(decoded.storageKey)) {
      res.status(401).json({ error: 'Invalid or expired download ticket.' });
      return;
    }

    try {
      const filePath = resolveUserFilePath(decoded.uid, decoded.storageKey);
      const asAttachment = req.query.download === '1';
      serveFileWithRange(req, res, filePath, decoded.fileName, decoded.mimeType, asAttachment);
    } catch {
      res.status(404).json({ error: 'File unavailable.' });
    }
  });

  // Update blob filename metadata on rename (and sync any publication record)
  app.patch('/api/files/:storageKey/meta', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const storageKey = String(req.params.storageKey || '');
    if (!isValidId(storageKey)) {
      res.status(400).json({ error: 'Invalid storageKey.' });
      return;
    }
    const meta = blobsCache[storageKey];
    if (!meta || meta.ownerId !== uid) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const { fileName, category } = req.body as { fileName?: string; category?: string };
    if (typeof fileName === 'string' && fileName.trim()) {
      meta.fileName = sanitizeFileName(fileName);
      saveBlobsCache();

      let pubDirty = false;
      for (const pub of Object.values(publicationsCache)) {
        if (pub.ownerId === uid && pub.storageKey === storageKey) {
          pub.name = meta.fileName;
          const dotIdx = meta.fileName.lastIndexOf('.');
          pub.extension = dotIdx > 0 && dotIdx < meta.fileName.length - 1 ? meta.fileName.slice(dotIdx + 1).toLowerCase().slice(0, 32) : '';
          if (category && VALID_CATEGORIES.has(category as FileCategoryType)) {
            pub.category = category as FileCategoryType;
          }
          pub.updatedAt = new Date().toISOString();
          pubDirty = true;
        }
      }
      if (pubDirty) savePublicationsCache();
    }
    res.json({ updated: true });
  });

  // Copy physical file blob for independent file/folder copy
  app.post('/api/files/copy-blob', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const { sourceStorageKey, fileName } = req.body as { sourceStorageKey?: string; fileName?: string };
    if (!isValidId(sourceStorageKey)) {
      res.status(400).json({ error: 'Invalid source storageKey.' });
      return;
    }
    const sourceMeta = blobsCache[sourceStorageKey];
    if (!sourceMeta || sourceMeta.ownerId !== uid) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const usedBytes = getUserUsedBytes(uid);
    if (usedBytes + sourceMeta.size > DEFAULT_QUOTA_BYTES) {
      res.status(413).json({ error: 'Storage quota exceeded (10 GB limit).' });
      return;
    }

    try {
      const sourcePath = resolveUserFilePath(uid, sourceStorageKey);
      if (!fs.existsSync(sourcePath)) {
        res.status(404).json({ error: 'Source file not found.' });
        return;
      }
      const newStorageKey = `blob_${crypto.randomBytes(12).toString('hex')}`;
      const destPath = resolveUserFilePath(uid, newStorageKey);
      fs.copyFileSync(sourcePath, destPath);

      blobsCache[newStorageKey] = {
        storageKey: newStorageKey,
        ownerId: uid,
        fileName: sanitizeFileName(fileName || sourceMeta.fileName),
        mimeType: sourceMeta.mimeType,
        size: sourceMeta.size,
        createdAt: new Date().toISOString(),
      };
      saveBlobsCache();
      res.status(201).json({ storageKey: newStorageKey, size: sourceMeta.size });
    } catch {
      res.status(500).json({ error: 'Failed to copy file blob.' });
    }
  });

  // Delete physical file blob
  app.delete('/api/files/:storageKey', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const storageKey = String(req.params.storageKey || '');
    if (!isValidId(storageKey)) {
      res.status(400).json({ error: 'Invalid storageKey.' });
      return;
    }
    const meta = blobsCache[storageKey];
    if (!meta) {
      res.json({ deleted: true });
      return;
    }
    if (meta.ownerId !== uid) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    try {
      const filePath = resolveUserFilePath(uid, storageKey);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      delete blobsCache[storageKey];
      saveBlobsCache();

      // Remove deleted item from any shares owned by this user
      let sharesDirty = false;
      for (const [token, share] of Object.entries(sharesCache)) {
        if (share.ownerId === uid && share.items.some((item) => item.storageKey === storageKey)) {
          share.items = share.items.filter((item) => item.storageKey !== storageKey);
          if (share.items.length === 0 && share.resourceType === 'file') {
            delete sharesCache[token];
          }
          sharesDirty = true;
        }
      }
      if (sharesDirty) saveSharesCache();

      // Remove associated publication, password secret, and analytics
      let pubDirty = false;
      let secretDirty = false;
      let analyticsDirty = false;
      for (const [fid, pub] of Object.entries(publicationsCache)) {
        if (pub.ownerId === uid && pub.storageKey === storageKey) {
          delete publicationsCache[fid];
          pubDirty = true;
          if (pubSecretsCache[fid]) {
            delete pubSecretsCache[fid];
            secretDirty = true;
          }
          if (analyticsCache[fid]) {
            delete analyticsCache[fid];
            analyticsDirty = true;
          }
        }
      }
      if (pubDirty) savePublicationsCache();
      if (secretDirty) savePubSecretsCache();
      if (analyticsDirty) saveAnalyticsCache();

      res.json({ deleted: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete file from storage.' });
    }
  });

  // Issue ticket for multi-file ZIP archive download
  app.post('/api/files/zip-ticket', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const { items, archiveName } = req.body as {
      items?: Array<{ storageKey: string; name: string }>;
      archiveName?: string;
    };
    if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
      res.status(400).json({ error: 'Select between 1 and 200 files for ZIP archive.' });
      return;
    }

    const validated: Array<{ storageKey: string; name: string }> = [];
    for (const item of items) {
      if (!item || !isValidId(item.storageKey)) continue;
      const meta = blobsCache[item.storageKey];
      if (!meta || meta.ownerId !== uid) {
        res.status(403).json({ error: 'Access denied to one or more selected files.' });
        return;
      }
      validated.push({
        storageKey: item.storageKey,
        name: sanitizeFileName(item.name || meta.fileName),
      });
    }

    if (validated.length === 0) {
      res.status(400).json({ error: 'No valid files found for ZIP archive.' });
      return;
    }

    const ticket = signTicket(
      {
        kind: 'zip',
        uid,
        archiveName: sanitizeFileName(archiveName || 'StrataVault-Archive.zip'),
        items: validated,
      },
      300
    );
    res.json({ ticket });
  });

  // Stream multi-file ZIP archive
  app.get('/api/files/zip', (req, res) => {
    const ticketParam = typeof req.query.ticket === 'string' ? req.query.ticket : '';
    const decoded = verifyTicket<{
      kind: string;
      uid: string;
      archiveName: string;
      items: Array<{ storageKey: string; name: string }>;
    }>(ticketParam);

    if (!decoded || decoded.kind !== 'zip' || !isValidId(decoded.uid) || !Array.isArray(decoded.items)) {
      res.status(401).json({ error: 'Invalid or expired ZIP download ticket.' });
      return;
    }

    try {
      const entries = decoded.items.map((item) => ({
        filePath: resolveUserFilePath(decoded.uid, item.storageKey),
        name: item.name,
      }));
      streamZipArchive(res, decoded.archiveName, entries);
    } catch {
      res.status(500).json({ error: 'Failed to stream ZIP archive.' });
    }
  });

  // Create or update share link grant on server (authenticated owner only)
  app.post('/api/shares', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const {
      shareToken,
      resourceType,
      resourceId,
      title,
      permission,
      enabled,
      expiresAt,
      items,
    } = req.body as Partial<ShareRecord>;

    if (!isValidId(shareToken) || shareToken.length < 6 || !isValidId(resourceId)) {
      res.status(400).json({ error: 'Invalid share parameters.' });
      return;
    }
    if (resourceType !== 'file' && resourceType !== 'folder' && resourceType !== 'collection') {
      res.status(400).json({ error: 'Invalid resourceType.' });
      return;
    }
    if (permission !== 'view' && permission !== 'download') {
      res.status(400).json({ error: 'Invalid share permission.' });
      return;
    }
    if (!Array.isArray(items) || items.length > 200) {
      res.status(400).json({ error: 'Invalid shared items list.' });
      return;
    }

    // Verify existing share ownership if overwriting
    const existingShare = sharesCache[shareToken];
    if (existingShare && existingShare.ownerId !== uid) {
      res.status(403).json({ error: 'Cannot modify another user share link.' });
      return;
    }

    // Verify ownership of every shared storageKey
    const verifiedItems: ShareRecord['items'] = [];
    for (const item of items) {
      if (!item || !isValidId(item.storageKey) || !isValidId(item.fileId)) continue;
      const meta = blobsCache[item.storageKey];
      if (!meta || meta.ownerId !== uid) {
        res.status(403).json({ error: 'Cannot share files you do not own.' });
        return;
      }
      verifiedItems.push({
        fileId: item.fileId,
        storageKey: item.storageKey,
        name: sanitizeFileName(item.name || meta.fileName),
        mimeType: typeof item.mimeType === 'string' && item.mimeType ? item.mimeType : meta.mimeType,
        size: meta.size,
        extension: typeof item.extension === 'string' ? item.extension.slice(0, 32) : '',
        category: typeof item.category === 'string' ? item.category.slice(0, 24) : 'other',
      });
    }

    sharesCache[shareToken] = {
      shareToken,
      ownerId: uid,
      resourceType,
      resourceId,
      title: sanitizeFileName(title || 'Shared Files'),
      permission,
      enabled: Boolean(enabled),
      expiresAt: typeof expiresAt === 'string' ? expiresAt.slice(0, 64) : '',
      items: verifiedItems,
      updatedAt: new Date().toISOString(),
    };
    saveSharesCache();
    res.json({ saved: true, shareToken });
  });

  // Revoke/delete share link grant
  app.delete('/api/shares/:shareToken', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const shareToken = String(req.params.shareToken || '');
    if (!isValidId(shareToken)) {
      res.status(400).json({ error: 'Invalid shareToken.' });
      return;
    }
    const share = sharesCache[shareToken];
    if (!share) {
      res.json({ deleted: true });
      return;
    }
    if (share.ownerId !== uid) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    delete sharesCache[shareToken];
    saveSharesCache();
    res.json({ deleted: true });
  });

  // Public share endpoint: fetch shared item metadata
  app.get('/api/public/share/:shareToken', (req, res) => {
    const shareToken = String(req.params.shareToken || '');
    if (!isValidId(shareToken)) {
      res.status(404).json({ error: 'Share link not found.' });
      return;
    }
    const share = sharesCache[shareToken];
    if (!share || !share.enabled) {
      res.status(404).json({ error: 'This share link has been disabled or does not exist.' });
      return;
    }
    if (isShareExpired(share)) {
      res.status(410).json({ error: 'This share link has expired.' });
      return;
    }

    res.json({
      shareToken: share.shareToken,
      resourceType: share.resourceType,
      title: share.title,
      permission: share.permission,
      expiresAt: share.expiresAt,
      items: share.items,
      updatedAt: share.updatedAt,
    });
  });

  // Public share endpoint: stream or download specific shared file
  app.get('/api/public/share/:shareToken/file/:storageKey', (req, res) => {
    const shareToken = String(req.params.shareToken || '');
    const storageKey = String(req.params.storageKey || '');
    if (!isValidId(shareToken) || !isValidId(storageKey)) {
      res.status(404).json({ error: 'Shared file not found.' });
      return;
    }

    const share = sharesCache[shareToken];
    if (!share || !share.enabled) {
      res.status(404).json({ error: 'Share link is unavailable or disabled.' });
      return;
    }
    if (isShareExpired(share)) {
      res.status(410).json({ error: 'Share link has expired.' });
      return;
    }

    const asAttachment = req.query.download === '1';
    if (asAttachment && share.permission !== 'download') {
      res.status(403).json({ error: 'Downloads are disabled for this view-only share link.' });
      return;
    }

    const item = share.items.find((it) => it.storageKey === storageKey);
    if (!item) {
      res.status(404).json({ error: 'File is not part of this share.' });
      return;
    }

    try {
      const filePath = resolveUserFilePath(share.ownerId, item.storageKey);
      serveFileWithRange(req, res, filePath, item.name, item.mimeType, asAttachment);
    } catch {
      res.status(404).json({ error: 'Shared file could not be read.' });
    }
  });

  // Public share endpoint: download all shared files as ZIP
  app.get('/api/public/share/:shareToken/zip', (req, res) => {
    const shareToken = String(req.params.shareToken || '');
    if (!isValidId(shareToken)) {
      res.status(404).json({ error: 'Share link not found.' });
      return;
    }
    const share = sharesCache[shareToken];
    if (!share || !share.enabled) {
      res.status(404).json({ error: 'Share link is unavailable or disabled.' });
      return;
    }
    if (isShareExpired(share)) {
      res.status(410).json({ error: 'Share link has expired.' });
      return;
    }
    if (share.permission !== 'download') {
      res.status(403).json({ error: 'Downloads are disabled for this view-only share link.' });
      return;
    }

    try {
      const entries = share.items.map((item) => ({
        filePath: resolveUserFilePath(share.ownerId, item.storageKey),
        name: item.name,
      }));
      streamZipArchive(res, share.title || 'Shared-Archive.zip', entries);
    } catch {
      res.status(500).json({ error: 'Failed to package shared files.' });
    }
  });

  // =========================================================================
  // GLOBAL DISCOVERY, PUBLICATIONS, PASSWORD PROTECTION, ANALYTICS & PROFILES
  // =========================================================================

  // Sync/update publication settings for an owned file
  app.post('/api/publications/sync', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const body = req.body as {
      fileId?: string;
      storageKey?: string;
      name?: string;
      extension?: string;
      mimeType?: string;
      category?: string;
      size?: number;
      description?: string;
      publicationStatus?: string;
      allowDownload?: boolean;
      passwordAction?: 'keep' | 'set' | 'remove';
      password?: string;
      publisherDisplayName?: string;
      publisherPhotoURL?: string;
    };

    if (!isValidId(body.fileId) || !isValidId(body.storageKey)) {
      res.status(400).json({ error: 'Invalid fileId or storageKey.' });
      return;
    }

    const blobMeta = blobsCache[body.storageKey];
    if (!blobMeta || blobMeta.ownerId !== uid) {
      res.status(403).json({ error: 'Access denied: you do not own this file.' });
      return;
    }

    const existingPub = publicationsCache[body.fileId];
    if (existingPub && existingPub.ownerId !== uid) {
      res.status(403).json({ error: 'Access denied: publication belongs to another user.' });
      return;
    }

    const status = body.publicationStatus;
    if (status !== 'private' && status !== 'unlisted' && status !== 'public') {
      res.status(400).json({ error: 'Invalid publicationStatus.' });
      return;
    }

    const category: FileCategoryType =
      body.category && VALID_CATEGORIES.has(body.category as FileCategoryType)
        ? (body.category as FileCategoryType)
        : existingPub?.category || 'other';

    const description =
      typeof body.description === 'string'
        ? body.description.trim().slice(0, 2000)
        : existingPub?.description || '';

    const allowDownload =
      typeof body.allowDownload === 'boolean' ? body.allowDownload : existingPub?.allowDownload ?? true;

    const passwordAction = body.passwordAction || 'keep';
    if (passwordAction === 'set') {
      const pw = typeof body.password === 'string' ? body.password : '';
      if (pw.length < 4 || pw.length > 128) {
        res.status(400).json({ error: 'Password must be between 4 and 128 characters.' });
        return;
      }
      pubSecretsCache[body.fileId] = hashPassword(pw);
      savePubSecretsCache();
    } else if (passwordAction === 'remove') {
      if (pubSecretsCache[body.fileId]) {
        delete pubSecretsCache[body.fileId];
        savePubSecretsCache();
      }
    }

    const now = new Date().toISOString();
    const safeName = sanitizeFileName(body.name || existingPub?.name || blobMeta.fileName);
    const dotIdx = safeName.lastIndexOf('.');
    const ext =
      typeof body.extension === 'string'
        ? body.extension.toLowerCase().slice(0, 32)
        : dotIdx > 0 && dotIdx < safeName.length - 1
        ? safeName.slice(dotIdx + 1).toLowerCase().slice(0, 32)
        : existingPub?.extension || '';

    const publishedAt =
      status === 'private' ? '' : existingPub?.publishedAt || now;

    const nextRecord: PublicationRecord = {
      fileId: body.fileId,
      ownerId: uid,
      storageKey: body.storageKey,
      name: safeName,
      extension: ext,
      mimeType: typeof body.mimeType === 'string' && body.mimeType ? body.mimeType.slice(0, 160) : blobMeta.mimeType,
      category,
      size: blobMeta.size,
      description,
      publicationStatus: status,
      passwordProtected: Boolean(pubSecretsCache[body.fileId]),
      allowDownload,
      publishedAt,
      createdAt: existingPub?.createdAt || blobMeta.createdAt || now,
      updatedAt: now,
    };

    publicationsCache[body.fileId] = nextRecord;
    savePublicationsCache();
    ensurePublisherProfile(uid, body.publisherDisplayName, body.publisherPhotoURL);

    const analytics = getAnalyticsForFile(body.fileId);
    res.json({
      publication: {
        ...nextRecord,
        viewCount: analytics.views,
        downloadCount: analytics.downloads,
      },
    });
  });

  // Bulk publication status update (authenticated owner only)
  app.post('/api/publications/bulk-status', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const { items, publicationStatus, allowDownload, passwordAction, publisherDisplayName, publisherPhotoURL } = req.body as {
      items?: Array<{
        fileId: string;
        storageKey: string;
        name: string;
        extension?: string;
        mimeType?: string;
        category?: string;
      }>;
      publicationStatus?: string;
      allowDownload?: boolean;
      passwordAction?: 'keep' | 'remove';
      publisherDisplayName?: string;
      publisherPhotoURL?: string;
    };

    if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
      res.status(400).json({ error: 'Select between 1 and 200 files.' });
      return;
    }
    if (publicationStatus !== 'private' && publicationStatus !== 'unlisted' && publicationStatus !== 'public') {
      res.status(400).json({ error: 'Invalid publicationStatus.' });
      return;
    }

    // Verify ownership across the entire batch before mutating
    for (const item of items) {
      if (!item || !isValidId(item.fileId) || !isValidId(item.storageKey)) {
        res.status(400).json({ error: 'Invalid file entry in batch.' });
        return;
      }
      const blob = blobsCache[item.storageKey];
      if (!blob || blob.ownerId !== uid) {
        res.status(403).json({ error: 'Access denied to one or more files.' });
        return;
      }
      const existingPub = publicationsCache[item.fileId];
      if (existingPub && existingPub.ownerId !== uid) {
        res.status(403).json({ error: 'Access denied: publication belongs to another user.' });
        return;
      }
    }

    const now = new Date().toISOString();
    ensurePublisherProfile(uid, publisherDisplayName, publisherPhotoURL);
    let secretsDirty = false;

    for (const item of items) {
      const blob = blobsCache[item.storageKey]!;
      const existingPub = publicationsCache[item.fileId];
      if (passwordAction === 'remove' && pubSecretsCache[item.fileId]) {
        delete pubSecretsCache[item.fileId];
        secretsDirty = true;
      }
      const safeName = sanitizeFileName(item.name || existingPub?.name || blob.fileName);
      const dotIdx = safeName.lastIndexOf('.');
      const ext =
        typeof item.extension === 'string'
          ? item.extension.toLowerCase().slice(0, 32)
          : dotIdx > 0 && dotIdx < safeName.length - 1
          ? safeName.slice(dotIdx + 1).toLowerCase().slice(0, 32)
          : existingPub?.extension || '';
      const category: FileCategoryType =
        item.category && VALID_CATEGORIES.has(item.category as FileCategoryType)
          ? (item.category as FileCategoryType)
          : existingPub?.category || 'other';

      publicationsCache[item.fileId] = {
        fileId: item.fileId,
        ownerId: uid,
        storageKey: item.storageKey,
        name: safeName,
        extension: ext,
        mimeType: typeof item.mimeType === 'string' && item.mimeType ? item.mimeType.slice(0, 160) : blob.mimeType,
        category,
        size: blob.size,
        description: existingPub?.description || '',
        publicationStatus,
        passwordProtected: Boolean(pubSecretsCache[item.fileId]),
        allowDownload: typeof allowDownload === 'boolean' ? allowDownload : existingPub?.allowDownload ?? true,
        publishedAt: publicationStatus === 'private' ? '' : existingPub?.publishedAt || now,
        createdAt: existingPub?.createdAt || blob.createdAt || now,
        updatedAt: now,
      };
    }

    if (secretsDirty) savePubSecretsCache();
    savePublicationsCache();
    res.json({ updatedCount: items.length, publicationStatus });
  });

  // Delete/unpublish publication record (owner only)
  app.delete('/api/publications/:fileId', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const fileId = String(req.params.fileId || '');
    if (!isValidId(fileId)) {
      res.status(400).json({ error: 'Invalid fileId.' });
      return;
    }
    const pub = publicationsCache[fileId];
    if (!pub) {
      res.json({ deleted: true });
      return;
    }
    if (pub.ownerId !== uid) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    delete publicationsCache[fileId];
    savePublicationsCache();
    if (pubSecretsCache[fileId]) {
      delete pubSecretsCache[fileId];
      savePubSecretsCache();
    }
    if (analyticsCache[fileId]) {
      delete analyticsCache[fileId];
      saveAnalyticsCache();
    }
    res.json({ deleted: true });
  });

  // Owner's publications dashboard feed
  app.get('/api/publications/mine', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const list = Object.values(publicationsCache)
      .filter((pub) => pub.ownerId === uid)
      .map((pub) => {
        const analytics = getAnalyticsForFile(pub.fileId);
        return {
          ...pub,
          viewCount: analytics.views,
          downloadCount: analytics.downloads,
        };
      })
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    res.json({ items: list });
  });

  // Owner-only real engagement analytics for a file
  app.get('/api/publications/:fileId/analytics', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const fileId = String(req.params.fileId || '');
    if (!isValidId(fileId)) {
      res.status(400).json({ error: 'Invalid fileId.' });
      return;
    }
    const pub = publicationsCache[fileId];
    if (!pub) {
      res.status(404).json({ error: 'Publication record not found.' });
      return;
    }
    if (pub.ownerId !== uid) {
      res.status(403).json({ error: 'Access denied: analytics are restricted to the file owner.' });
      return;
    }

    const analytics = getAnalyticsForFile(fileId);
    const trends: Array<{ date: string; views: number; downloads: number }> = [];
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const bucket = analytics.daily[d] || { views: 0, downloads: 0 };
      trends.push({ date: d, views: bucket.views, downloads: bucket.downloads });
    }

    res.json({
      fileId: pub.fileId,
      fileName: pub.name,
      publicationStatus: pub.publicationStatus,
      totalViews: analytics.views,
      totalDownloads: analytics.downloads,
      conversionRate:
        analytics.views > 0 ? Math.min(100, Math.round((analytics.downloads / analytics.views) * 100)) : 0,
      recentActivity: analytics.recentActivity.slice(0, 20),
      dailyTrends: trends,
    });
  });

  // Update authenticated user's public publisher profile
  app.put('/api/profiles/public', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    const body = req.body as {
      username?: string;
      displayName?: string;
      photoURL?: string;
      bio?: string;
      discoverable?: boolean;
    };

    const current = ensurePublisherProfile(uid, body.displayName, body.photoURL);
    const nextUsername =
      typeof body.username === 'string' && body.username.trim()
        ? normalizeUsername(body.username)
        : current.username;

    if (nextUsername.length < 2 || nextUsername.length > 32) {
      res.status(400).json({ error: 'Username must be 2–32 characters (letters, numbers, _, -).' });
      return;
    }

    const conflict = Object.values(pubProfilesCache).some(
      (p) => p.uid !== uid && p.username.toLowerCase() === nextUsername.toLowerCase()
    );
    if (conflict) {
      res.status(409).json({ error: 'That public username is already taken.' });
      return;
    }

    const updated: PublicProfileRecord = {
      uid,
      username: nextUsername,
      displayName:
        typeof body.displayName === 'string' && body.displayName.trim()
          ? body.displayName.trim().slice(0, 100)
          : current.displayName,
      photoURL:
        typeof body.photoURL === 'string' ? body.photoURL.slice(0, 1024) : current.photoURL,
      bio: typeof body.bio === 'string' ? body.bio.trim().slice(0, 300) : current.bio,
      discoverable: typeof body.discoverable === 'boolean' ? body.discoverable : current.discoverable,
      updatedAt: new Date().toISOString(),
    };
    pubProfilesCache[uid] = updated;
    savePubProfilesCache();
    res.json({ profile: updated });
  });

  // Public publisher profile (only public metadata + PUBLIC files; never email or private/unlisted files)
  app.get('/api/public/profiles/:identifier', async (req, res) => {
    const identifier = String(req.params.identifier || '').trim();
    if (!identifier || identifier.length > 128) {
      res.status(404).json({ error: 'Publisher profile not found.' });
      return;
    }

    const viewerUid = await getOptionalUid(req);
    const profile =
      pubProfilesCache[identifier] ||
      Object.values(pubProfilesCache).find(
        (p) => p.username.toLowerCase() === identifier.toLowerCase()
      );

    if (!profile) {
      res.status(404).json({ error: 'Publisher profile not found.' });
      return;
    }

    const isOwner = viewerUid === profile.uid;
    if (!profile.discoverable && !isOwner) {
      res.status(404).json({ error: 'This publisher profile is set to private.' });
      return;
    }

    // STRICT: Only return files with publicationStatus === 'public'
    const publicFiles = Object.values(publicationsCache)
      .filter((pub) => pub.ownerId === profile.uid && pub.publicationStatus === 'public')
      .sort((a, b) => Date.parse(b.publishedAt || b.updatedAt) - Date.parse(a.publishedAt || a.updatedAt))
      .map((pub) => toPublicFileProjection(pub, false));

    const totalDownloads = publicFiles.reduce((acc, f) => acc + f.downloadCount, 0);
    const totalViews = publicFiles.reduce((acc, f) => acc + f.viewCount, 0);

    res.json({
      profile: {
        uid: profile.uid,
        username: profile.username,
        displayName: profile.displayName,
        photoURL: profile.photoURL,
        bio: profile.bio,
        discoverable: profile.discoverable,
      },
      stats: {
        publicFileCount: publicFiles.length,
        totalDownloads,
        totalViews,
      },
      files: publicFiles,
    });
  });

  // Global Public File Discovery feed & search (STRICTLY publicationStatus === 'public' only)
  app.get('/api/global/files', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const categoryParam = typeof req.query.category === 'string' ? req.query.category.toLowerCase() : 'all';
    const sortParam = typeof req.query.sort === 'string' ? req.query.sort : 'recent_published';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(60, Math.max(1, parseInt(String(req.query.limit || '24'), 10) || 24));
    const includeDiscovery = req.query.includeDiscovery === '1';

    // Core security boundary: strictly ONLY public files
    const allPublic = Object.values(publicationsCache).filter(
      (pub) => pub.publicationStatus === 'public' && Boolean(blobsCache[pub.storageKey])
    );

    const allProjected = allPublic.map((pub) => {
      const analytics = getAnalyticsForFile(pub.fileId);
      return {
        pub,
        analytics,
        velocity: computeRecentVelocityScore(analytics),
        popularityScore: analytics.downloads * 3 + analytics.views,
        card: toPublicFileProjection(pub, false),
      };
    });

    const filtered = allProjected.filter(({ card }) => {
      if (categoryParam !== 'all' && card.category !== categoryParam) {
        return false;
      }
      if (q) {
        const haystack = [
          card.name,
          card.description,
          card.category,
          card.extension,
          card.publisher.username,
          card.publisher.displayName,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (sortParam === 'recent_updated') {
        return Date.parse(b.card.updatedAt) - Date.parse(a.card.updatedAt);
      }
      if (sortParam === 'most_downloaded') {
        return b.card.downloadCount - a.card.downloadCount || Date.parse(b.card.publishedAt) - Date.parse(a.card.publishedAt);
      }
      if (sortParam === 'most_popular') {
        return b.popularityScore - a.popularityScore || Date.parse(b.card.publishedAt) - Date.parse(a.card.publishedAt);
      }
      if (sortParam === 'name_asc') {
        return a.card.name.localeCompare(b.card.name);
      }
      if (sortParam === 'name_desc') {
        return b.card.name.localeCompare(a.card.name);
      }
      // recent_published
      return Date.parse(b.card.publishedAt || b.card.createdAt) - Date.parse(a.card.publishedAt || a.card.createdAt);
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    const pagedItems = filtered.slice(offset, offset + limit).map((item) => item.card);

    let discovery: Record<string, unknown> | undefined;
    if (includeDiscovery) {
      const trending = [...allProjected]
        .sort(
          (a, b) =>
            b.velocity - a.velocity ||
            b.popularityScore - a.popularityScore ||
            Date.parse(b.card.publishedAt) - Date.parse(a.card.publishedAt)
        )
        .slice(0, 6)
        .map((x) => x.card);

      const recentlyPublished = [...allProjected]
        .sort((a, b) => Date.parse(b.card.publishedAt || b.card.createdAt) - Date.parse(a.card.publishedAt || a.card.createdAt))
        .slice(0, 6)
        .map((x) => x.card);

      const popular = [...allProjected]
        .sort((a, b) => b.popularityScore - a.popularityScore || Date.parse(b.card.publishedAt) - Date.parse(a.card.publishedAt))
        .slice(0, 6)
        .map((x) => x.card);

      const recentlyUpdated = [...allProjected]
        .sort((a, b) => Date.parse(b.card.updatedAt) - Date.parse(a.card.updatedAt))
        .slice(0, 6)
        .map((x) => x.card);

      const categoryMap: Record<string, { category: FileCategoryType; count: number; totalDownloads: number; totalViews: number }> = {};
      for (const cat of VALID_CATEGORIES) {
        categoryMap[cat] = { category: cat, count: 0, totalDownloads: 0, totalViews: 0 };
      }
      for (const { card } of allProjected) {
        const bucket = categoryMap[card.category] || categoryMap.other;
        bucket.count += 1;
        bucket.totalDownloads += card.downloadCount;
        bucket.totalViews += card.viewCount;
      }
      const featuredCategories = Object.values(categoryMap).sort(
        (a, b) => b.count - a.count || b.totalDownloads - a.totalDownloads
      );

      discovery = {
        trending,
        recentlyPublished,
        popular,
        recentlyUpdated,
        featuredCategories,
        totalPublicFiles: allProjected.length,
      };
    }

    res.json({
      items: pagedItems,
      total,
      page,
      limit,
      totalPages,
      hasMore: offset + pagedItems.length < total,
      discovery,
    });
  });

  // Search suggestions strictly over PUBLIC files
  app.get('/api/global/suggestions', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    if (!q) {
      res.json({ suggestions: [] });
      return;
    }
    const suggestions = new Set<string>();
    for (const pub of Object.values(publicationsCache)) {
      if (pub.publicationStatus !== 'public') continue;
      if (pub.name.toLowerCase().includes(q)) suggestions.add(pub.name);
      if (pub.extension && pub.extension.toLowerCase().includes(q)) suggestions.add(`.${pub.extension}`);
      const profile = pubProfilesCache[pub.ownerId];
      if (profile && profile.username.toLowerCase().includes(q)) suggestions.add(profile.username);
      if (suggestions.size >= 8) break;
    }
    res.json({ suggestions: Array.from(suggestions).slice(0, 8) });
  });

  // Public or unlisted direct file details endpoint (NEVER returns private files or password hashes)
  app.get('/api/public/files/:fileId', (req, res) => {
    const fileId = String(req.params.fileId || '');
    if (!isValidId(fileId)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const pub = publicationsCache[fileId];
    if (!pub || pub.publicationStatus === 'private') {
      res.status(404).json({ error: 'This file is private or no longer published.' });
      return;
    }
    const blob = blobsCache[pub.storageKey];
    if (!blob) {
      res.status(404).json({ error: 'File content is unavailable.' });
      return;
    }

    const unlockTokenParam =
      typeof req.query.unlockToken === 'string'
        ? req.query.unlockToken
        : typeof req.headers['x-unlock-token'] === 'string'
        ? req.headers['x-unlock-token']
        : '';

    let unlocked = !pub.passwordProtected;
    if (pub.passwordProtected && unlockTokenParam) {
      const decoded = verifyTicket<{ kind: string; fileId: string }>(unlockTokenParam);
      if (decoded && decoded.kind === 'pub_unlock' && decoded.fileId === fileId) {
        unlocked = true;
      }
    }

    const projection = toPublicFileProjection(pub, unlocked);
    const tokenQuery = pub.passwordProtected && unlocked ? `?unlockToken=${encodeURIComponent(unlockTokenParam)}` : '';
    const streamUrl = unlocked ? `/api/public/files/${encodeURIComponent(fileId)}/stream${tokenQuery}` : null;
    const downloadUrl =
      unlocked && pub.allowDownload
        ? `/api/public/files/${encodeURIComponent(fileId)}/stream?download=1${
            pub.passwordProtected ? `&unlockToken=${encodeURIComponent(unlockTokenParam)}` : ''
          }`
        : null;

    res.json({
      file: projection,
      requiresPassword: pub.passwordProtected && !unlocked,
      unlocked,
      streamUrl,
      downloadUrl,
    });
  });

  // Server-side password unlock with brute-force rate limiting
  app.post('/api/public/files/:fileId/unlock', (req, res) => {
    const fileId = String(req.params.fileId || '');
    if (!isValidId(fileId)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const pub = publicationsCache[fileId];
    if (!pub || pub.publicationStatus === 'private') {
      res.status(404).json({ error: 'This file is private or unavailable.' });
      return;
    }

    const password = typeof (req.body as { password?: string })?.password === 'string'
      ? (req.body as { password: string }).password
      : '';

    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const rateKey = `${ip}:${fileId}`;
    const now = Date.now();
    const record = passwordAttemptMap.get(rateKey) || { failures: 0, windowStart: now, lockedUntil: 0 };

    if (record.lockedUntil > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((record.lockedUntil - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: `Too many incorrect password attempts. Try again in ${Math.ceil(retryAfterSeconds / 60)} minute(s).`,
        retryAfterSeconds,
      });
      return;
    }

    if (now - record.windowStart > 10 * 60 * 1000) {
      record.failures = 0;
      record.windowStart = now;
    }

    const secret = pubSecretsCache[fileId];
    if (!pub.passwordProtected || !secret) {
      const unlockToken = signTicket({ kind: 'pub_unlock', fileId }, 900);
      res.json({ unlocked: true, unlockToken });
      return;
    }

    if (!password || !verifyPasswordHash(password, secret)) {
      record.failures += 1;
      if (record.failures >= 5) {
        record.lockedUntil = now + 10 * 60 * 1000;
        passwordAttemptMap.set(rateKey, record);
        res.status(429).json({
          error: 'Too many incorrect password attempts. Access temporarily rate-limited for 10 minutes.',
          retryAfterSeconds: 600,
        });
        return;
      }
      passwordAttemptMap.set(rateKey, record);
      res.status(401).json({
        error: `Incorrect password. ${5 - record.failures} attempt(s) remaining.`,
        remainingAttempts: 5 - record.failures,
      });
      return;
    }

    passwordAttemptMap.delete(rateKey);
    const unlockToken = signTicket({ kind: 'pub_unlock', fileId }, 900);
    const streamUrl = `/api/public/files/${encodeURIComponent(fileId)}/stream?unlockToken=${encodeURIComponent(unlockToken)}`;
    const downloadUrl = pub.allowDownload
      ? `/api/public/files/${encodeURIComponent(fileId)}/stream?download=1&unlockToken=${encodeURIComponent(unlockToken)}`
      : null;

    res.json({
      unlocked: true,
      unlockToken,
      streamUrl,
      downloadUrl,
    });
  });

  // Record deduplicated real view for public/unlisted file (blocked if locked)
  app.post('/api/public/files/:fileId/view', async (req, res) => {
    const fileId = String(req.params.fileId || '');
    if (!isValidId(fileId)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const pub = publicationsCache[fileId];
    if (!pub || pub.publicationStatus === 'private') {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    if (pub.passwordProtected) {
      const unlockToken =
        typeof (req.body as { unlockToken?: string })?.unlockToken === 'string'
          ? (req.body as { unlockToken: string }).unlockToken
          : typeof req.headers['x-unlock-token'] === 'string'
          ? req.headers['x-unlock-token']
          : '';
      const decoded = unlockToken ? verifyTicket<{ kind: string; fileId: string }>(unlockToken) : null;
      if (!decoded || decoded.kind !== 'pub_unlock' || decoded.fileId !== fileId) {
        res.status(401).json({ error: 'Password verification required before viewing.' });
        return;
      }
    }

    const uid = await getOptionalUid(req);
    const visitorKey = uid || getVisitorKey(req);
    recordEngagementEvent(fileId, 'view', uid ? 'member' : 'visitor', visitorKey);
    const analytics = getAnalyticsForFile(fileId);
    res.json({ viewCount: analytics.views, downloadCount: analytics.downloads });
  });

  // Stream or download public/unlisted file (strictly checks password ticket and allowDownload)
  app.get('/api/public/files/:fileId/stream', async (req, res) => {
    const fileId = String(req.params.fileId || '');
    if (!isValidId(fileId)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const pub = publicationsCache[fileId];
    if (!pub || pub.publicationStatus === 'private') {
      res.status(404).json({ error: 'This file is private or unavailable.' });
      return;
    }

    if (pub.passwordProtected) {
      const unlockToken =
        typeof req.query.unlockToken === 'string'
          ? req.query.unlockToken
          : typeof req.headers['x-unlock-token'] === 'string'
          ? req.headers['x-unlock-token']
          : '';
      const decoded = unlockToken ? verifyTicket<{ kind: string; fileId: string }>(unlockToken) : null;
      if (!decoded || decoded.kind !== 'pub_unlock' || decoded.fileId !== fileId) {
        res.status(401).json({ error: 'Password unlock token missing, invalid, or expired.' });
        return;
      }
    }

    const asAttachment = req.query.download === '1';
    if (asAttachment && !pub.allowDownload) {
      res.status(403).json({ error: 'Downloads are disabled by the publisher.' });
      return;
    }

    if (asAttachment) {
      const uid = await getOptionalUid(req);
      const visitorKey = uid || getVisitorKey(req);
      recordEngagementEvent(fileId, 'download', uid ? 'member' : 'visitor', visitorKey);
    }

    try {
      const filePath = resolveUserFilePath(pub.ownerId, pub.storageKey);
      serveFileWithRange(req, res, filePath, pub.name, pub.mimeType, asAttachment, {
        noStore: pub.passwordProtected,
      });
    } catch {
      res.status(404).json({ error: 'File could not be read from storage.' });
    }
  });

  // Submit abuse/moderation report for a public/unlisted file
  app.post('/api/public/files/:fileId/report', async (req, res) => {
    const fileId = String(req.params.fileId || '');
    if (!isValidId(fileId)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const pub = publicationsCache[fileId];
    if (!pub || pub.publicationStatus === 'private') {
      res.status(404).json({ error: 'Cannot report a non-existent or private file.' });
      return;
    }

    const { reason, details } = req.body as { reason?: string; details?: string };
    const allowedReasons = new Set(['copyright', 'malware', 'spam', 'inappropriate', 'other']);
    const cleanReason = typeof reason === 'string' && allowedReasons.has(reason) ? reason : 'other';
    const cleanDetails = typeof details === 'string' ? details.trim().slice(0, 1000) : '';

    if (!cleanDetails && cleanReason === 'other') {
      res.status(400).json({ error: 'Please provide details for your report.' });
      return;
    }

    const reporterUid = await getOptionalUid(req);
    const report: FileReportRecord = {
      reportId: `rpt_${crypto.randomBytes(8).toString('hex')}`,
      fileId: pub.fileId,
      ownerId: pub.ownerId,
      fileName: pub.name,
      reporterUid,
      reason: cleanReason,
      details: cleanDetails,
      createdAt: new Date().toISOString(),
    };
    reportsCache.unshift(report);
    if (reportsCache.length > 5000) reportsCache = reportsCache.slice(0, 5000);
    saveReportsCache();

    res.status(201).json({ reported: true, reportId: report.reportId });
  });

  // Account deletion: purge all user physical files, shares, publications, secrets, analytics & public profile
  app.delete('/api/account/vault', requireAuth, (req: AuthenticatedRequest, res) => {
    const uid = req.uid!;
    try {
      const userDir = getUserVaultDir(uid);
      if (fs.existsSync(userDir)) {
        fs.rmSync(userDir, { recursive: true, force: true });
      }
      for (const [key, meta] of Object.entries(blobsCache)) {
        if (meta.ownerId === uid) delete blobsCache[key];
      }
      saveBlobsCache();

      for (const [token, share] of Object.entries(sharesCache)) {
        if (share.ownerId === uid) delete sharesCache[token];
      }
      saveSharesCache();

      for (const [fid, pub] of Object.entries(publicationsCache)) {
        if (pub.ownerId === uid) {
          delete publicationsCache[fid];
          delete pubSecretsCache[fid];
          delete analyticsCache[fid];
        }
      }
      savePublicationsCache();
      savePubSecretsCache();
      saveAnalyticsCache();

      if (pubProfilesCache[uid]) {
        delete pubProfilesCache[uid];
        savePubProfilesCache();
      }

      res.json({ purged: true });
    } catch {
      res.status(500).json({ error: 'Failed to purge user vault.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StrataVault server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
