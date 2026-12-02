import {
  handleAuthMe,
  handleDeleteAccount,
  handleGoogleAuthUrl,
  handleGoogleCallback,
  handleGoogleClaim,
  handleLogin,
  handleLogout,
  handleRegister,
  handleUpdateAccountProfile,
  handleUpdatePreferences,
} from './auth';
import {
  handleBulkPublicationStatus,
  handleFileAnalytics,
  handleGetPublicProfile,
  handleGlobalFiles,
  handleGlobalSuggestions,
  handleMyPublications,
  handlePublicFileDetails,
  handlePublicFileStream,
  handlePublicFileUnlock,
  handlePublicFileView,
  handleReportPublicFile,
  handleSyncPublication,
  handleUpdatePublicProfile,
} from './global';
import { checkRateLimit, getStorageUsageSnapshot } from './limits';
import type { WorkerEnv } from './types';
import { errorResponse, getClientIp, jsonResponse } from './utils';
import {
  handleBulkCopyFiles,
  handleBulkFavoriteFiles,
  handleBulkMoveFiles,
  handleCopyFolderCascade,
  handleCreateFolder,
  handleDeleteFileByStorageKey,
  handleDeleteFolderCascade,
  handleDeleteShare,
  handleDirectUpload,
  handleFileStream,
  handleFileTicket,
  handleFileZipStream,
  handleGetPublicShare,
  handleGetVaultState,
  handlePublicShareFileStream,
  handlePublicShareZip,
  handlePurgeUserVault,
  handleRenameFileMeta,
  handleTouchFile,
  handleUpdateFolder,
  handleUploadCancel,
  handleUploadChunk,
  handleUploadComplete,
  handleUploadInit,
  handleUpsertShare,
  handleZipTicket,
} from './vault';

