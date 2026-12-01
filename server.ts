import crypto from 'crypto';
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
  R2BucketLike,
  R2MultipartUploadLike,
  R2ObjectMetaLike,
  R2ObjectWithBodyLike,
  R2UploadedPartLike,
  WorkerEnv,
} from './worker/types';

dotenv.config();

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

const PORT = 3000;
const VAULT_ROOT = path.resolve(process.cwd(), 'storage_vault');
const R2_OBJECTS_ROOT = path.resolve(VAULT_ROOT, 'r2_objects');
const R2_MULTIPART_ROOT = path.resolve(VAULT_ROOT, 'r2_multipart');
const LOCAL_D1_PATH = path.resolve(VAULT_ROOT, 'local_d1.sqlite');
const MIGRATIONS_SQL_PATH = path.resolve(process.cwd(), 'migrations', '0001_init.sql');

fs.mkdirSync(VAULT_ROOT, { recursive: true });
fs.mkdirSync(R2_OBJECTS_ROOT, { recursive: true });
fs.mkdirSync(R2_MULTIPART_ROOT, { recursive: true });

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

function safeResolveUnder(rootDir: string, key: string): string {
  const cleaned = key.replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
    throw new Error('Invalid R2 object key');
  }
  const resolved = path.resolve(rootDir, cleaned);
  if (!resolved.startsWith(rootDir + path.sep)) {
    throw new Error('R2 object key path confinement violation');
  }
  return resolved;
}

