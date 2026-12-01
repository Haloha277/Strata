import { authenticateSession, requireAuthenticatedMutation, requireAuthenticatedRead } from './auth';
import {
  generateId,
  hashPasswordPBKDF2,
  resolveSigningSecret,
  sha256Hex,
  signTicket,
  verifyPasswordPBKDF2,
  verifyTicket,
} from './crypto';
import { checkRateLimit, clearRateLimit } from './limits';
import type { DbUserRow, FileCategoryType, PublicationStatus, WorkerEnv } from './types';
import {
  buildR2Key,
  classifyCategory,
  errorResponse,
  getClientIp,
  getExtension,
  isImagePreviewable,
  isValidId,
  jsonResponse,
  normalizeUsername,
  sanitizeDisplayName,
  sanitizeFileName,
  VALID_CATEGORIES,
} from './utils';
import { type DbFileRow, streamR2ObjectWithRange } from './vault';

interface JoinedPublicFileRow extends DbFileRow {
  pub_username: string;
  pub_display_name: string;
  pub_photo_url: string;
  pub_bio: string;
  pub_discoverable: number;
  view_count: number | null;
  download_count: number | null;
}

interface AnalyticsEventEntry {
  id: string;
  type: 'view' | 'download';
  timestamp: string;
  viewerType: 'visitor' | 'member';
}

function toPublicFileCard(row: JoinedPublicFileRow, unlocked = false) {
  const canExposeStream = !row.password_protected || unlocked;
  return {
    fileId: row.id,
    ownerId: row.owner_id,
    name: row.name,
    extension: row.extension,
    mimeType: row.mime_type,
    category: (VALID_CATEGORIES.has(row.category as FileCategoryType) ? row.category : 'other') as FileCategoryType,
    size: Number(row.size || 0),
    description: row.description || '',
    publicationStatus: row.publication_status as PublicationStatus,
    passwordProtected: Boolean(row.password_protected),
    allowDownload: Boolean(row.allow_download),
    publishedAt: row.published_at || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    viewCount: Number(row.view_count || 0),
    downloadCount: Number(row.download_count || 0),
    publisher: {
      uid: row.owner_id,
      username: row.pub_username,
      displayName: row.pub_display_name,
      photoURL: row.pub_photo_url || '',
      discoverable: Boolean(row.pub_discoverable),
    },
    thumbnailUrl:
      canExposeStream && isImagePreviewable(row.mime_type, row.extension)
        ? `/api/public/files/${encodeURIComponent(row.id)}/stream`
        : null,
  };
}

async function getVisitorKey(request: Request): Promise<string> {
  const ip = getClientIp(request);
  const ua = (request.headers.get('user-agent') || '').slice(0, 120);
  const hash = await sha256Hex(`${ip}|${ua}`);
  return hash.slice(0, 24);
}

async function recordEngagementEvent(
  env: WorkerEnv,
  fileId: string,
  type: 'view' | 'download',
  viewerType: 'visitor' | 'member',
  visitorKey: string
): Promise<boolean> {
  // Deduplicate rapid repeats for 10 minutes using D1 rate_limits table (limit = 1 per 10m window)
  const dedupeKey = `eng:${visitorKey}:${fileId}:${type}`;
  const existing = await env.DB
    .prepare('SELECT window_start FROM rate_limits WHERE rate_key = ?')
    .bind(dedupeKey)
    .first<{ window_start: number }>();
  const now = Date.now();
  if (existing && now - existing.window_start < 10 * 60 * 1000) {
    return false;
  }
  await env.DB
    .prepare(
      `INSERT INTO rate_limits (rate_key, count, window_start, locked_until)
       VALUES (?, 1, ?, 0)
       ON CONFLICT(rate_key) DO UPDATE SET window_start = excluded.window_start`
    )
    .bind(dedupeKey, now)
    .run();

  const current = await env.DB
    .prepare('SELECT views, downloads, recent_activity_json FROM publication_analytics WHERE file_id = ?')
    .bind(fileId)
    .first<{ views: number; downloads: number; recent_activity_json: string }>();

  let recent: AnalyticsEventEntry[] = [];
  if (current?.recent_activity_json) {
    try {
      recent = JSON.parse(current.recent_activity_json);
      if (!Array.isArray(recent)) recent = [];
    } catch {
      recent = [];
    }
  }
  recent.unshift({
    id: generateId('evt'),
    type,
    timestamp: new Date(now).toISOString(),
    viewerType,
  });
  if (recent.length > 50) recent = recent.slice(0, 50);

  const viewsDelta = type === 'view' ? 1 : 0;
  const downloadsDelta = type === 'download' ? 1 : 0;
  const nextViews = Number(current?.views || 0) + viewsDelta;
  const nextDownloads = Number(current?.downloads || 0) + downloadsDelta;

  await env.DB
    .prepare(
      `INSERT INTO publication_analytics (file_id, views, downloads, recent_activity_json)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(file_id) DO UPDATE SET
         views = excluded.views,
         downloads = excluded.downloads,
         recent_activity_json = excluded.recent_activity_json`
    )
    .bind(fileId, nextViews, nextDownloads, JSON.stringify(recent))
    .run();

  const dateKey = new Date(now).toISOString().slice(0, 10);
  await env.DB
    .prepare(
      `INSERT INTO publication_daily_stats (file_id, date_key, views, downloads)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(file_id, date_key) DO UPDATE SET
         views = publication_daily_stats.views + excluded.views,
         downloads = publication_daily_stats.downloads + excluded.downloads`
    )
    .bind(fileId, dateKey, viewsDelta, downloadsDelta)
    .run();

  return true;
}