export async function handleApiRequest(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  try {
    if (path === '/api/health' && method === 'GET') {
      const quota = await getStorageUsageSnapshot(env.DB, env);
      return jsonResponse({
        status: 'ok',
        runtime: 'cloudflare-workers-compatible',
        timestamp: new Date().toISOString(),
        quota,
      });
    }

    // Global free-tier protection API rate limit (300 requests/min per client IP)
    const ip = getClientIp(request);
    const apiRl = await checkRateLimit(env.DB, `api:${ip}`, 300, 60 * 1000, 60 * 1000);
    if (!apiRl.allowed) {
      return errorResponse(
        'API rate limit exceeded. Please pause briefly and try again.',
        429,
        { retryAfterSeconds: apiRl.retryAfterSeconds },
        { 'Retry-After': String(apiRl.retryAfterSeconds) }
      );
    }

    // AUTHENTICATION & ACCOUNT
    if (path === '/api/auth/register' && method === 'POST') return handleRegister(request, env);
    if (path === '/api/auth/login' && method === 'POST') return handleLogin(request, env);
    if (path === '/api/auth/logout' && method === 'POST') return handleLogout(request, env);
    if (path === '/api/auth/me' && method === 'GET') return handleAuthMe(request, env);
    if (path === '/api/auth/google/url' && method === 'GET') return handleGoogleAuthUrl(request, env);
    if ((path === '/api/auth/google/callback' || path === '/api/auth/google/callback/') && method === 'GET') {
      return handleGoogleCallback(request, env);
    }
    if (path === '/api/auth/google/claim' && method === 'POST') return handleGoogleClaim(request, env);
    if (path === '/api/auth/profile' && method === 'PATCH') return handleUpdateAccountProfile(request, env);
    if (path === '/api/auth/preferences' && method === 'PATCH') return handleUpdatePreferences(request, env);
    if (path === '/api/auth/account' && method === 'DELETE') return handleDeleteAccount(request, env);

    // VAULT STATE & QUOTA
    if (path === '/api/vault/state' && method === 'GET') return handleGetVaultState(request, env);
    if (path === '/api/account/vault' && method === 'DELETE') return handlePurgeUserVault(request, env);

    // FOLDERS
    if (path === '/api/folders' && method === 'POST') return handleCreateFolder(request, env);
    const folderCopyMatch = /^\/api\/folders\/([^/]+)\/copy$/.exec(path);
    if (folderCopyMatch && method === 'POST') {
      return handleCopyFolderCascade(request, env, decodeURIComponent(folderCopyMatch[1]));
    }
    const folderMatch = /^\/api\/folders\/([^/]+)$/.exec(path);
    if (folderMatch) {
      const folderId = decodeURIComponent(folderMatch[1]);
      if (method === 'PATCH') return handleUpdateFolder(request, env, folderId);
      if (method === 'DELETE') return handleDeleteFolderCascade(request, env, folderId);
    }

    // UPLOADS (DIRECT + R2 MULTIPART CHUNKED)
    if (path === '/api/upload' && method === 'POST') return handleDirectUpload(request, env);
    if (path === '/api/upload/init' && method === 'POST') return handleUploadInit(request, env);
    const chunkMatch = /^\/api\/upload\/chunk\/([^/]+)$/.exec(path);
    if (chunkMatch && method === 'PUT') {
      return handleUploadChunk(request, env, decodeURIComponent(chunkMatch[1]));
    }
    const completeMatch = /^\/api\/upload\/complete\/([^/]+)$/.exec(path);
    if (completeMatch && method === 'POST') {
      return handleUploadComplete(request, env, decodeURIComponent(completeMatch[1]));
    }
    const cancelMatch = /^\/api\/upload\/cancel\/([^/]+)$/.exec(path);
    if (cancelMatch && method === 'DELETE') {
      return handleUploadCancel(request, env, decodeURIComponent(cancelMatch[1]));
    }

    // PRIVATE FILE STREAMS, ZIP & METADATA MUTATIONS
    if (path === '/api/files/ticket' && method === 'POST') return handleFileTicket(request, env);
    if (path === '/api/files/stream' && method === 'GET') return handleFileStream(request, env);
    if (path === '/api/files/zip-ticket' && method === 'POST') return handleZipTicket(request, env);
    if (path === '/api/files/zip' && method === 'GET') return handleFileZipStream(request, env);
    if (path === '/api/files/bulk-move' && method === 'POST') return handleBulkMoveFiles(request, env);
    if (path === '/api/files/bulk-copy' && method === 'POST') return handleBulkCopyFiles(request, env);
    if (path === '/api/files/bulk-favorite' && method === 'POST') return handleBulkFavoriteFiles(request, env);

    const fileMetaMatch = /^\/api\/files\/([^/]+)\/meta$/.exec(path);
    if (fileMetaMatch && method === 'PATCH') {
      return handleRenameFileMeta(request, env, decodeURIComponent(fileMetaMatch[1]));
    }
    const fileTouchMatch = /^\/api\/files\/([^/]+)\/touch$/.exec(path);
    if (fileTouchMatch && method === 'POST') {
      return handleTouchFile(request, env, decodeURIComponent(fileTouchMatch[1]));
    }
    const fileDeleteMatch = /^\/api\/files\/([^/]+)$/.exec(path);
    if (fileDeleteMatch && method === 'DELETE') {
      return handleDeleteFileByStorageKey(request, env, decodeURIComponent(fileDeleteMatch[1]));
    }

    // SHARING
    if (path === '/api/shares' && method === 'POST') return handleUpsertShare(request, env);
    const shareDeleteMatch = /^\/api\/shares\/([^/]+)$/.exec(path);
    if (shareDeleteMatch && method === 'DELETE') {
      return handleDeleteShare(request, env, decodeURIComponent(shareDeleteMatch[1]));
    }
    const pubShareZipMatch = /^\/api\/public\/share\/([^/]+)\/zip$/.exec(path);
    if (pubShareZipMatch && method === 'GET') {
      return handlePublicShareZip(env, decodeURIComponent(pubShareZipMatch[1]));
    }
    const pubShareFileMatch = /^\/api\/public\/share\/([^/]+)\/file\/([^/]+)$/.exec(path);
    if (pubShareFileMatch && method === 'GET') {
      return handlePublicShareFileStream(
        request,
        env,
        decodeURIComponent(pubShareFileMatch[1]),
        decodeURIComponent(pubShareFileMatch[2])
      );
    }
    const pubShareMatch = /^\/api\/public\/share\/([^/]+)$/.exec(path);
    if (pubShareMatch && method === 'GET') {
      return handleGetPublicShare(env, decodeURIComponent(pubShareMatch[1]));
    }

    // GLOBAL DISCOVERY & PUBLICATIONS
    if (path === '/api/publications/sync' && method === 'POST') return handleSyncPublication(request, env);
    if (path === '/api/publications/bulk-status' && method === 'POST') return handleBulkPublicationStatus(request, env);
    if (path === '/api/publications/mine' && method === 'GET') return handleMyPublications(request, env);
    const analyticsMatch = /^\/api\/publications\/([^/]+)\/analytics$/.exec(path);
    if (analyticsMatch && method === 'GET') {
      return handleFileAnalytics(request, env, decodeURIComponent(analyticsMatch[1]));
    }

    if (path === '/api/profiles/public' && method === 'PUT') return handleUpdatePublicProfile(request, env);
    const pubProfileMatch = /^\/api\/public\/profiles\/([^/]+)$/.exec(path);
    if (pubProfileMatch && method === 'GET') {
      return handleGetPublicProfile(request, env, pubProfileMatch[1]);
    }

    if (path === '/api/global/files' && method === 'GET') return handleGlobalFiles(request, env);
    if (path === '/api/global/suggestions' && method === 'GET') return handleGlobalSuggestions(request, env);

    const pubFileUnlockMatch = /^\/api\/public\/files\/([^/]+)\/unlock$/.exec(path);
    if (pubFileUnlockMatch && method === 'POST') {
      return handlePublicFileUnlock(request, env, decodeURIComponent(pubFileUnlockMatch[1]));
    }
    const pubFileViewMatch = /^\/api\/public\/files\/([^/]+)\/view$/.exec(path);
    if (pubFileViewMatch && method === 'POST') {
      return handlePublicFileView(request, env, decodeURIComponent(pubFileViewMatch[1]));
    }
    const pubFileStreamMatch = /^\/api\/public\/files\/([^/]+)\/stream$/.exec(path);
    if (pubFileStreamMatch && method === 'GET') {
      return handlePublicFileStream(request, env, decodeURIComponent(pubFileStreamMatch[1]));
    }
    const pubFileReportMatch = /^\/api\/public\/files\/([^/]+)\/report$/.exec(path);
    if (pubFileReportMatch && method === 'POST') {
      return handleReportPublicFile(request, env, decodeURIComponent(pubFileReportMatch[1]));
    }
    const pubFileDetailsMatch = /^\/api\/public\/files\/([^/]+)$/.exec(path);
    if (pubFileDetailsMatch && method === 'GET') {
      return handlePublicFileDetails(request, env, decodeURIComponent(pubFileDetailsMatch[1]));
    }

    return errorResponse('API endpoint not found.', 404);
  } catch (err) {
    console.error('Worker API error:', err);
    return errorResponse('Internal server error.', 500);
  }
}