function readR2SidecarMeta(objectPath: string): { contentType?: string } {
  const metaPath = `${objectPath}.meta.json`;
  if (!fs.existsSync(metaPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as { contentType?: string };
  } catch {
    return {};
  }
}

async function toBuffer(
  value: ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array> | string | Blob | null
): Promise<Buffer> {
  if (value === null) return Buffer.alloc(0);
  if (typeof value === 'string') return Buffer.from(value, 'utf-8');
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if ('arrayBuffer' in value && typeof value.arrayBuffer === 'function') {
    return Buffer.from(await value.arrayBuffer());
  }
  const reader = (value as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    if (chunk) chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function makeMultipartHandle(key: string, uploadId: string): R2MultipartUploadLike {
  const safeKey = key.replace(/[^a-zA-Z0-9._/-]/g, '_');
  const partDir = safeResolveUnder(R2_MULTIPART_ROOT, uploadId);

  return {
    key: safeKey,
    uploadId,
    async uploadPart(partNumber, value): Promise<R2UploadedPartLike> {
      fs.mkdirSync(partDir, { recursive: true });
      const buf = await toBuffer(value);
      const partPath = path.resolve(partDir, `part_${String(partNumber).padStart(6, '0')}`);
      fs.writeFileSync(partPath, buf);
      const etag = crypto.createHash('md5').update(buf).digest('hex');
      return { partNumber, etag };
    },
    async complete(uploadedParts): Promise<R2ObjectMetaLike> {
      const destPath = safeResolveUnder(R2_OBJECTS_ROOT, safeKey);
      fs.mkdirSync(path.dirname(destPath), { recursive: true });

      const sorted = [...uploadedParts].sort((a, b) => a.partNumber - b.partNumber);
      const outFd = fs.openSync(destPath, 'w');
      let totalSize = 0;
      try {
        for (const p of sorted) {
          const partPath = path.resolve(partDir, `part_${String(p.partNumber).padStart(6, '0')}`);
          if (!fs.existsSync(partPath)) {
            throw new Error(`Missing multipart chunk ${p.partNumber}`);
          }
          const data = fs.readFileSync(partPath);
          fs.writeSync(outFd, data);
          totalSize += data.length;
        }
      } finally {
        fs.closeSync(outFd);
      }

      const metaSrc = path.resolve(partDir, 'meta.json');
      if (fs.existsSync(metaSrc)) {
        fs.copyFileSync(metaSrc, `${destPath}.meta.json`);
      }
      fs.rmSync(partDir, { recursive: true, force: true });

      return {
        key: safeKey,
        size: totalSize,
        httpMetadata: readR2SidecarMeta(destPath),
      };
    },
    async abort(): Promise<void> {
      if (fs.existsSync(partDir)) {
        fs.rmSync(partDir, { recursive: true, force: true });
      }
    },
  };
}

const localR2: R2BucketLike = {
  async head(key: string): Promise<R2ObjectMetaLike | null> {
    const filePath = safeResolveUnder(R2_OBJECTS_ROOT, key);
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    return {
      key,
      size: stat.size,
      httpMetadata: readR2SidecarMeta(filePath),
    };
  },

  async get(key: string, options?: { range?: { offset?: number; length?: number } }): Promise<R2ObjectWithBodyLike | null> {
    const filePath = safeResolveUnder(R2_OBJECTS_ROOT, key);
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    const meta = readR2SidecarMeta(filePath);

    let start = 0;
    let end = Math.max(0, stat.size - 1);
    if (options?.range) {
      start = Math.max(0, Number(options.range.offset || 0));
      if (typeof options.range.length === 'number') {
        end = Math.min(stat.size - 1, start + Math.max(0, options.range.length) - 1);
      }
    }

    const createNodeStream = () =>
      stat.size === 0
        ? Readable.from([])
        : fs.createReadStream(filePath, { start, end });

    const body = Readable.toWeb(createNodeStream()) as unknown as ReadableStream<Uint8Array>;

    return {
      key,
      size: stat.size,
      httpMetadata: meta,
      body,
      async arrayBuffer(): Promise<ArrayBuffer> {
        if (stat.size === 0) return new ArrayBuffer(0);
        const buf = fs.readFileSync(filePath);
        const slice = options?.range ? buf.subarray(start, end + 1) : buf;
        return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
      },
    };
  },

  async put(key: string, value, options): Promise<R2ObjectMetaLike | null> {
    const filePath = safeResolveUnder(R2_OBJECTS_ROOT, key);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const buf = await toBuffer(value);
    fs.writeFileSync(filePath, buf);
    if (options?.httpMetadata) {
      fs.writeFileSync(`${filePath}.meta.json`, JSON.stringify(options.httpMetadata), 'utf-8');
    }
    return {
      key,
      size: buf.length,
      httpMetadata: options?.httpMetadata,
    };
  },

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      try {
        const filePath = safeResolveUnder(R2_OBJECTS_ROOT, k);
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        if (fs.existsSync(`${filePath}.meta.json`)) fs.unlinkSync(`${filePath}.meta.json`);
      } catch {
        // ignore missing files
      }
    }
  },

  async createMultipartUpload(key: string, options): Promise<R2MultipartUploadLike> {
    const uploadId = `mpu_${crypto.randomBytes(12).toString('hex')}`;
    const partDir = safeResolveUnder(R2_MULTIPART_ROOT, uploadId);
    fs.mkdirSync(partDir, { recursive: true });
    if (options?.httpMetadata) {
      fs.writeFileSync(path.resolve(partDir, 'meta.json'), JSON.stringify(options.httpMetadata), 'utf-8');
    }
    return makeMultipartHandle(key, uploadId);
  },

  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUploadLike {
    return makeMultipartHandle(key, uploadId);
  },
};

const localEnv: WorkerEnv = {
  DB: localD1,
  VAULT_BUCKET: localR2,
  SESSION_SECRET: process.env.SESSION_SECRET || process.env.TICKET_SECRET,
  STORAGE_LIMIT_BYTES: process.env.STORAGE_LIMIT_BYTES || String(9 * 1024 * 1024 * 1024),
  MAX_FILE_SIZE_BYTES: process.env.MAX_FILE_SIZE_BYTES || String(500 * 1024 * 1024),
  MAX_DIRECT_UPLOAD_BYTES: process.env.MAX_DIRECT_UPLOAD_BYTES || String(95 * 1024 * 1024),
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
