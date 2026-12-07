import { sha256Hex, verifySecretHash } from "./auth.js";
import type { SqlAdapter } from "./sql.js";
import type { WorkspaceListItem } from "./types.js";

/**
 * Isolated per-user private namespace engine (1 NamespaceDO per user space).
 * Stores ONLY workspaces belonging to this namespace — zero global workspace table.
 */
export class NamespaceEngine {
  constructor(private readonly sql: SqlAdapter) {
    this.ensureSchema();
  }

  private ensureSchema(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS ns_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workspaces (
        workspace_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        root_question TEXT NOT NULL,
        rev INTEGER NOT NULL DEFAULT 0,
        open_frontier_count INTEGER NOT NULL DEFAULT 0,
        pruned_count INTEGER NOT NULL DEFAULT 0,
        concluded INTEGER NOT NULL DEFAULT 0,
        open_blocking_steers INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  private getMeta(key: string): string | null {
    const rows = this.sql.exec("SELECT value FROM ns_meta WHERE key = ?", key);
    return rows.length > 0 ? String(rows[0].value) : null;
  }

  private setMeta(key: string, value: string): void {
    this.sql.exec(
      "INSERT INTO ns_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value
    );
  }

  isInitialized(): boolean {
    return this.getMeta("secret_hash") !== null;
  }

  async init(namespaceId: string, secret: string): Promise<void> {
    if (this.isInitialized()) {
      throw new Error("Namespace already initialized");
    }
    const hash = await sha256Hex(secret);
    this.setMeta("namespace_id", namespaceId);
    this.setMeta("secret_hash", hash);
    this.setMeta("created_at", String(Date.now()));
  }

  async verify(secret: string): Promise<boolean> {
    const expected = this.getMeta("secret_hash");
    if (!expected) return false;
    return verifySecretHash(secret, expected);
  }

  registerWorkspace(
    workspaceId: string,
    title: string,
    rootQuestion: string,
    now = Date.now()
  ): WorkspaceListItem {
    this.sql.exec(
      `INSERT INTO workspaces
        (workspace_id, title, root_question, rev, open_frontier_count, pruned_count, concluded, open_blocking_steers, created_at, updated_at)
       VALUES (?, ?, ?, 0, 0, 0, 0, 0, ?, ?)`,
      workspaceId,
      title,
      rootQuestion,
      now,
      now
    );
    return {
      workspaceId,
      title,
      rootQuestion,
      rev: 0,
      openFrontierCount: 0,
      prunedCount: 0,
      concluded: false,
      openBlockingSteers: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  hasWorkspace(workspaceId: string): boolean {
    const rows = this.sql.exec(
      "SELECT 1 AS ok FROM workspaces WHERE workspace_id = ?",
      workspaceId
    );
    return rows.length > 0;
  }

  updateWorkspaceSummary(
    workspaceId: string,
    patch: {
      title?: string;
      rev: number;
      openFrontierCount: number;
      prunedCount: number;
      concluded: boolean;
      openBlockingSteers: number;
      updatedAt: number;
    }
  ): void {
    if (patch.title !== undefined) {
      this.sql.exec(
        `UPDATE workspaces
         SET title = ?, rev = ?, open_frontier_count = ?, pruned_count = ?, concluded = ?, open_blocking_steers = ?, updated_at = ?
         WHERE workspace_id = ?`,
        patch.title,
        patch.rev,
        patch.openFrontierCount,
        patch.prunedCount,
        patch.concluded ? 1 : 0,
        patch.openBlockingSteers,
        patch.updatedAt,
        workspaceId
      );
    } else {
      this.sql.exec(
        `UPDATE workspaces
         SET rev = ?, open_frontier_count = ?, pruned_count = ?, concluded = ?, open_blocking_steers = ?, updated_at = ?
         WHERE workspace_id = ?`,
        patch.rev,
        patch.openFrontierCount,
        patch.prunedCount,
        patch.concluded ? 1 : 0,
        patch.openBlockingSteers,
        patch.updatedAt,
        workspaceId
      );
    }
  }

  removeWorkspace(workspaceId: string): void {
    this.sql.exec("DELETE FROM workspaces WHERE workspace_id = ?", workspaceId);
  }

  listWorkspaces(): WorkspaceListItem[] {
    const rows = this.sql.exec(
      `SELECT workspace_id, title, root_question, rev, open_frontier_count, pruned_count, concluded, open_blocking_steers, created_at, updated_at
       FROM workspaces
       ORDER BY updated_at DESC`
    );
    return rows.map(r => ({
      workspaceId: String(r.workspace_id),
      title: String(r.title),
      rootQuestion: String(r.root_question),
      rev: Number(r.rev),
      openFrontierCount: Number(r.open_frontier_count),
      prunedCount: Number(r.pruned_count),
      concluded: Number(r.concluded) === 1,
      openBlockingSteers: Number(r.open_blocking_steers),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }));
  }
}
