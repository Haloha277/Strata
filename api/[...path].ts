import process from 'node:process';
import { handleApiRequest } from '../worker/app';
import { resolveGoogleRedirectUri } from '../worker/auth';
import { createD1HttpDatabase } from '../worker/d1Http';
import type { D1DatabaseLike, WorkerEnv } from '../worker/types';
import { errorResponse, jsonResponse } from '../worker/utils';

const DEFAULT_D1_DATABASE_ID = 'c6ca4521-f1e0-42b7-a50e-cb4a75222852';

const unconfiguredDb: D1DatabaseLike = {
  prepare() {
    throw new Error('Cloudflare D1 is not configured.');
  },
  async batch() {
    throw new Error('Cloudflare D1 is not configured.');
  },
  async exec() {
    throw new Error('Cloudflare D1 is not configured.');
  },
};

function buildVercelEnv(db: D1DatabaseLike): WorkerEnv {
  return {
    DB: db,
    SESSION_SECRET: process.env.SESSION_SECRET || process.env.TICKET_SECRET,
    STORAGE_LIMIT_BYTES: process.env.STORAGE_LIMIT_BYTES || String(400 * 1024 * 1024),
    MAX_FILE_SIZE_BYTES: process.env.MAX_FILE_SIZE_BYTES || String(10 * 1024 * 1024),
    MAX_DIRECT_UPLOAD_BYTES: process.env.MAX_DIRECT_UPLOAD_BYTES || String(3 * 1024 * 1024),
    APP_URL: process.env.APP_URL,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  };
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || '';
    const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() || '';
    const databaseId = process.env.CLOUDFLARE_D1_DATABASE_ID?.trim() || DEFAULT_D1_DATABASE_ID;
    const hasD1Rest = Boolean(accountId && apiToken && databaseId);

    const baseEnv = buildVercelEnv(
      hasD1Rest
        ? createD1HttpDatabase({ accountId, databaseId, apiToken })
        : unconfiguredDb
    );

    if (path === '/api/auth/google/url') {
      const callbackUrl = resolveGoogleRedirectUri(request, baseEnv);
      if (!baseEnv.GOOGLE_CLIENT_ID?.trim() || !baseEnv.GOOGLE_CLIENT_SECRET?.trim()) {
        return errorResponse(
          'Google Sign-In is not configured yet on Vercel. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel Environment Variables.',
          503,
          { code: 'GOOGLE_OAUTH_NOT_CONFIGURED', callbackUrl }
        );
      }
      if (!hasD1Rest) {
        return errorResponse(
          'Cloudflare D1 is not connected on Vercel yet. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel Environment Variables, or deploy to Cloudflare Pages.',
          503,
          { code: 'VERCEL_D1_NOT_CONFIGURED', callbackUrl }
        );
      }
    }

    if (!hasD1Rest) {
      if (path === '/api/health') {
        const missing: string[] = [];
        if (!accountId) missing.push('CLOUDFLARE_ACCOUNT_ID');
        if (!apiToken) missing.push('CLOUDFLARE_API_TOKEN');
        return jsonResponse(
          {
            status: 'misconfigured',
            runtime: 'vercel-d1-rest',
            missing,
            message: 'Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel Environment Variables, or deploy via Cloudflare Pages for native D1 binding.',
          },
          503
        );
      }

      return errorResponse(
        'Cloudflare D1 is not connected on Vercel yet. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel Environment Variables, or deploy to Cloudflare Pages.',
        503,
        { code: 'VERCEL_D1_NOT_CONFIGURED' }
      );
    }

    return handleApiRequest(request, baseEnv);
  },
};