// =========================================================================
// OWNER PUBLICATION ENDPOINTS
// =========================================================================

export async function handleSyncPublication(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  let body: {
    fileId?: string;
    storageKey?: string;
    name?: string;
    extension?: string;
    mimeType?: string;
    category?: string;
    description?: string;
    publicationStatus?: string;
    allowDownload?: boolean;
    passwordAction?: 'keep' | 'set' | 'remove';
    password?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  if (!isValidId(body.fileId) || !isValidId(body.storageKey)) {
    return errorResponse('Invalid fileId or storageKey.', 400);
  }

  const file = await env.DB
    .prepare('SELECT * FROM files WHERE id = ? AND storage_key = ?')
    .bind(body.fileId, body.storageKey)
    .first<DbFileRow>();

  if (!file || file.owner_id !== user.id) {
    return errorResponse('Access denied: you do not own this file.', 403);
  }

  const status = body.publicationStatus;
  if (status !== 'private' && status !== 'unlisted' && status !== 'public') {
    return errorResponse('Invalid publicationStatus.', 400);
  }

  const category =
    body.category && VALID_CATEGORIES.has(body.category as FileCategoryType)
      ? body.category
      : file.category;
  const description =
    typeof body.description === 'string' ? body.description.trim().slice(0, 2000) : file.description;
  const allowDownload =
    typeof body.allowDownload === 'boolean' ? (body.allowDownload ? 1 : 0) : file.allow_download;

  let passwordProtected = Boolean(file.password_protected);
  const nowIso = new Date().toISOString();

  if (body.passwordAction === 'set') {
    const pw = typeof body.password === 'string' ? body.password : '';
    if (pw.length < 4 || pw.length > 128) {
      return errorResponse('Password must be between 4 and 128 characters.', 400);
    }
    const pwHash = await hashPasswordPBKDF2(pw);
    await env.DB
      .prepare(
        `INSERT INTO publication_secrets (file_id, password_hash, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(file_id) DO UPDATE SET password_hash = excluded.password_hash, updated_at = excluded.updated_at`
      )
      .bind(file.id, pwHash, nowIso)
      .run();
    passwordProtected = true;
  } else if (body.passwordAction === 'remove') {
    await env.DB.prepare('DELETE FROM publication_secrets WHERE file_id = ?').bind(file.id).run();
    passwordProtected = false;
  }

  const safeName = sanitizeFileName(body.name || file.name, 255);
  const ext = getExtension(safeName) || file.extension;
  const publishedAt = status === 'private' ? '' : file.published_at || nowIso;

  await env.DB
    .prepare(
      `UPDATE files SET
        name = ?, extension = ?, category = ?, description = ?,
        publication_status = ?, password_protected = ?, allow_download = ?,
        published_at = ?, updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .bind(
      safeName,
      ext,
      category,
      description,
      status,
      passwordProtected ? 1 : 0,
      allowDownload,
      publishedAt,
      nowIso,
      file.id,
      user.id
    )
    .run();

  const analytics = await env.DB
    .prepare('SELECT views, downloads FROM publication_analytics WHERE file_id = ?')
    .bind(file.id)
    .first<{ views: number; downloads: number }>();

  return jsonResponse({
    publication: {
      fileId: file.id,
      ownerId: user.id,
      storageKey: file.storage_key,
      name: safeName,
      extension: ext,
      mimeType: file.mime_type,
      category: category as FileCategoryType,
      size: Number(file.size),
      description,
      publicationStatus: status,
      passwordProtected,
      allowDownload: Boolean(allowDownload),
      publishedAt,
      createdAt: file.created_at,
      updatedAt: nowIso,
      viewCount: Number(analytics?.views || 0),
      downloadCount: Number(analytics?.downloads || 0),
    },
  });
}

export async function handleBulkPublicationStatus(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  let body: {
    items?: Array<{ fileId: string; storageKey: string }>;
    publicationStatus?: string;
    allowDownload?: boolean;
    passwordAction?: 'keep' | 'remove';
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 200) {
    return errorResponse('Select between 1 and 200 files.', 400);
  }
  const status = body.publicationStatus;
  if (status !== 'private' && status !== 'unlisted' && status !== 'public') {
    return errorResponse('Invalid publicationStatus.', 400);
  }

  for (const item of body.items) {
    if (!item || !isValidId(item.fileId)) return errorResponse('Invalid file entry.', 400);
    const owned = await env.DB
      .prepare('SELECT owner_id FROM files WHERE id = ?')
      .bind(item.fileId)
      .first<{ owner_id: string }>();
    if (!owned || owned.owner_id !== user.id) {
      return errorResponse('Access denied to one or more files.', 403);
    }
  }

  const nowIso = new Date().toISOString();
  for (const item of body.items) {
    if (body.passwordAction === 'remove') {
      await env.DB.prepare('DELETE FROM publication_secrets WHERE file_id = ?').bind(item.fileId).run();
    }
    const existing = await env.DB
      .prepare('SELECT published_at, password_protected, allow_download FROM files WHERE id = ?')
      .bind(item.fileId)
      .first<{ published_at: string; password_protected: number; allow_download: number }>();

    const nextPublishedAt = status === 'private' ? '' : existing?.published_at || nowIso;
    const nextAllowDownload =
      typeof body.allowDownload === 'boolean' ? (body.allowDownload ? 1 : 0) : existing?.allow_download ?? 1;
    const nextPwProtected = body.passwordAction === 'remove' ? 0 : existing?.password_protected ?? 0;

    await env.DB
      .prepare(
        `UPDATE files SET
          publication_status = ?, allow_download = ?, password_protected = ?,
          published_at = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .bind(status, nextAllowDownload, nextPwProtected, nextPublishedAt, nowIso, item.fileId, user.id)
      .run();
  }

  return jsonResponse({ updatedCount: body.items.length, publicationStatus: status });
}

export async function handleMyPublications(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedRead(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  const res = await env.DB
    .prepare(
      `SELECT f.*, COALESCE(a.views, 0) AS view_count, COALESCE(a.downloads, 0) AS download_count
       FROM files f
       LEFT JOIN publication_analytics a ON a.file_id = f.id
       WHERE f.owner_id = ? AND f.publication_status != 'private'
       ORDER BY f.updated_at DESC`
    )
    .bind(user.id)
    .all<DbFileRow & { view_count: number; download_count: number }>();

  const items = (res.results || []).map((row) => ({
    fileId: row.id,
    ownerId: row.owner_id,
    storageKey: row.storage_key,
    name: row.name,
    extension: row.extension,
    mimeType: row.mime_type,
    category: (VALID_CATEGORIES.has(row.category as FileCategoryType) ? row.category : 'other') as FileCategoryType,
    size: Number(row.size),
    description: row.description || '',
    publicationStatus: row.publication_status as PublicationStatus,
    passwordProtected: Boolean(row.password_protected),
    allowDownload: Boolean(row.allow_download),
    publishedAt: row.published_at || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    viewCount: Number(row.view_count || 0),
    downloadCount: Number(row.download_count || 0),
  }));

  return jsonResponse({ items });
}

export async function handleFileAnalytics(request: Request, env: WorkerEnv, fileId: string): Promise<Response> {
  const check = await requireAuthenticatedRead(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  if (!isValidId(fileId)) return errorResponse('Invalid fileId.', 400);

  const file = await env.DB
    .prepare('SELECT id, owner_id, name, publication_status FROM files WHERE id = ?')
    .bind(fileId)
    .first<{ id: string; owner_id: string; name: string; publication_status: string }>();

  if (!file) return errorResponse('File not found.', 404);
  if (file.owner_id !== user.id) {
    return errorResponse('Access denied: analytics are restricted to the file owner.', 403);
  }

  const analytics = await env.DB
    .prepare('SELECT views, downloads, recent_activity_json FROM publication_analytics WHERE file_id = ?')
    .bind(fileId)
    .first<{ views: number; downloads: number; recent_activity_json: string }>();

  const dailyRows = await env.DB
    .prepare('SELECT date_key, views, downloads FROM publication_daily_stats WHERE file_id = ?')
    .bind(fileId)
    .all<{ date_key: string; views: number; downloads: number }>();

  const dailyMap = new Map(
    (dailyRows.results || []).map((r) => [r.date_key, { views: Number(r.views), downloads: Number(r.downloads) }])
  );
  const dailyTrends: Array<{ date: string; views: number; downloads: number }> = [];
  for (let i = 13; i >= 0; i -= 1) {
    const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const bucket = dailyMap.get(d) || { views: 0, downloads: 0 };
    dailyTrends.push({ date: d, views: bucket.views, downloads: bucket.downloads });
  }

  let recentActivity: AnalyticsEventEntry[] = [];
  if (analytics?.recent_activity_json) {
    try {
      const parsed = JSON.parse(analytics.recent_activity_json);
      if (Array.isArray(parsed)) recentActivity = parsed.slice(0, 20);
    } catch {
      recentActivity = [];
    }
  }

  const totalViews = Number(analytics?.views || 0);
  const totalDownloads = Number(analytics?.downloads || 0);

  return jsonResponse({
    fileId: file.id,
    fileName: file.name,
    publicationStatus: file.publication_status as PublicationStatus,
    totalViews,
    totalDownloads,
    conversionRate: totalViews > 0 ? Math.min(100, Math.round((totalDownloads / totalViews) * 100)) : 0,
    recentActivity,
    dailyTrends,
  });
}

// =========================================================================
// PUBLIC PUBLISHER PROFILES
// =========================================================================

export async function handleUpdatePublicProfile(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  let body: {
    username?: string;
    displayName?: string;
    photoURL?: string;
    bio?: string;
    discoverable?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const nextUsername =
    typeof body.username === 'string' && body.username.trim()
      ? normalizeUsername(body.username)
      : user.username;
  if (nextUsername.length < 2 || nextUsername.length > 32) {
    return errorResponse('Username must be 2–32 characters (letters, numbers, _, -).', 400);
  }

  const conflict = await env.DB
    .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?')
    .bind(nextUsername, user.id)
    .first<{ id: string }>();
  if (conflict) {
    return errorResponse('That public username is already taken.', 409);
  }

  const displayName =
    typeof body.displayName === 'string' && body.displayName.trim()
      ? sanitizeDisplayName(body.displayName)
      : user.display_name;
  const photoURL = typeof body.photoURL === 'string' ? body.photoURL.slice(0, 1024) : user.photo_url;
  const bio = typeof body.bio === 'string' ? body.bio.trim().slice(0, 400) : user.bio;
  const discoverable =
    typeof body.discoverable === 'boolean' ? (body.discoverable ? 1 : 0) : user.public_profile_enabled;
  const nowIso = new Date().toISOString();

  await env.DB
    .prepare(
      `UPDATE users SET username = ?, display_name = ?, photo_url = ?, bio = ?, public_profile_enabled = ?, updated_at = ?
       WHERE id = ?`
    )
    .bind(nextUsername, displayName, photoURL, bio, discoverable, nowIso, user.id)
    .run();

  return jsonResponse({
    profile: {
      uid: user.id,
      username: nextUsername,
      displayName,
      photoURL,
      bio,
      discoverable: Boolean(discoverable),
    },
  });
}

export async function handleGetPublicProfile(
  request: Request,
  env: WorkerEnv,
  identifier: string
): Promise<Response> {
  const cleanId = decodeURIComponent(identifier).trim();
  if (!cleanId || cleanId.length > 128) return errorResponse('Publisher profile not found.', 404);

  const viewerAuth = await authenticateSession(request, env);
  const profile = await env.DB
    .prepare('SELECT * FROM users WHERE id = ? OR LOWER(username) = LOWER(?)')
    .bind(cleanId, cleanId)
    .first<DbUserRow>();

  if (!profile) return errorResponse('Publisher profile not found.', 404);

  const isOwner = viewerAuth?.user.id === profile.id;
  if (!profile.public_profile_enabled && !isOwner) {
    return errorResponse('This publisher profile is set to private.', 404);
  }

  // STRICT: Only return publication_status === 'public'
  const res = await env.DB
    .prepare(
      `SELECT f.*,
         u.username AS pub_username, u.display_name AS pub_display_name,
         u.photo_url AS pub_photo_url, u.bio AS pub_bio, u.public_profile_enabled AS pub_discoverable,
         COALESCE(a.views, 0) AS view_count, COALESCE(a.downloads, 0) AS download_count
       FROM files f
       JOIN users u ON u.id = f.owner_id
       LEFT JOIN publication_analytics a ON a.file_id = f.id
       WHERE f.owner_id = ? AND f.publication_status = 'public'
       ORDER BY COALESCE(NULLIF(f.published_at, ''), f.updated_at) DESC`
    )
    .bind(profile.id)
    .all<JoinedPublicFileRow>();

  const files = (res.results || []).map((row) => toPublicFileCard(row, false));
  const totalDownloads = files.reduce((acc, f) => acc + f.downloadCount, 0);
  const totalViews = files.reduce((acc, f) => acc + f.viewCount, 0);

  return jsonResponse({
    profile: {
      uid: profile.id,
      username: profile.username,
      displayName: profile.display_name,
      photoURL: profile.photo_url,
      bio: profile.bio,
      discoverable: Boolean(profile.public_profile_enabled),
    },
    stats: {
      publicFileCount: files.length,
      totalDownloads,
      totalViews,
    },
    files,
  });
}

// =========================================================================
// GLOBAL PUBLIC DISCOVERY (/api/global/*)
// =========================================================================

export async function handleGlobalFiles(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();
  const categoryParam = (url.searchParams.get('category') || 'all').toLowerCase();
  const sortParam = url.searchParams.get('sort') || 'recent_published';
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const limit = Math.min(60, Math.max(1, parseInt(url.searchParams.get('limit') || '24', 10) || 24));
  const includeDiscovery = url.searchParams.get('includeDiscovery') === '1';

  // STRICT SECURITY BOUNDARY: Only files where publication_status = 'public'
  const res = await env.DB
    .prepare(
      `SELECT f.*,
         u.username AS pub_username, u.display_name AS pub_display_name,
         u.photo_url AS pub_photo_url, u.bio AS pub_bio, u.public_profile_enabled AS pub_discoverable,
         COALESCE(a.views, 0) AS view_count, COALESCE(a.downloads, 0) AS download_count
       FROM files f
       JOIN users u ON u.id = f.owner_id
       LEFT JOIN publication_analytics a ON a.file_id = f.id
       WHERE f.publication_status = 'public'`
    )
    .all<JoinedPublicFileRow>();

  const rows = res.results || [];

  // Load 7-day daily stats for real trending velocity scoring
  const cutoffDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const velocityRows = await env.DB
    .prepare(
      `SELECT d.file_id, SUM(d.views + d.downloads * 3) AS score
       FROM publication_daily_stats d
       JOIN files f ON f.id = d.file_id
       WHERE f.publication_status = 'public' AND d.date_key >= ?
       GROUP BY d.file_id`
    )
    .bind(cutoffDate)
    .all<{ file_id: string; score: number }>();
  const velocityMap = new Map((velocityRows.results || []).map((v) => [v.file_id, Number(v.score || 0)]));

  const projected = rows.map((row) => {
    const card = toPublicFileCard(row, false);
    const popularityScore = card.downloadCount * 3 + card.viewCount;
    const velocity = velocityMap.get(row.id) || 0;
    return { card, popularityScore, velocity };
  });

  const filtered = projected.filter(({ card }) => {
    if (categoryParam !== 'all' && card.category !== categoryParam) return false;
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
    if (sortParam === 'name_asc') return a.card.name.localeCompare(b.card.name);
    if (sortParam === 'name_desc') return b.card.name.localeCompare(a.card.name);
    return Date.parse(b.card.publishedAt || b.card.createdAt) - Date.parse(a.card.publishedAt || a.card.createdAt);
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;
  const pagedItems = filtered.slice(offset, offset + limit).map((x) => x.card);

  let discovery: Record<string, unknown> | undefined;
  if (includeDiscovery) {
    const trending = [...projected]
      .sort(
        (a, b) =>
          b.velocity - a.velocity ||
          b.popularityScore - a.popularityScore ||
          Date.parse(b.card.publishedAt) - Date.parse(a.card.publishedAt)
      )
      .slice(0, 6)
      .map((x) => x.card);

    const recentlyPublished = [...projected]
      .sort((a, b) => Date.parse(b.card.publishedAt || b.card.createdAt) - Date.parse(a.card.publishedAt || a.card.createdAt))
      .slice(0, 6)
      .map((x) => x.card);

    const popular = [...projected]
      .sort((a, b) => b.popularityScore - a.popularityScore || Date.parse(b.card.publishedAt) - Date.parse(a.card.publishedAt))
      .slice(0, 6)
      .map((x) => x.card);

    const recentlyUpdated = [...projected]
      .sort((a, b) => Date.parse(b.card.updatedAt) - Date.parse(a.card.updatedAt))
      .slice(0, 6)
      .map((x) => x.card);

    const categoryMap: Record<string, { category: FileCategoryType; count: number; totalDownloads: number; totalViews: number }> = {};
    for (const cat of VALID_CATEGORIES) {
      categoryMap[cat] = { category: cat, count: 0, totalDownloads: 0, totalViews: 0 };
    }
    for (const { card } of projected) {
      const bucket = categoryMap[card.category] || categoryMap.other;
      bucket.count += 1;
      bucket.totalDownloads += card.downloadCount;
      bucket.totalViews += card.viewCount;
    }

    discovery = {
      trending,
      recentlyPublished,
      popular,
      recentlyUpdated,
      featuredCategories: Object.values(categoryMap).sort(
        (a, b) => b.count - a.count || b.totalDownloads - a.totalDownloads
      ),
      totalPublicFiles: projected.length,
    };
  }

  return jsonResponse({
    items: pagedItems,
    total,
    page,
    limit,
    totalPages,
    hasMore: offset + pagedItems.length < total,
    discovery,
  });
}

export async function handleGlobalSuggestions(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();
  if (!q) return jsonResponse({ suggestions: [] });

  const likeParam = `%${q}%`;
  const res = await env.DB
    .prepare(
      `SELECT f.name, f.extension, u.username
       FROM files f
       JOIN users u ON u.id = f.owner_id
       WHERE f.publication_status = 'public'
         AND (LOWER(f.name) LIKE ? OR LOWER(f.extension) LIKE ? OR LOWER(u.username) LIKE ?)
       LIMIT 20`
    )
    .bind(likeParam, likeParam, likeParam)
    .all<{ name: string; extension: string; username: string }>();

  const suggestions = new Set<string>();
  for (const row of res.results || []) {
    if (row.name.toLowerCase().includes(q)) suggestions.add(row.name);
    if (row.extension && row.extension.toLowerCase().includes(q)) suggestions.add(`.${row.extension}`);
    if (row.username.toLowerCase().includes(q)) suggestions.add(row.username);
    if (suggestions.size >= 8) break;
  }

  return jsonResponse({ suggestions: Array.from(suggestions).slice(0, 8) });
}

// =========================================================================
// PUBLIC / UNLISTED FILE DETAILS, PASSWORD UNLOCK, VIEW, STREAM, REPORT
// =========================================================================

async function fetchPublicOrUnlistedRow(env: WorkerEnv, fileId: string): Promise<JoinedPublicFileRow | null> {
  if (!isValidId(fileId)) return null;
  const row = await env.DB
    .prepare(
      `SELECT f.*,
         u.username AS pub_username, u.display_name AS pub_display_name,
         u.photo_url AS pub_photo_url, u.bio AS pub_bio, u.public_profile_enabled AS pub_discoverable,
         COALESCE(a.views, 0) AS view_count, COALESCE(a.downloads, 0) AS download_count
       FROM files f
       JOIN users u ON u.id = f.owner_id
       LEFT JOIN publication_analytics a ON a.file_id = f.id
       WHERE f.id = ? AND f.publication_status IN ('public', 'unlisted')`
    )
    .bind(fileId)
    .first<JoinedPublicFileRow>();
  return row || null;
}

export async function handlePublicFileDetails(
  request: Request,
  env: WorkerEnv,
  fileId: string
): Promise<Response> {
  const row = await fetchPublicOrUnlistedRow(env, fileId);
  if (!row) return errorResponse('This file is private or no longer published.', 404);

  const url = new URL(request.url);
  const unlockTokenParam =
    url.searchParams.get('unlockToken') || request.headers.get('x-unlock-token') || '';

  let unlocked = !row.password_protected;
  if (row.password_protected && unlockTokenParam) {
    const secret = await resolveSigningSecret(env, env.DB);
    const decoded = await verifyTicket<{ kind: string; fileId: string }>(secret, unlockTokenParam);
    if (decoded && decoded.kind === 'pub_unlock' && decoded.fileId === fileId) {
      unlocked = true;
    }
  }

  const card = toPublicFileCard(row, unlocked);
  const tokenQuery = row.password_protected && unlocked ? `?unlockToken=${encodeURIComponent(unlockTokenParam)}` : '';
  const streamUrl = unlocked ? `/api/public/files/${encodeURIComponent(fileId)}/stream${tokenQuery}` : null;
  const downloadUrl =
    unlocked && Boolean(row.allow_download)
      ? `/api/public/files/${encodeURIComponent(fileId)}/stream?download=1${
          row.password_protected ? `&unlockToken=${encodeURIComponent(unlockTokenParam)}` : ''
        }`
      : null;

  return jsonResponse({
    file: card,
    requiresPassword: Boolean(row.password_protected) && !unlocked,
    unlocked,
    streamUrl,
    downloadUrl,
  });
}

export async function handlePublicFileUnlock(
  request: Request,
  env: WorkerEnv,
  fileId: string
): Promise<Response> {
  const row = await fetchPublicOrUnlistedRow(env, fileId);
  if (!row) return errorResponse('This file is private or unavailable.', 404);

  let body: { password?: string };
  try {
    body = (await request.json()) as { password?: string };
  } catch {
    body = {};
  }
  const password = typeof body.password === 'string' ? body.password : '';

  const ip = getClientIp(request);
  const rateKey = `pubunlock:${ip}:${fileId}`;

  // Check if currently locked before checking password
  const currentLimit = await env.DB
    .prepare('SELECT count, locked_until FROM rate_limits WHERE rate_key = ?')
    .bind(rateKey)
    .first<{ count: number; locked_until: number }>();
  if (currentLimit && currentLimit.locked_until > Date.now()) {
    const retryAfterSeconds = Math.max(1, Math.ceil((currentLimit.locked_until - Date.now()) / 1000));
    return errorResponse(
      `Too many incorrect password attempts. Try again in ${Math.ceil(retryAfterSeconds / 60)} minute(s).`,
      429,
      { retryAfterSeconds },
      { 'Retry-After': String(retryAfterSeconds) }
    );
  }

  const secretRow = await env.DB
    .prepare('SELECT password_hash FROM publication_secrets WHERE file_id = ?')
    .bind(fileId)
    .first<{ password_hash: string }>();

  const signingSecret = await resolveSigningSecret(env, env.DB);

  if (!row.password_protected || !secretRow) {
    const unlockToken = await signTicket(signingSecret, { kind: 'pub_unlock', fileId }, 900);
    return jsonResponse({ unlocked: true, unlockToken });
  }

  const valid = password ? await verifyPasswordPBKDF2(password, secretRow.password_hash) : false;
  if (!valid) {
    const rl = await checkRateLimit(env.DB, rateKey, 4, 10 * 60 * 1000, 10 * 60 * 1000);
    if (!rl.allowed) {
      return errorResponse(
        'Too many incorrect password attempts. Access temporarily rate-limited for 10 minutes.',
        429,
        { retryAfterSeconds: rl.retryAfterSeconds },
        { 'Retry-After': String(rl.retryAfterSeconds) }
      );
    }
    return errorResponse(
      `Incorrect password. ${rl.remaining + 1} attempt(s) remaining.`,
      401,
      { remainingAttempts: rl.remaining + 1 }
    );
  }

  await clearRateLimit(env.DB, rateKey);
  const unlockToken = await signTicket(signingSecret, { kind: 'pub_unlock', fileId }, 900);
  const streamUrl = `/api/public/files/${encodeURIComponent(fileId)}/stream?unlockToken=${encodeURIComponent(unlockToken)}`;
  const downloadUrl = row.allow_download
    ? `/api/public/files/${encodeURIComponent(fileId)}/stream?download=1&unlockToken=${encodeURIComponent(unlockToken)}`
    : null;

  return jsonResponse({ unlocked: true, unlockToken, streamUrl, downloadUrl });
}

export async function handlePublicFileView(
  request: Request,
  env: WorkerEnv,
  fileId: string
): Promise<Response> {
  const row = await fetchPublicOrUnlistedRow(env, fileId);
  if (!row) return errorResponse('File not found.', 404);

  let body: { unlockToken?: string };
  try {
    body = (await request.json()) as { unlockToken?: string };
  } catch {
    body = {};
  }

  if (row.password_protected) {
    const unlockToken = body.unlockToken || request.headers.get('x-unlock-token') || '';
    const secret = await resolveSigningSecret(env, env.DB);
    const decoded = unlockToken
      ? await verifyTicket<{ kind: string; fileId: string }>(secret, unlockToken)
      : null;
    if (!decoded || decoded.kind !== 'pub_unlock' || decoded.fileId !== fileId) {
      return errorResponse('Password verification required before viewing.', 401);
    }
  }

  const viewerAuth = await authenticateSession(request, env);
  const visitorKey = viewerAuth?.user.id || (await getVisitorKey(request));
  await recordEngagementEvent(env, fileId, 'view', viewerAuth ? 'member' : 'visitor', visitorKey);

  const analytics = await env.DB
    .prepare('SELECT views, downloads FROM publication_analytics WHERE file_id = ?')
    .bind(fileId)
    .first<{ views: number; downloads: number }>();

  return jsonResponse({
    viewCount: Number(analytics?.views || 0),
    downloadCount: Number(analytics?.downloads || 0),
  });
}

export async function handlePublicFileStream(
  request: Request,
  env: WorkerEnv,
  fileId: string
): Promise<Response> {
  const row = await fetchPublicOrUnlistedRow(env, fileId);
  if (!row) return errorResponse('This file is private or unavailable.', 404);

  const url = new URL(request.url);
  if (row.password_protected) {
    const unlockToken = url.searchParams.get('unlockToken') || request.headers.get('x-unlock-token') || '';
    const secret = await resolveSigningSecret(env, env.DB);
    const decoded = unlockToken
      ? await verifyTicket<{ kind: string; fileId: string }>(secret, unlockToken)
      : null;
    if (!decoded || decoded.kind !== 'pub_unlock' || decoded.fileId !== fileId) {
      return errorResponse('Password unlock token missing, invalid, or expired.', 401);
    }
  }

  const asAttachment = url.searchParams.get('download') === '1';
  if (asAttachment && !row.allow_download) {
    return errorResponse('Downloads are disabled by the publisher.', 403);
  }

  if (asAttachment) {
    const viewerAuth = await authenticateSession(request, env);
    const visitorKey = viewerAuth?.user.id || (await getVisitorKey(request));
    await recordEngagementEvent(env, fileId, 'download', viewerAuth ? 'member' : 'visitor', visitorKey);
  }

  return streamR2ObjectWithRange(
    request,
    env,
    buildR2Key(row.owner_id, row.storage_key),
    row.name,
    row.mime_type,
    asAttachment,
    { noStore: Boolean(row.password_protected) }
  );
}

export async function handleReportPublicFile(
  request: Request,
  env: WorkerEnv,
  fileId: string
): Promise<Response> {
  const row = await fetchPublicOrUnlistedRow(env, fileId);
  if (!row) return errorResponse('Cannot report a non-existent or private file.', 404);

  let body: { reason?: string; details?: string };
  try {
    body = (await request.json()) as { reason?: string; details?: string };
  } catch {
    body = {};
  }

  const allowedReasons = new Set(['copyright', 'malware', 'spam', 'inappropriate', 'other']);
  const reason = typeof body.reason === 'string' && allowedReasons.has(body.reason) ? body.reason : 'other';
  const details = typeof body.details === 'string' ? body.details.trim().slice(0, 1000) : '';
  if (!details && reason === 'other') {
    return errorResponse('Please provide details for your report.', 400);
  }

  const viewerAuth = await authenticateSession(request, env);
  const reportId = generateId('rpt');
  const nowIso = new Date().toISOString();

  await env.DB
    .prepare(
      `INSERT INTO reports (report_id, file_id, owner_id, file_name, reporter_uid, reason, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(reportId, row.id, row.owner_id, row.name, viewerAuth?.user.id || null, reason, details, nowIso)
    .run();

  return jsonResponse({ reported: true, reportId }, 201);
}
