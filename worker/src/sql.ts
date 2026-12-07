/**
 * Thin synchronous SQL adapter unifying Cloudflare Durable Object SQLite
 * (`ctx.storage.sql`) and Node.js built-in `node:sqlite` (`DatabaseSync`).
 */

export type SqlParam = string | number | null | Uint8Array;
export type SqlRow = Record<string, unknown>;

export interface SqlAdapter {
  exec(sql: string, ...params: SqlParam[]): SqlRow[];
}

export class CloudflareSqlAdapter implements SqlAdapter {
  constructor(private readonly sql: SqlStorage) {}

  exec(query: string, ...params: SqlParam[]): SqlRow[] {
    const cursor = this.sql.exec(query, ...params);
    return cursor.toArray() as SqlRow[];
  }
}
