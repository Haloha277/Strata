import dotenv from 'dotenv';
import express, { type Request as ExpressRequest, type Response as ExpressResponse } from 'express';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { Readable } from 'stream';
import { createServer as createViteServer } from 'vite';
import { handleApiRequest } from './worker/app';
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  WorkerEnv,
} from './worker/types';

dotenv.config();

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

const PORT = 3000;
const VAULT_ROOT = path.resolve(process.cwd(), 'storage_vault');
const LOCAL_D1_PATH = path.resolve(VAULT_ROOT, 'local_d1.sqlite');
const MIGRATIONS_SQL_PATH = path.resolve(process.cwd(), 'migrations', '0001_init.sql');

fs.mkdirSync(VAULT_ROOT, { recursive: true });

// Initialize local SQLite database with Cloudflare D1 migration SQL
const sqlite = new DatabaseSync(LOCAL_D1_PATH);
sqlite.exec('PRAGMA journal_mode = WAL;');
sqlite.exec('PRAGMA foreign_keys = ON;');
if (fs.existsSync(MIGRATIONS_SQL_PATH)) {
  const initSql = fs.readFileSync(MIGRATIONS_SQL_PATH, 'utf-8');
  sqlite.exec(initSql);
}

function normalizeSqlArg(v: unknown): string | number | bigint | Uint8Array | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint' || v instanceof Uint8Array) {
    return v;
  }
  return String(v);
}

class LocalD1PreparedStatement implements D1PreparedStatementLike {
  private readonly query: string;
  private readonly params: Array<string | number | bigint | Uint8Array | null>;

  constructor(query: string, params: Array<string | number | bigint | Uint8Array | null> = []) {
    this.query = query;
    this.params = params;
  }

  bind(...values: unknown[]): D1PreparedStatementLike {
    return new LocalD1PreparedStatement(this.query, values.map(normalizeSqlArg));
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = sqlite.prepare(this.query);
    const row = stmt.get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) {
      return (row[colName] as T) ?? null;
    }
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }> {
    const stmt = sqlite.prepare(this.query);
    const results = stmt.all(...this.params) as T[];
    return { results, success: true };
  }

  async run(): Promise<{ success: boolean; meta?: { changes?: number; last_row_id?: number } }> {
    const stmt = sqlite.prepare(this.query);
    const info = stmt.run(...this.params);
    return {
      success: true,
      meta: {
        changes: Number(info.changes || 0),
        last_row_id: Number(info.lastInsertRowid || 0),
      },
    };
  }
}

const localD1: D1DatabaseLike = {
  prepare(query: string): D1PreparedStatementLike {
    return new LocalD1PreparedStatement(query);
  },
  async batch<T = unknown>(statements: D1PreparedStatementLike[]) {
    sqlite.exec('BEGIN');
    try {
      const results: Array<{ results: T[]; success: boolean }> = [];
      for (const s of statements) {
        results.push(await s.all<T>());
      }
      sqlite.exec('COMMIT');
      return results;
    } catch (err) {
      sqlite.exec('ROLLBACK');
      throw err;
    }
  },
  async exec(query: string) {
    sqlite.exec(query);
    return { count: 0, duration: 0 };
  },
};

const localEnv: WorkerEnv = {
  DB: localD1,
  SESSION_SECRET: process.env.SESSION_SECRET || process.env.TICKET_SECRET,
  STORAGE_LIMIT_BYTES: process.env.STORAGE_LIMIT_BYTES || String(400 * 1024 * 1024),
  MAX_FILE_SIZE_BYTES: process.env.MAX_FILE_SIZE_BYTES || String(10 * 1024 * 1024),
  MAX_DIRECT_UPLOAD_BYTES: process.env.MAX_DIRECT_UPLOAD_BYTES || String(10 * 1024 * 1024),
  APP_URL: process.env.APP_URL,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
};

async function bridgeExpressToWorker(req: ExpressRequest, res: ExpressResponse): Promise<void> {
  try {
    const protocol = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'http';
    const host = req.headers.host || `127.0.0.1:${PORT}`;
    const fullUrl = `${protocol}://${host}${req.originalUrl}`;

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      } else {
        headers.set(k, v);
      }
    }

    const method = req.method.toUpperCase();
    const hasBody = method !== 'GET' && method !== 'HEAD';

    const requestInit: RequestInit & { duplex?: 'half' } = {
      method,
      headers,
    };
    if (hasBody) {
      requestInit.body = Readable.toWeb(req) as unknown as BodyInit;
      requestInit.duplex = 'half';
    }

    const webRequest = new Request(fullUrl, requestInit);
    const webResponse = await handleApiRequest(webRequest, localEnv);

    res.status(webResponse.status);

    const setCookies =
      typeof (webResponse.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie === 'function'
        ? (webResponse.headers as Headers & { getSetCookie: () => string[] }).getSetCookie()
        : [];

    webResponse.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') return;
      res.setHeader(key, value);
    });
    if (setCookies.length > 0) {
      res.setHeader('Set-Cookie', setCookies);
    }

    if (!webResponse.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(webResponse.body as unknown as import('stream/web').ReadableStream);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    console.error('Local Worker bridge error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Local API adapter failed.' });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');

  // Route all /api/* traffic through the exact same Cloudflare Workers codebase
  app.all('/api/*', (req, res) => {
    void bridgeExpressToWorker(req, res);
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
    console.log(`StrataVault local Cloudflare-compatible server running on http://localhost:${PORT}`);
  });
}

void startServer();
