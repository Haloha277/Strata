import { bytesToHex } from './crypto';
import type { D1DatabaseLike, D1PreparedStatementLike } from './types';

export interface D1HttpConfig {
  accountId: string;
  databaseId: string;
  apiToken: string;
}

interface D1RestStatementResult<T = Record<string, unknown>> {
  success?: boolean;
  results?: T[];
  meta?: {
    changes?: number;
    last_row_id?: number;
  };
}

interface D1RestResponse<T = Record<string, unknown>> {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: Array<D1RestStatementResult<T>>;
}

type SerializedParam = string | number | boolean | null;

function serializeBindValue(value: unknown): { param: SerializedParam; isBinary: boolean } {
  if (value === undefined || value === null) {
    return { param: null, isBinary: false };
  }
  if (typeof value === 'boolean') {
    return { param: value ? 1 : 0, isBinary: false };
  }
  if (typeof value === 'number') {
    return { param: value, isBinary: false };
  }
  if (typeof value === 'bigint') {
    return { param: Number(value), isBinary: false };
  }
  if (typeof value === 'string') {
    return { param: value, isBinary: false };
  }
  if (value instanceof Uint8Array) {
    return { param: bytesToHex(value), isBinary: true };
  }
  if (value instanceof ArrayBuffer) {
    return { param: bytesToHex(new Uint8Array(value)), isBinary: true };
  }
  if (ArrayBuffer.isView(value)) {
    const view = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return { param: bytesToHex(view), isBinary: true };
  }
  return { param: String(value), isBinary: false };
}

/**
 * Rewrites positional `?` placeholders whose bound value is binary (BLOB) to `unhex(?)`,
 * skipping string literals, quoted identifiers, and SQL comments.
 */
export function rewriteBinaryPlaceholders(sql: string, binaryFlags: boolean[]): string {
  if (!binaryFlags.some(Boolean)) return sql;

  let out = '';
  let paramIndex = 0;
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];

    // Single-quoted string literal ('...')
    if (ch === "'") {
      let j = i + 1;
      while (j < len) {
        if (sql[j] === "'" && sql[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          j += 1;
          break;
        }
        j += 1;
      }
      out += sql.slice(i, j);
      i = j;
      continue;
    }

    // Double-quoted identifier ("...")
    if (ch === '"') {
      let j = i + 1;
      while (j < len) {
        if (sql[j] === '"' && sql[j + 1] === '"') {
          j += 2;
          continue;
        }
        if (sql[j] === '"') {
          j += 1;
          break;
        }
        j += 1;
      }
      out += sql.slice(i, j);
      i = j;
      continue;
    }

    // Line comment (-- ...)
    if (ch === '-' && sql[i + 1] === '-') {
      const nl = sql.indexOf('\n', i + 2);
      const end = nl === -1 ? len : nl + 1;
      out += sql.slice(i, end);
      i = end;
      continue;
    }

    // Block comment (/* ... */)
    if (ch === '/' && sql[i + 1] === '*') {
      const closeIdx = sql.indexOf('*/', i + 2);
      const end = closeIdx === -1 ? len : closeIdx + 2;
      out += sql.slice(i, end);
      i = end;
      continue;
    }

    if (ch === '?') {
      const isBinary = Boolean(binaryFlags[paramIndex]);
      paramIndex += 1;
      out += isBinary ? 'unhex(?)' : '?';
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

async function executeD1HttpQuery<T = Record<string, unknown>>(
  config: D1HttpConfig,
  sql: string,
  params: SerializedParam[]
): Promise<D1RestStatementResult<T>> {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
    config.accountId
  )}/d1/database/${encodeURIComponent(config.databaseId)}/query`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params.length > 0 ? { sql, params } : { sql }),
  });

  const payload = (await response.json().catch(() => null)) as D1RestResponse<T> | null;
  if (!response.ok || !payload || payload.success === false) {
    const errMsg =
      payload?.errors?.map((e) => e.message).filter(Boolean).join('; ') ||
      `Cloudflare D1 HTTP error (${response.status})`;
    throw new Error(errMsg);
  }

  const firstResult = payload.result?.[0];
  if (!firstResult || firstResult.success === false) {
    throw new Error('Cloudflare D1 query execution failed.');
  }
  return firstResult;
}

class D1HttpPreparedStatement implements D1PreparedStatementLike {
  private readonly config: D1HttpConfig;
  private readonly rawSql: string;
  private readonly params: SerializedParam[];
  private readonly binaryFlags: boolean[];

  constructor(
    config: D1HttpConfig,
    rawSql: string,
    params: SerializedParam[] = [],
    binaryFlags: boolean[] = []
  ) {
    this.config = config;
    this.rawSql = rawSql;
    this.params = params;
    this.binaryFlags = binaryFlags;
  }

  bind(...values: unknown[]): D1PreparedStatementLike {
    const serialized = values.map(serializeBindValue);
    return new D1HttpPreparedStatement(
      this.config,
      this.rawSql,
      serialized.map((s) => s.param),
      serialized.map((s) => s.isBinary)
    );
  }

  private getCompiledSql(): string {
    return rewriteBinaryPlaceholders(this.rawSql, this.binaryFlags);
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const res = await executeD1HttpQuery<Record<string, unknown>>(
      this.config,
      this.getCompiledSql(),
      this.params
    );
    const row = res.results?.[0];
    if (!row) return null;
    if (colName) {
      return (row[colName] as T) ?? null;
    }
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }> {
    const res = await executeD1HttpQuery<T>(this.config, this.getCompiledSql(), this.params);
    return {
      results: res.results || [],
      success: Boolean(res.success ?? true),
    };
  }

  async run(): Promise<{ success: boolean; meta?: { changes?: number; last_row_id?: number } }> {
    const res = await executeD1HttpQuery(this.config, this.getCompiledSql(), this.params);
    return {
      success: Boolean(res.success ?? true),
      meta: {
        changes: Number(res.meta?.changes || 0),
        last_row_id: Number(res.meta?.last_row_id || 0),
      },
    };
  }
}

export function createD1HttpDatabase(config: D1HttpConfig): D1DatabaseLike {
  return {
    prepare(query: string): D1PreparedStatementLike {
      return new D1HttpPreparedStatement(config, query);
    },
    async batch<T = unknown>(statements: D1PreparedStatementLike[]) {
      const results: Array<{ results: T[]; success: boolean }> = [];
      for (const stmt of statements) {
        results.push(await stmt.all<T>());
      }
      return results;
    },
    async exec(query: string) {
      const res = await executeD1HttpQuery(config, query, []);
      return res.meta || { changes: 0 };
    },
  };
}
