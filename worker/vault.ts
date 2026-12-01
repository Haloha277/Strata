import { zipSync } from 'fflate';
import { authenticateSession, requireAuthenticatedMutation, requireAuthenticatedRead, toClientUserProfile } from './auth';
import { generateId, resolveSigningSecret, signTicket, verifyTicket } from './crypto';
import {
  checkRateLimit,
  getQuotaConfig,
  getStorageUsageSnapshot,
  MAX_ZIP_FILES,
  MAX_ZIP_TOTAL_BYTES,
  R2_MULTIPART_MAX_PART_BYTES,
} from './limits';
import type { FileCategoryType, WorkerEnv } from './types';
import {
  buildR2Key,
  classifyCategory,
  errorResponse,
  getExtension,
  isValidId,
  jsonResponse,
  parseHttpRange,
  sanitizeDisplayName,
  sanitizeFileName,
  VALID_CATEGORIES,
} from './utils';

export interface DbFolderRow {
  id: string;
  owner_id: string;
  name: string;
  parent_id: string;
  color: string;
  is_shared: number;
  share_token: string;
  created_at: string;
  updated_at: string;
}

export interface DbFileRow {
  id: string;
  owner_id: string;
  folder_id: string;
  name: string;
  extension: string;
  mime_type: string;
  category: string;
  size: number;
  storage_key: string;
  is_favorite: number;
  is_shared: number;
  share_token: string;
  description: string;
  publication_status: string;
  password_protected: number;
  allow_download: number;
  published_at: string;
  last_accessed_at: string;
  created_at: string;
  updated_at: string;
}

export interface DbShareRow {
  share_token: string;
  owner_id: string;
  resource_type: string;
  resource_id: string;
  resource_ids_json: string;
  title: string;
  permission: string;
  enabled: number;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface DbShareItemRow {
  id: string;
  share_token: string;
  file_id: string;
  storage_key: string;
  name: string;
  mime_type: string;
  size: number;
  extension: string;
  category: string;
}

export function mapFolderRow(row: DbFolderRow) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    parentId: row.parent_id || 'root',
    color: row.color || '#2563EB',
    isShared: Boolean(row.is_shared),
    shareToken: row.share_token || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapFileRow(row: DbFileRow) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    folderId: row.folder_id || 'root',
    name: row.name,
    extension: row.extension || '',
    mimeType: row.mime_type || 'application/octet-stream',
    category: (VALID_CATEGORIES.has(row.category as FileCategoryType) ? row.category : 'other') as FileCategoryType,
    size: Number(row.size || 0),
    storageKey: row.storage_key,
    isFavorite: Boolean(row.is_favorite),
    isShared: Boolean(row.is_shared),
    shareToken: row.share_token || '',
    description: row.description || '',
    publicationStatus: (row.publication_status || 'private') as 'private' | 'unlisted' | 'public',
    passwordProtected: Boolean(row.password_protected),
    allowDownload: Boolean(row.allow_download),
    publishedAt: row.published_at || '',
    lastAccessedAt: row.last_accessed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapShareRow(row: DbShareRow) {
  let resourceIds: string[] = [];
  try {
    const parsed = JSON.parse(row.resource_ids_json || '[]');
    if (Array.isArray(parsed)) resourceIds = parsed.map(String);
  } catch {
    resourceIds = [];
  }
  return {
    shareToken: row.share_token,
    ownerId: row.owner_id,
    resourceType: row.resource_type as 'file' | 'folder' | 'collection',
    resourceId: row.resource_id,
    resourceIds,
    title: row.title,
    permission: (row.permission === 'view' ? 'view' : 'download') as 'view' | 'download',
    enabled: Boolean(row.enabled),
    expiresAt: row.expires_at || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isShareExpired(expiresAt: string): boolean {
  if (!expiresAt) return false;
  const ts = Date.parse(expiresAt);
  return !Number.isNaN(ts) && ts < Date.now();
}

export async function streamR2ObjectWithRange(
  request: Request,
  env: WorkerEnv,
  r2Key: string,
  fileName: string,
  mimeType: string,
  asAttachment: boolean,
  options?: { noStore?: boolean }
): Promise<Response> {
  const meta = await env.VAULT_BUCKET.head(r2Key);
  if (!meta) {
    return errorResponse('File object not found in cloud storage.', 404);
  }

  const totalSize = Number(meta.size || 0);
  const safeName = sanitizeFileName(fileName);
  const encodedName = encodeURIComponent(safeName);
  const dispositionType = asAttachment ? 'attachment' : 'inline';

  const baseHeaders = new Headers({
    'Accept-Ranges': 'bytes',
    'Content-Type': mimeType || meta.httpMetadata?.contentType || 'application/octet-stream',
    'Content-Disposition': `${dispositionType}; filename="${safeName.replace(/"/g, '')}"; filename*=UTF-8''${encodedName}`,
    'Cache-Control': options?.noStore ? 'no-store, no-cache, must-revalidate' : 'private, max-age=60',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });

  const rangeHeader = request.headers.get('range');
  const parsedRange = parseHttpRange(rangeHeader, totalSize);
  if (parsedRange && parsedRange.invalid) {
    baseHeaders.set('Content-Range', `bytes */${totalSize}`);
    return new Response(null, { status: 416, headers: baseHeaders });
  }

  if (totalSize === 0) {
    baseHeaders.set('Content-Length', '0');
    return new Response(null, { status: 200, headers: baseHeaders });
  }

  if (parsedRange && !parsedRange.invalid) {
    const length = parsedRange.end - parsedRange.start + 1;
    const obj = await env.VAULT_BUCKET.get(r2Key, {
      range: { offset: parsedRange.start, length },
    });
    if (!obj) {
      return errorResponse('File object not found in cloud storage.', 404);
    }
    baseHeaders.set('Content-Range', `bytes ${parsedRange.start}-${parsedRange.end}/${totalSize}`);
    baseHeaders.set('Content-Length', String(length));
    return new Response(obj.body, { status: 206, headers: baseHeaders });
  }

  const obj = await env.VAULT_BUCKET.get(r2Key);
  if (!obj) {
    return errorResponse('File object not found in cloud storage.', 404);
  }
  baseHeaders.set('Content-Length', String(totalSize));
  return new Response(obj.body, { status: 200, headers: baseHeaders });
}

async function generateBoundedZipResponse(
  env: WorkerEnv,
  archiveName: string,
  entries: Array<{ ownerId: string; storageKey: string; name: string; size?: number }>
): Promise<Response> {
  if (entries.length === 0) {
    return errorResponse('No files available to package into ZIP.', 400);
  }
  if (entries.length > MAX_ZIP_FILES) {
    return errorResponse(
      `Free-tier ZIP limit allows up to ${MAX_ZIP_FILES} files per archive. Please select fewer files or download individually.`,
      413
    );
  }

  let runningTotal = 0;
  const usedNames = new Map<string, number>();
  const zipInput: Record<string, Uint8Array> = {};

  for (const entry of entries) {
    if (typeof entry.size === 'number' && runningTotal + entry.size > MAX_ZIP_TOTAL_BYTES) {
      return errorResponse(
        `Combined ZIP size exceeds the ${Math.round(MAX_ZIP_TOTAL_BYTES / (1024 * 1024))} MB free-tier Worker limit. Please download large files individually.`,
        413
      );
    }
    const r2Key = buildR2Key(entry.ownerId, entry.storageKey);
    const obj = await env.VAULT_BUCKET.get(r2Key);
    if (!obj) continue;

    runningTotal += Number(obj.size || 0);
    if (runningTotal > MAX_ZIP_TOTAL_BYTES) {
      return errorResponse(
        `Combined ZIP size exceeds the ${Math.round(MAX_ZIP_TOTAL_BYTES / (1024 * 1024))} MB free-tier Worker limit. Please download large files individually.`,
        413
      );
    }

    const bytes = new Uint8Array(await obj.arrayBuffer());
    const baseName = sanitizeFileName(entry.name);
    const lower = baseName.toLowerCase();
    const count = usedNames.get(lower) || 0;
    usedNames.set(lower, count + 1);

    let finalName = baseName;
    if (count > 0) {
      const dot = baseName.lastIndexOf('.');
      const stem = dot > 0 ? baseName.slice(0, dot) : baseName;
      const ext = dot > 0 ? baseName.slice(dot) : '';
      finalName = `${stem} (${count})${ext}`;
    }
    zipInput[finalName] = bytes;
  }

  if (Object.keys(zipInput).length === 0) {
    return errorResponse('Selected files could not be read from cloud storage.', 404);
  }

  // level: 0 (STORE) avoids exceeding Cloudflare Free-tier 10ms CPU limit
  const zipped = zipSync(zipInput, { level: 0 });
  const safeArchive = sanitizeFileName(archiveName.endsWith('.zip') ? archiveName : `${archiveName}.zip`);

  return new Response(zipped as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${safeArchive.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(safeArchive)}`,
      'Content-Length': String(zipped.byteLength),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}

// =========================================================================
// VAULT STATE & FOLDERS
// =========================================================================

export async function handleGetVaultState(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedRead(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  const [foldersRes, filesRes, sharesRes, quota] = await Promise.all([
    env.DB.prepare('SELECT * FROM folders WHERE owner_id = ? ORDER BY created_at DESC').bind(user.id).all<DbFolderRow>(),
    env.DB.prepare('SELECT * FROM files WHERE owner_id = ? ORDER BY created_at DESC').bind(user.id).all<DbFileRow>(),
    env.DB.prepare('SELECT * FROM shares WHERE owner_id = ? ORDER BY updated_at DESC').bind(user.id).all<DbShareRow>(),
    getStorageUsageSnapshot(env.DB, env),
  ]);

  return jsonResponse({
    profile: toClientUserProfile(user),
    folders: (foldersRes.results || []).map(mapFolderRow),
    files: (filesRes.results || []).map(mapFileRow),
    shares: (sharesRes.results || []).map(mapShareRow),
    quota,
  });
}

export async function handleCreateFolder(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  let body: { name?: string; parentId?: string; color?: string };
  try {
    body = (await request.json()) as { name?: string; parentId?: string; color?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const name = sanitizeDisplayName(body.name || 'New Folder', 200);
  const parentId = typeof body.parentId === 'string' && body.parentId ? body.parentId : 'root';
  const color = typeof body.color === 'string' && body.color ? body.color.slice(0, 32) : '#2563EB';

  if (parentId !== 'root') {
    const parent = await env.DB
      .prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ?')
      .bind(parentId, user.id)
      .first<{ id: string }>();
    if (!parent) {
      return errorResponse('Target parent folder not found.', 404);
    }
  }

  const id = generateId('fld');
  const nowIso = new Date().toISOString();

  await env.DB
    .prepare(
      `INSERT INTO folders (id, owner_id, name, parent_id, color, is_shared, share_token, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, '', ?, ?)`
    )
    .bind(id, user.id, name, parentId, color, nowIso, nowIso)
    .run();

  return jsonResponse(
    {
      folder: {
        id,
        ownerId: user.id,
        name,
        parentId,
        color,
        isShared: false,
        shareToken: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    },
    201
  );
}

export async function handleUpdateFolder(request: Request, env: WorkerEnv, folderId: string): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  if (!isValidId(folderId)) return errorResponse('Invalid folder ID.', 400);

  const existing = await env.DB
    .prepare('SELECT * FROM folders WHERE id = ? AND owner_id = ?')
    .bind(folderId, user.id)
    .first<DbFolderRow>();
  if (!existing) return errorResponse('Folder not found.', 404);

  let body: { name?: string; color?: string; parentId?: string };
  try {
    body = (await request.json()) as { name?: string; color?: string; parentId?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const nextName =
    typeof body.name === 'string' && body.name.trim()
      ? sanitizeDisplayName(body.name, 200)
      : existing.name;
  const nextColor =
    typeof body.color === 'string' && body.color ? body.color.slice(0, 32) : existing.color;
  let nextParentId = existing.parent_id;

  if (typeof body.parentId === 'string' && body.parentId) {
    if (body.parentId === folderId) {
      return errorResponse('Cannot move a folder into itself.', 400);
    }
    if (body.parentId !== 'root') {
      const allUserFolders = await env.DB
        .prepare('SELECT id, parent_id FROM folders WHERE owner_id = ?')
        .bind(user.id)
        .all<{ id: string; parent_id: string }>();
      const folderMap = new Map((allUserFolders.results || []).map((f) => [f.id, f.parent_id]));
      if (!folderMap.has(body.parentId)) {
        return errorResponse('Destination folder not found.', 404);
      }
      // Prevent cycle by walking up from target parent
      let cursor: string | undefined = body.parentId;
      while (cursor && cursor !== 'root') {
        if (cursor === folderId) {
          return errorResponse('Cannot move a folder inside one of its descendants.', 400);
        }
        cursor = folderMap.get(cursor);
      }
    }
    nextParentId = body.parentId;
  }

  const nowIso = new Date().toISOString();
  await env.DB
    .prepare('UPDATE folders SET name = ?, color = ?, parent_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
    .bind(nextName, nextColor, nextParentId, nowIso, folderId, user.id)
    .run();

  return jsonResponse({ updated: true });
}

export async function handleCopyFolderCascade(request: Request, env: WorkerEnv, sourceFolderId: string): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  if (!isValidId(sourceFolderId)) return errorResponse('Invalid folder ID.', 400);

  let body: { targetParentId?: string };
  try {
    body = (await request.json()) as { targetParentId?: string };
  } catch {
    body = {};
  }
  const targetParentId = typeof body.targetParentId === 'string' && body.targetParentId ? body.targetParentId : 'root';

  const allFoldersRes = await env.DB
    .prepare('SELECT * FROM folders WHERE owner_id = ?')
    .bind(user.id)
    .all<DbFolderRow>();
  const allFilesRes = await env.DB
    .prepare('SELECT * FROM files WHERE owner_id = ?')
    .bind(user.id)
    .all<DbFileRow>();

  const allFolders = allFoldersRes.results || [];
  const allFiles = allFilesRes.results || [];
  const rootSource = allFolders.find((f) => f.id === sourceFolderId);
  if (!rootSource) return errorResponse('Source folder not found.', 404);

  const subtreeIds = new Set<string>([sourceFolderId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const f of allFolders) {
      if (subtreeIds.has(f.parent_id) && !subtreeIds.has(f.id)) {
        subtreeIds.add(f.id);
        expanded = true;
      }
    }
  }
  if (targetParentId !== 'root' && (!allFolders.some((f) => f.id === targetParentId) || subtreeIds.has(targetParentId))) {
    return errorResponse('Invalid target parent folder.', 400);
  }

  const filesToCopy = allFiles.filter((f) => subtreeIds.has(f.folder_id));
  const requiredBytes = filesToCopy.reduce((acc, f) => acc + Number(f.size || 0), 0);
  const quota = await getStorageUsageSnapshot(env.DB, env);
  if (requiredBytes > quota.remainingBytes) {
    return errorResponse('Cannot copy folder: free-tier 9 GB storage limit would be exceeded.', 413, {
      code: 'QUOTA_EXCEEDED',
      remainingBytes: quota.remainingBytes,
    });
  }

  const nowIso = new Date().toISOString();
  const folderIdMap = new Map<string, string>();

  const cloneFolderTree = async (srcFolder: DbFolderRow, destParent: string) => {
    const newFolderId = generateId('fld');
    folderIdMap.set(srcFolder.id, newFolderId);
    const newName =
      srcFolder.id === sourceFolderId && srcFolder.parent_id === targetParentId
        ? `Copy of ${srcFolder.name}`
        : srcFolder.name;

    await env.DB
      .prepare(
        `INSERT INTO folders (id, owner_id, name, parent_id, color, is_shared, share_token, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, '', ?, ?)`
      )
      .bind(newFolderId, user.id, newName.slice(0, 200), destParent, srcFolder.color, nowIso, nowIso)
      .run();

    for (const file of allFiles.filter((fl) => fl.folder_id === srcFolder.id)) {
      const obj = await env.VAULT_BUCKET.get(buildR2Key(user.id, file.storage_key));
      if (!obj) continue;
      const newStorageKey = generateId('blob');
      const newFileId = generateId('fil');
      await env.VAULT_BUCKET.put(buildR2Key(user.id, newStorageKey), await obj.arrayBuffer(), {
        httpMetadata: { contentType: file.mime_type },
      });
      await env.DB
        .prepare(
          `INSERT INTO files (
            id, owner_id, folder_id, name, extension, mime_type, category, size, storage_key,
            is_favorite, is_shared, share_token, description, publication_status, password_protected,
            allow_download, published_at, last_accessed_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '', '', 'private', 0, 1, '', ?, ?, ?)`
        )
        .bind(
          newFileId,
          user.id,
          newFolderId,
          file.name,
          file.extension,
          file.mime_type,
          file.category,
          file.size,
          newStorageKey,
          nowIso,
          nowIso,
          nowIso
        )
        .run();
    }

    for (const child of allFolders.filter((ch) => ch.parent_id === srcFolder.id)) {
      await cloneFolderTree(child, newFolderId);
    }
  };

  await cloneFolderTree(rootSource, targetParentId);
  return jsonResponse({ copied: true, folderId: folderIdMap.get(sourceFolderId) }, 201);
}

export async function handleDeleteFolderCascade(request: Request, env: WorkerEnv, folderId: string): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  if (!isValidId(folderId)) return errorResponse('Invalid folder ID.', 400);

  const allFoldersRes = await env.DB
    .prepare('SELECT * FROM folders WHERE owner_id = ?')
    .bind(user.id)
    .all<DbFolderRow>();
  const allFolders = allFoldersRes.results || [];
  if (!allFolders.some((f) => f.id === folderId)) {
    return errorResponse('Folder not found.', 404);
  }

  const folderIds = new Set<string>([folderId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const f of allFolders) {
      if (folderIds.has(f.parent_id) && !folderIds.has(f.id)) {
        folderIds.add(f.id);
        expanded = true;
      }
    }
  }

  const allFilesRes = await env.DB
    .prepare('SELECT id, folder_id, storage_key, share_token FROM files WHERE owner_id = ?')
    .bind(user.id)
    .all<{ id: string; folder_id: string; storage_key: string; share_token: string }>();

  const nestedFiles = (allFilesRes.results || []).filter((f) => folderIds.has(f.folder_id));
  const r2Keys = nestedFiles.map((f) => buildR2Key(user.id, f.storage_key));

  for (let i = 0; i < r2Keys.length; i += 100) {
    await env.VAULT_BUCKET.delete(r2Keys.slice(i, i + 100)).catch(() => undefined);
  }

  for (const fl of nestedFiles) {
    if (fl.share_token) {
      await env.DB.prepare('DELETE FROM shares WHERE share_token = ? AND owner_id = ?').bind(fl.share_token, user.id).run().catch(() => undefined);
    }
    await env.DB.prepare('DELETE FROM files WHERE id = ? AND owner_id = ?').bind(fl.id, user.id).run();
  }

  for (const fid of folderIds) {
    const fld = allFolders.find((f) => f.id === fid);
    if (fld?.share_token) {
      await env.DB.prepare('DELETE FROM shares WHERE share_token = ? AND owner_id = ?').bind(fld.share_token, user.id).run().catch(() => undefined);
    }
    await env.DB.prepare('DELETE FROM folders WHERE id = ? AND owner_id = ?').bind(fid, user.id).run();
  }

  return jsonResponse({ deleted: true });
}

// =========================================================================
// UPLOADS (DIRECT <= 10 MiB & R2 MULTIPART CHUNKED <= 500 MiB)
// =========================================================================

async function insertUploadedFileRow(
  env: WorkerEnv,
  params: {
    ownerId: string;
    folderId: string;
    fileName: string;
    mimeType: string;
    size: number;
    storageKey: string;
  }
) {
  const id = generateId('fil');
  const cleanName = sanitizeFileName(params.fileName, 255);
  const ext = getExtension(cleanName);
  const mime = (params.mimeType || 'application/octet-stream').slice(0, 160);
  const category = classifyCategory(cleanName, mime);
  const nowIso = new Date().toISOString();

  await env.DB
    .prepare(
      `INSERT INTO files (
        id, owner_id, folder_id, name, extension, mime_type, category, size, storage_key,
        is_favorite, is_shared, share_token, description, publication_status, password_protected,
        allow_download, published_at, last_accessed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '', '', 'private', 0, 1, '', ?, ?, ?)`
    )
    .bind(id, params.ownerId, params.folderId || 'root', cleanName, ext, mime, category, params.size, params.storageKey, nowIso, nowIso, nowIso)
    .run();

  return {
    id,
    ownerId: params.ownerId,
    folderId: params.folderId || 'root',
    name: cleanName,
    extension: ext,
    mimeType: mime,
    category,
    size: params.size,
    storageKey: params.storageKey,
    isFavorite: false,
    isShared: false,
    shareToken: '',
    description: '',
    publicationStatus: 'private' as const,
    passwordProtected: false,
    allowDownload: true,
    publishedAt: '',
    lastAccessedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function handleDirectUpload(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  const rl = await checkRateLimit(env.DB, `up:${user.id}`, 60, 10 * 60 * 1000, 5 * 60 * 1000);
  if (!rl.allowed) {
    return errorResponse(
      'Upload rate limit reached. Please wait a few minutes before uploading more files.',
      429,
      { retryAfterSeconds: rl.retryAfterSeconds },
      { 'Retry-After': String(rl.retryAfterSeconds) }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return errorResponse('Invalid multipart upload payload.', 400);
  }

  const fileEntry = formData.get('file');
  if (!fileEntry || typeof fileEntry === 'string') {
    return errorResponse('No file payload provided.', 400);
  }

  const uploadedFile = fileEntry as File;
  const requestedName = formData.get('fileName');
  const rawFolderId = formData.get('folderId');
  const folderId = typeof rawFolderId === 'string' && rawFolderId ? rawFolderId : 'root';

  if (folderId !== 'root') {
    const fld = await env.DB
      .prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ?')
      .bind(folderId, user.id)
      .first<{ id: string }>();
    if (!fld) return errorResponse('Destination folder not found.', 404);
  }

  const quotaConfig = getQuotaConfig(env);
  if (uploadedFile.size > quotaConfig.maxDirectUploadBytes || uploadedFile.size > quotaConfig.maxFileSizeBytes) {
    return errorResponse('File exceeds direct upload size limit. Use chunked upload.', 413);
  }

  const quota = await getStorageUsageSnapshot(env.DB, env);
  if (uploadedFile.size > quota.remainingBytes) {
    return errorResponse(
      `Storage quota exhausted (9 GB free-tier cap). ${quota.remainingBytes} bytes remaining.`,
      413,
      { code: 'QUOTA_EXCEEDED', remainingBytes: quota.remainingBytes }
    );
  }

  const fileName = sanitizeFileName(
    typeof requestedName === 'string' && requestedName.trim() ? requestedName : uploadedFile.name || 'file'
  );
  const mimeType = (uploadedFile.type || 'application/octet-stream').slice(0, 160);
  const storageKey = generateId('blob');
  const r2Key = buildR2Key(user.id, storageKey);

  try {
    const buffer = await uploadedFile.arrayBuffer();
    await env.VAULT_BUCKET.put(r2Key, buffer, { httpMetadata: { contentType: mimeType } });

    const fileRecord = await insertUploadedFileRow(env, {
      ownerId: user.id,
      folderId,
      fileName,
      mimeType,
      size: buffer.byteLength,
      storageKey,
    });

    return jsonResponse(
      {
        storageKey,
        size: buffer.byteLength,
        mimeType,
        fileName,
        file: fileRecord,
      },
      201
    );
  } catch (err) {
    await env.VAULT_BUCKET.delete(r2Key).catch(() => undefined);
    return errorResponse(
      err instanceof Error ? err.message : 'Failed to store uploaded file.',
      500
    );
  }
}

export async function handleUploadInit(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  const rl = await checkRateLimit(env.DB, `up:${user.id}`, 60, 10 * 60 * 1000, 5 * 60 * 1000);
  if (!rl.allowed) {
    return errorResponse(
      'Upload rate limit reached. Please wait a few minutes before uploading more files.',
      429,
      { retryAfterSeconds: rl.retryAfterSeconds },
      { 'Retry-After': String(rl.retryAfterSeconds) }
    );
  }

  let body: { fileName?: string; mimeType?: string; totalSize?: number; folderId?: string };
  try {
    body = (await request.json()) as { fileName?: string; mimeType?: string; totalSize?: number; folderId?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const quotaConfig = getQuotaConfig(env);
  const totalSize = Number(body.totalSize);
  if (!Number.isFinite(totalSize) || totalSize < 0 || totalSize > quotaConfig.maxFileSizeBytes) {
    return errorResponse(
      `Invalid file size. Maximum single file size on free tier is ${Math.round(quotaConfig.maxFileSizeBytes / (1024 * 1024))} MB.`,
      413
    );
  }

  const folderId = typeof body.folderId === 'string' && body.folderId ? body.folderId : 'root';
  if (folderId !== 'root') {
    const fld = await env.DB
      .prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ?')
      .bind(folderId, user.id)
      .first<{ id: string }>();
    if (!fld) return errorResponse('Destination folder not found.', 404);
  }

  const quota = await getStorageUsageSnapshot(env.DB, env);
  if (totalSize > quota.remainingBytes) {
    return errorResponse(
      `Storage quota exceeded (9 GB free-tier limit). Remaining space: ${quota.remainingBytes} bytes.`,
      413,
      { code: 'QUOTA_EXCEEDED', remainingBytes: quota.remainingBytes }
    );
  }

  const uploadId = generateId('up');
  const storageKey = generateId('blob');
  const fileName = sanitizeFileName(body.fileName || 'file');
  const mimeType =
    typeof body.mimeType === 'string' && body.mimeType
      ? body.mimeType.slice(0, 160)
      : 'application/octet-stream';

  let r2UploadId = 'empty';
  if (totalSize > 0) {
    const mpu = await env.VAULT_BUCKET.createMultipartUpload(buildR2Key(user.id, storageKey), {
      httpMetadata: { contentType: mimeType },
    });
    r2UploadId = mpu.uploadId;
  }

  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + 2 * 60 * 60 * 1000).toISOString();

  await env.DB
    .prepare(
      `INSERT INTO upload_sessions (
        upload_id, owner_id, folder_id, storage_key, r2_upload_id, file_name,
        mime_type, total_size, received_bytes, parts_json, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '[]', ?, ?)`
    )
    .bind(uploadId, user.id, folderId, storageKey, r2UploadId, fileName, mimeType, totalSize, expiresAt, createdAt)
    .run();

  return jsonResponse({ uploadId, chunkSize: 5 * 1024 * 1024 }, 201);
}

interface UploadSessionRow {
  upload_id: string;
  owner_id: string;
  folder_id: string;
  storage_key: string;
  r2_upload_id: string;
  file_name: string;
  mime_type: string;
  total_size: number;
  received_bytes: number;
  parts_json: string;
  expires_at: string;
}

export async function handleUploadChunk(request: Request, env: WorkerEnv, uploadId: string): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  if (!isValidId(uploadId)) return errorResponse('Invalid uploadId.', 400);

  const session = await env.DB
    .prepare('SELECT * FROM upload_sessions WHERE upload_id = ? AND owner_id = ?')
    .bind(uploadId, user.id)
    .first<UploadSessionRow>();

  if (!session) return errorResponse('Upload session not found or expired.', 404);

  const url = new URL(request.url);
  const partParam = Number(url.searchParams.get('partNumber') || '0');
  if (!Number.isInteger(partParam) || partParam < 1 || partParam > 10_000) {
    return errorResponse('Invalid partNumber parameter (must be >= 1).', 400);
  }

  const bodyBuf = await request.arrayBuffer();
  if (bodyBuf.byteLength > R2_MULTIPART_MAX_PART_BYTES) {
    return errorResponse('Chunk exceeds maximum part size limit.', 413);
  }

  let parts: Array<{ partNumber: number; etag: string; size: number }> = [];
  try {
    parts = JSON.parse(session.parts_json || '[]');
  } catch {
    parts = [];
  }

  const existingOthersSize = parts
    .filter((p) => p.partNumber !== partParam)
    .reduce((acc, p) => acc + p.size, 0);
  if (existingOthersSize + bodyBuf.byteLength > session.total_size) {
    return errorResponse('Uploaded chunk exceeds declared total file size.', 400);
  }

  const mpu = env.VAULT_BUCKET.resumeMultipartUpload(
    buildR2Key(user.id, session.storage_key),
    session.r2_upload_id
  );
  const uploadedPart = await mpu.uploadPart(partParam, bodyBuf);

  const nextParts = parts.filter((p) => p.partNumber !== partParam);
  nextParts.push({ partNumber: partParam, etag: uploadedPart.etag, size: bodyBuf.byteLength });
  nextParts.sort((a, b) => a.partNumber - b.partNumber);
  const receivedBytes = nextParts.reduce((acc, p) => acc + p.size, 0);

  await env.DB
    .prepare('UPDATE upload_sessions SET received_bytes = ?, parts_json = ? WHERE upload_id = ? AND owner_id = ?')
    .bind(receivedBytes, JSON.stringify(nextParts), uploadId, user.id)
    .run();

  return jsonResponse({ receivedBytes, partNumber: partParam, etag: uploadedPart.etag });
}

export async function handleUploadComplete(request: Request, env: WorkerEnv, uploadId: string): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  if (!isValidId(uploadId)) return errorResponse('Invalid uploadId.', 400);

  const session = await env.DB
    .prepare('SELECT * FROM upload_sessions WHERE upload_id = ? AND owner_id = ?')
    .bind(uploadId, user.id)
    .first<UploadSessionRow>();

  if (!session) return errorResponse('Upload session not found.', 404);

  if (Number(session.received_bytes) !== Number(session.total_size)) {
    return errorResponse(
      `Incomplete upload: received ${session.received_bytes} of ${session.total_size} bytes.`,
      409
    );
  }

  const quota = await getStorageUsageSnapshot(env.DB, env, uploadId);
  if (session.total_size > quota.remainingBytes) {
    return errorResponse('Storage quota exceeded (9 GB free-tier cap).', 413, {
      code: 'QUOTA_EXCEEDED',
      remainingBytes: quota.remainingBytes,
    });
  }

  const r2Key = buildR2Key(user.id, session.storage_key);
  try {
    if (Number(session.total_size) === 0) {
      await env.VAULT_BUCKET.put(r2Key, new ArrayBuffer(0), {
        httpMetadata: { contentType: session.mime_type },
      });
    } else {
      const parts = (JSON.parse(session.parts_json || '[]') as Array<{ partNumber: number; etag: string }>).sort(
        (a, b) => a.partNumber - b.partNumber
      );
      const mpu = env.VAULT_BUCKET.resumeMultipartUpload(r2Key, session.r2_upload_id);
      await mpu.complete(parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag })));
    }

    const fileRecord = await insertUploadedFileRow(env, {
      ownerId: user.id,
      folderId: session.folder_id || 'root',
      fileName: session.file_name,
      mimeType: session.mime_type,
      size: Number(session.total_size),
      storageKey: session.storage_key,
    });

    await env.DB.prepare('DELETE FROM upload_sessions WHERE upload_id = ?').bind(uploadId).run();

    return jsonResponse(
      {
        storageKey: session.storage_key,
        size: Number(session.total_size),
        mimeType: session.mime_type,
        fileName: session.file_name,
        file: fileRecord,
      },
      201
    );
  } catch (err) {
    return errorResponse(
      err instanceof Error ? err.message : 'Failed to finalize multipart upload.',
      500
    );
  }
}

export async function handleUploadCancel(request: Request, env: WorkerEnv, uploadId: string): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  if (!isValidId(uploadId)) return jsonResponse({ cancelled: true });

  const session = await env.DB
    .prepare('SELECT storage_key, r2_upload_id FROM upload_sessions WHERE upload_id = ? AND owner_id = ?')
    .bind(uploadId, user.id)
    .first<{ storage_key: string; r2_upload_id: string }>();

  if (session) {
    if (session.r2_upload_id && session.r2_upload_id !== 'empty') {
      try {
        const mpu = env.VAULT_BUCKET.resumeMultipartUpload(
          buildR2Key(user.id, session.storage_key),
          session.r2_upload_id
        );
        await mpu.abort();
      } catch {
        // ignore abort error
      }
    }
    await env.DB.prepare('DELETE FROM upload_sessions WHERE upload_id = ?').bind(uploadId).run();
  }

  return jsonResponse({ cancelled: true });
}

// =========================================================================
// FILES DOWNLOAD TICKETS, STREAMING, ZIP, METADATA MUTATIONS
// =========================================================================

export async function handleFileTicket(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  let body: { storageKey?: string; fileName?: string; mimeType?: string };
  try {
    body = (await request.json()) as { storageKey?: string; fileName?: string; mimeType?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  if (!isValidId(body.storageKey)) return errorResponse('Invalid storageKey.', 400);

  const file = await env.DB
    .prepare('SELECT owner_id, name, mime_type, storage_key FROM files WHERE storage_key = ? AND owner_id = ?')
    .bind(body.storageKey, user.id)
    .first<{ owner_id: string; name: string; mime_type: string; storage_key: string }>();

  if (!file) return errorResponse('Access denied to requested file.', 403);

  const head = await env.VAULT_BUCKET.head(buildR2Key(user.id, file.storage_key));
  if (!head) return errorResponse('File does not exist in cloud storage.', 404);

  const secret = await resolveSigningSecret(env, env.DB);
  const ticket = await signTicket(
    secret,
    {
      kind: 'file',
      uid: user.id,
      storageKey: file.storage_key,
      fileName: sanitizeFileName(body.fileName || file.name),
      mimeType: typeof body.mimeType === 'string' && body.mimeType ? body.mimeType : file.mime_type,
    },
    300
  );

  return jsonResponse({ ticket });
}

export async function handleFileStream(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const ticketParam = url.searchParams.get('ticket') || '';
  const asAttachment = url.searchParams.get('download') === '1';

  const secret = await resolveSigningSecret(env, env.DB);
  const decoded = await verifyTicket<{
    kind: string;
    uid: string;
    storageKey: string;
    fileName: string;
    mimeType: string;
  }>(secret, ticketParam);

  if (!decoded || decoded.kind !== 'file' || !isValidId(decoded.uid) || !isValidId(decoded.storageKey)) {
    return errorResponse('Invalid or expired download ticket.', 401);
  }

  return streamR2ObjectWithRange(
    request,
    env,
    buildR2Key(decoded.uid, decoded.storageKey),
    decoded.fileName,
    decoded.mimeType,
    asAttachment
  );
}

export async function handleZipTicket(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  let body: { items?: Array<{ storageKey: string; name: string }>; archiveName?: string };
  try {
    body = (await request.json()) as { items?: Array<{ storageKey: string; name: string }>; archiveName?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return errorResponse('Select at least 1 file for ZIP archive.', 400);
  }
  if (body.items.length > MAX_ZIP_FILES) {
    return errorResponse(
      `Free-tier ZIP export supports up to ${MAX_ZIP_FILES} files per archive.`,
      413
    );
  }

  const validated: Array<{ storageKey: string; name: string; size: number }> = [];
  let totalSize = 0;

  for (const item of body.items) {
    if (!item || !isValidId(item.storageKey)) continue;
    const row = await env.DB
      .prepare('SELECT owner_id, name, size, storage_key FROM files WHERE storage_key = ? AND owner_id = ?')
      .bind(item.storageKey, user.id)
      .first<{ owner_id: string; name: string; size: number; storage_key: string }>();
    if (!row) return errorResponse('Access denied to one or more selected files.', 403);
    totalSize += Number(row.size || 0);
    if (totalSize > MAX_ZIP_TOTAL_BYTES) {
      return errorResponse(
        `Selected files exceed the ${Math.round(MAX_ZIP_TOTAL_BYTES / (1024 * 1024))} MB ZIP export limit. Download files individually or select fewer items.`,
        413
      );
    }
    validated.push({
      storageKey: row.storage_key,
      name: sanitizeFileName(item.name || row.name),
      size: Number(row.size || 0),
    });
  }

  if (validated.length === 0) return errorResponse('No valid files found for ZIP archive.', 400);

  const secret = await resolveSigningSecret(env, env.DB);
  const ticket = await signTicket(
    secret,
    {
      kind: 'zip',
      uid: user.id,
      archiveName: sanitizeFileName(body.archiveName || 'StrataVault-Archive.zip'),
      items: validated,
    },
    300
  );

  return jsonResponse({ ticket });
}

export async function handleFileZipStream(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const ticketParam = url.searchParams.get('ticket') || '';
  const secret = await resolveSigningSecret(env, env.DB);
  const decoded = await verifyTicket<{
    kind: string;
    uid: string;
    archiveName: string;
    items: Array<{ storageKey: string; name: string; size?: number }>;
  }>(secret, ticketParam);

  if (!decoded || decoded.kind !== 'zip' || !isValidId(decoded.uid) || !Array.isArray(decoded.items)) {
    return errorResponse('Invalid or expired ZIP download ticket.', 401);
  }

  return generateBoundedZipResponse(
    env,
    decoded.archiveName,
    decoded.items.map((item) => ({
      ownerId: decoded.uid,
      storageKey: item.storageKey,
      name: item.name,
      size: item.size,
    }))
  );
}

export async function handleRenameFileMeta(request: Request, env: WorkerEnv, storageKey: string): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  if (!isValidId(storageKey)) return errorResponse('Invalid storageKey.', 400);

  const file = await env.DB
    .prepare('SELECT * FROM files WHERE storage_key = ? AND owner_id = ?')
    .bind(storageKey, user.id)
    .first<DbFileRow>();
  if (!file) return errorResponse('File not found or access denied.', 404);

  let body: { fileName?: string; category?: string };
  try {
    body = (await request.json()) as { fileName?: string; category?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const nextName =
    typeof body.fileName === 'string' && body.fileName.trim()
      ? sanitizeFileName(body.fileName, 255)
      : file.name;
  const nextExt = getExtension(nextName);
  const nextCat =
    body.category && VALID_CATEGORIES.has(body.category as FileCategoryType)
      ? body.category
      : classifyCategory(nextName, file.mime_type);
  const nowIso = new Date().toISOString();

  await env.DB
    .prepare('UPDATE files SET name = ?, extension = ?, category = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
    .bind(nextName, nextExt, nextCat, nowIso, file.id, user.id)
    .run();

  return jsonResponse({ updated: true, name: nextName, extension: nextExt, category: nextCat });
}

export async function handleTouchFile(request: Request, env: WorkerEnv, fileId: string): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  if (!isValidId(fileId)) return errorResponse('Invalid file ID.', 400);
  const nowIso = new Date().toISOString();
  await env.DB
    .prepare('UPDATE files SET last_accessed_at = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
    .bind(nowIso, nowIso, fileId, user.id)
    .run();
  return jsonResponse({ updated: true });
}

export async function handleBulkMoveFiles(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  let body: { fileIds?: string[]; targetFolderId?: string };
  try {
    body = (await request.json()) as { fileIds?: string[]; targetFolderId?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const fileIds = Array.isArray(body.fileIds) ? body.fileIds.filter((id) => isValidId(id)) : [];
  const targetFolderId = typeof body.targetFolderId === 'string' && body.targetFolderId ? body.targetFolderId : 'root';
  if (fileIds.length === 0 || fileIds.length > 200) return errorResponse('Select 1–200 files.', 400);

  if (targetFolderId !== 'root') {
    const fld = await env.DB
      .prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ?')
      .bind(targetFolderId, user.id)
      .first<{ id: string }>();
    if (!fld) return errorResponse('Destination folder not found.', 404);
  }

  const nowIso = new Date().toISOString();
  for (const id of fileIds) {
    await env.DB
      .prepare('UPDATE files SET folder_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
      .bind(targetFolderId, nowIso, id, user.id)
      .run();
  }
  return jsonResponse({ updatedCount: fileIds.length });
}

export async function handleBulkCopyFiles(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  let body: { fileIds?: string[]; targetFolderId?: string };
  try {
    body = (await request.json()) as { fileIds?: string[]; targetFolderId?: string };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const fileIds = Array.isArray(body.fileIds) ? body.fileIds.filter((id) => isValidId(id)) : [];
  const targetFolderId = typeof body.targetFolderId === 'string' && body.targetFolderId ? body.targetFolderId : 'root';
  if (fileIds.length === 0 || fileIds.length > 100) return errorResponse('Select 1–100 files.', 400);

  if (targetFolderId !== 'root') {
    const fld = await env.DB
      .prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ?')
      .bind(targetFolderId, user.id)
      .first<{ id: string }>();
    if (!fld) return errorResponse('Destination folder not found.', 404);
  }

  const sources: DbFileRow[] = [];
  let requiredBytes = 0;
  for (const id of fileIds) {
    const row = await env.DB
      .prepare('SELECT * FROM files WHERE id = ? AND owner_id = ?')
      .bind(id, user.id)
      .first<DbFileRow>();
    if (!row) return errorResponse('Access denied to one or more files.', 403);
    sources.push(row);
    requiredBytes += Number(row.size || 0);
  }

  const quota = await getStorageUsageSnapshot(env.DB, env);
  if (requiredBytes > quota.remainingBytes) {
    return errorResponse('Storage quota exceeded (9 GB free-tier limit).', 413, {
      code: 'QUOTA_EXCEEDED',
      remainingBytes: quota.remainingBytes,
    });
  }

  const nowIso = new Date().toISOString();
  const createdIds: string[] = [];

  for (const src of sources) {
    const obj = await env.VAULT_BUCKET.get(buildR2Key(user.id, src.storage_key));
    if (!obj) continue;
    const newStorageKey = generateId('blob');
    const newFileId = generateId('fil');
    const copyName = src.folder_id === targetFolderId ? `Copy of ${src.name}` : src.name;
    const safeName = sanitizeFileName(copyName, 255);

    await env.VAULT_BUCKET.put(buildR2Key(user.id, newStorageKey), await obj.arrayBuffer(), {
      httpMetadata: { contentType: src.mime_type },
    });

    await env.DB
      .prepare(
        `INSERT INTO files (
          id, owner_id, folder_id, name, extension, mime_type, category, size, storage_key,
          is_favorite, is_shared, share_token, description, publication_status, password_protected,
          allow_download, published_at, last_accessed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '', '', 'private', 0, 1, '', ?, ?, ?)`
      )
      .bind(
        newFileId,
        user.id,
        targetFolderId,
        safeName,
        getExtension(safeName),
        src.mime_type,
        classifyCategory(safeName, src.mime_type),
        src.size,
        newStorageKey,
        nowIso,
        nowIso,
        nowIso
      )
      .run();
    createdIds.push(newFileId);
  }

  return jsonResponse({ copiedCount: createdIds.length, createdIds }, 201);
}

export async function handleBulkFavoriteFiles(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  let body: { fileIds?: string[]; isFavorite?: boolean };
  try {
    body = (await request.json()) as { fileIds?: string[]; isFavorite?: boolean };
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const fileIds = Array.isArray(body.fileIds) ? body.fileIds.filter((id) => isValidId(id)) : [];
  const favVal = body.isFavorite ? 1 : 0;
  const nowIso = new Date().toISOString();

  for (const id of fileIds) {
    await env.DB
      .prepare('UPDATE files SET is_favorite = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
      .bind(favVal, nowIso, id, user.id)
      .run();
  }
  return jsonResponse({ updatedCount: fileIds.length });
}

export async function handleDeleteFileByStorageKey(
  request: Request,
  env: WorkerEnv,
  storageKey: string
): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  if (!isValidId(storageKey)) return errorResponse('Invalid storageKey.', 400);

  const file = await env.DB
    .prepare('SELECT id, owner_id, share_token FROM files WHERE storage_key = ?')
    .bind(storageKey)
    .first<{ id: string; owner_id: string; share_token: string }>();

  if (!file) return jsonResponse({ deleted: true });
  if (file.owner_id !== user.id) return errorResponse('Access denied.', 403);

  await env.VAULT_BUCKET.delete(buildR2Key(user.id, storageKey)).catch(() => undefined);
  if (file.share_token) {
    await env.DB.prepare('DELETE FROM shares WHERE share_token = ? AND owner_id = ?').bind(file.share_token, user.id).run().catch(() => undefined);
  }
  await env.DB.prepare('DELETE FROM files WHERE id = ? AND owner_id = ?').bind(file.id, user.id).run();

  return jsonResponse({ deleted: true });
}

export async function handlePurgeUserVault(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  const files = await env.DB
    .prepare('SELECT storage_key FROM files WHERE owner_id = ?')
    .bind(user.id)
    .all<{ storage_key: string }>();
  const r2Keys = (files.results || []).map((f) => buildR2Key(user.id, f.storage_key));
  for (let i = 0; i < r2Keys.length; i += 100) {
    await env.VAULT_BUCKET.delete(r2Keys.slice(i, i + 100)).catch(() => undefined);
  }

  await env.DB.prepare('DELETE FROM shares WHERE owner_id = ?').bind(user.id).run();
  await env.DB.prepare('DELETE FROM files WHERE owner_id = ?').bind(user.id).run();
  await env.DB.prepare('DELETE FROM folders WHERE owner_id = ?').bind(user.id).run();

  return jsonResponse({ purged: true });
}

// =========================================================================
// SHARES & PUBLIC SHARE LINKS (/s/:shareToken)
// =========================================================================

export async function handleUpsertShare(request: Request, env: WorkerEnv): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  let body: {
    shareToken?: string;
    resourceType?: 'file' | 'folder' | 'collection';
    resourceId?: string;
    title?: string;
    permission?: 'view' | 'download';
    enabled?: boolean;
    expiresAt?: string;
    items?: Array<{
      fileId: string;
      storageKey: string;
      name: string;
      mimeType: string;
      size: number;
      extension: string;
      category: string;
    }>;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const shareToken = body.shareToken && isValidId(body.shareToken) && body.shareToken.length >= 6
    ? body.shareToken
    : generateId('shr');

  if (!isValidId(body.resourceId)) return errorResponse('Invalid resourceId.', 400);
  if (body.resourceType !== 'file' && body.resourceType !== 'folder' && body.resourceType !== 'collection') {
    return errorResponse('Invalid resourceType.', 400);
  }
  if (body.permission !== 'view' && body.permission !== 'download') {
    return errorResponse('Invalid share permission.', 400);
  }
  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 200) {
    return errorResponse('Share must include 1–200 files.', 400);
  }

  const existingShare = await env.DB
    .prepare('SELECT owner_id, created_at FROM shares WHERE share_token = ?')
    .bind(shareToken)
    .first<{ owner_id: string; created_at: string }>();
  if (existingShare && existingShare.owner_id !== user.id) {
    return errorResponse('Cannot modify another user share link.', 403);
  }

  const verifiedItems: Array<{
    fileId: string;
    storageKey: string;
    name: string;
    mimeType: string;
    size: number;
    extension: string;
    category: string;
  }> = [];

  for (const item of body.items) {
    if (!item || !isValidId(item.fileId) || !isValidId(item.storageKey)) continue;
    const row = await env.DB
      .prepare('SELECT id, owner_id, name, mime_type, size, extension, category, storage_key FROM files WHERE id = ? AND storage_key = ?')
      .bind(item.fileId, item.storageKey)
      .first<DbFileRow>();
    if (!row || row.owner_id !== user.id) {
      return errorResponse('Cannot share files you do not own.', 403);
    }
    verifiedItems.push({
      fileId: row.id,
      storageKey: row.storage_key,
      name: sanitizeFileName(item.name || row.name),
      mimeType: row.mime_type,
      size: Number(row.size),
      extension: row.extension,
      category: row.category,
    });
  }

  if (verifiedItems.length === 0) {
    return errorResponse('No valid owned files found to share.', 400);
  }

  const nowIso = new Date().toISOString();
  const title = sanitizeFileName(body.title || 'Shared Files');
  const enabledInt = body.enabled ? 1 : 0;
  const expiresAt = typeof body.expiresAt === 'string' ? body.expiresAt.slice(0, 64) : '';
  const resourceIdsJson = JSON.stringify(verifiedItems.slice(0, 50).map((i) => i.fileId));

  await env.DB
    .prepare(
      `INSERT INTO shares (
        share_token, owner_id, resource_type, resource_id, resource_ids_json,
        title, permission, enabled, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(share_token) DO UPDATE SET
        resource_ids_json = excluded.resource_ids_json,
        title = excluded.title,
        permission = excluded.permission,
        enabled = excluded.enabled,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at`
    )
    .bind(
      shareToken,
      user.id,
      body.resourceType,
      body.resourceId,
      resourceIdsJson,
      title,
      body.permission,
      enabledInt,
      expiresAt,
      existingShare?.created_at || nowIso,
      nowIso
    )
    .run();

  await env.DB.prepare('DELETE FROM share_items WHERE share_token = ?').bind(shareToken).run();
  for (const it of verifiedItems) {
    await env.DB
      .prepare(
        `INSERT INTO share_items (id, share_token, file_id, storage_key, name, mime_type, size, extension, category)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(generateId('shi'), shareToken, it.fileId, it.storageKey, it.name, it.mimeType, it.size, it.extension, it.category)
      .run();
  }

  if (body.resourceType === 'file') {
    await env.DB
      .prepare('UPDATE files SET is_shared = ?, share_token = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
      .bind(enabledInt, shareToken, nowIso, body.resourceId, user.id)
      .run();
  } else if (body.resourceType === 'folder') {
    await env.DB
      .prepare('UPDATE folders SET is_shared = ?, share_token = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
      .bind(enabledInt, shareToken, nowIso, body.resourceId, user.id)
      .run();
  }

  return jsonResponse({ saved: true, shareToken });
}

export async function handleDeleteShare(request: Request, env: WorkerEnv, shareToken: string): Promise<Response> {
  const check = await requireAuthenticatedMutation(request, env);
  if ('error' in check) return check.error;
  const { user } = check.auth;

  if (!isValidId(shareToken)) return errorResponse('Invalid shareToken.', 400);

  const share = await env.DB
    .prepare('SELECT * FROM shares WHERE share_token = ?')
    .bind(shareToken)
    .first<DbShareRow>();
  if (!share) return jsonResponse({ deleted: true });
  if (share.owner_id !== user.id) return errorResponse('Access denied.', 403);

  const nowIso = new Date().toISOString();
  await env.DB.prepare('DELETE FROM shares WHERE share_token = ?').bind(shareToken).run();
  if (share.resource_type === 'file') {
    await env.DB
      .prepare("UPDATE files SET is_shared = 0, share_token = '', updated_at = ? WHERE id = ? AND owner_id = ?")
      .bind(nowIso, share.resource_id, user.id)
      .run();
  } else if (share.resource_type === 'folder') {
    await env.DB
      .prepare("UPDATE folders SET is_shared = 0, share_token = '', updated_at = ? WHERE id = ? AND owner_id = ?")
      .bind(nowIso, share.resource_id, user.id)
      .run();
  }

  return jsonResponse({ deleted: true });
}

export async function handleGetPublicShare(env: WorkerEnv, shareToken: string): Promise<Response> {
  if (!isValidId(shareToken)) return errorResponse('Share link not found.', 404);
  const share = await env.DB
    .prepare('SELECT * FROM shares WHERE share_token = ?')
    .bind(shareToken)
    .first<DbShareRow>();

  if (!share || !share.enabled) {
    return errorResponse('This share link has been disabled or does not exist.', 404);
  }
  if (isShareExpired(share.expires_at)) {
    return errorResponse('This share link has expired.', 410);
  }

  const itemsRes = await env.DB
    .prepare('SELECT file_id, storage_key, name, mime_type, size, extension, category FROM share_items WHERE share_token = ?')
    .bind(shareToken)
    .all<DbShareItemRow>();

  return jsonResponse({
    shareToken: share.share_token,
    resourceType: share.resource_type,
    title: share.title,
    permission: share.permission,
    expiresAt: share.expires_at,
    updatedAt: share.updated_at,
    items: (itemsRes.results || []).map((it) => ({
      fileId: it.file_id,
      storageKey: it.storage_key,
      name: it.name,
      mimeType: it.mime_type,
      size: Number(it.size),
      extension: it.extension,
      category: it.category,
    })),
  });
}

export async function handlePublicShareFileStream(
  request: Request,
  env: WorkerEnv,
  shareToken: string,
  storageKey: string
): Promise<Response> {
  if (!isValidId(shareToken) || !isValidId(storageKey)) {
    return errorResponse('Shared file not found.', 404);
  }
  const share = await env.DB
    .prepare('SELECT * FROM shares WHERE share_token = ?')
    .bind(shareToken)
    .first<DbShareRow>();

  if (!share || !share.enabled) {
    return errorResponse('Share link is unavailable or disabled.', 404);
  }
  if (isShareExpired(share.expires_at)) {
    return errorResponse('Share link has expired.', 410);
  }

  const url = new URL(request.url);
  const asAttachment = url.searchParams.get('download') === '1';
  if (asAttachment && share.permission !== 'download') {
    return errorResponse('Downloads are disabled for this view-only share link.', 403);
  }

  const item = await env.DB
    .prepare('SELECT storage_key, name, mime_type FROM share_items WHERE share_token = ? AND storage_key = ?')
    .bind(shareToken, storageKey)
    .first<{ storage_key: string; name: string; mime_type: string }>();

  if (!item) return errorResponse('File is not part of this share.', 404);

  return streamR2ObjectWithRange(
    request,
    env,
    buildR2Key(share.owner_id, item.storage_key),
    item.name,
    item.mime_type,
    asAttachment
  );
}

export async function handlePublicShareZip(env: WorkerEnv, shareToken: string): Promise<Response> {
  if (!isValidId(shareToken)) return errorResponse('Share link not found.', 404);
  const share = await env.DB
    .prepare('SELECT * FROM shares WHERE share_token = ?')
    .bind(shareToken)
    .first<DbShareRow>();

  if (!share || !share.enabled) {
    return errorResponse('Share link is unavailable or disabled.', 404);
  }
  if (isShareExpired(share.expires_at)) {
    return errorResponse('Share link has expired.', 410);
  }
  if (share.permission !== 'download') {
    return errorResponse('Downloads are disabled for this view-only share link.', 403);
  }

  const itemsRes = await env.DB
    .prepare('SELECT storage_key, name, size FROM share_items WHERE share_token = ?')
    .bind(shareToken)
    .all<{ storage_key: string; name: string; size: number }>();

  return generateBoundedZipResponse(
    env,
    share.title || 'Shared-Archive.zip',
    (itemsRes.results || []).map((it) => ({
      ownerId: share.owner_id,
      storageKey: it.storage_key,
      name: it.name,
      size: Number(it.size || 0),
    }))
  );
}

// Re-export optional auth check helper
export { authenticateSession };
