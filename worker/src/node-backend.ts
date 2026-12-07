import { DatabaseSync } from "node:sqlite";
import { mkdirSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { randomId } from "./auth.js";
import { NamespaceEngine } from "./namespace-engine.js";
import { dispatchHumanActionOnEngine, type RuntimeBackend } from "./router.js";
import type { SqlAdapter, SqlParam, SqlRow } from "./sql.js";
import type { ShareRedactionMode, WorkspaceSnapshot } from "./types.js";
import { WorkspaceEngine } from "./workspace-engine.js";

class NodeSqlAdapter implements SqlAdapter {
  constructor(private readonly db: DatabaseSync) {}

  exec(query: string, ...params: SqlParam[]): SqlRow[] {
    if (params.length === 0 && query.includes(";")) {
      const trimmed = query.trim();
      const statements = trimmed
        .split(";")
        .map(s => s.trim())
        .filter(Boolean);
      if (statements.length > 1) {
        for (const stmt of statements) {
          this.db.exec(stmt);
        }
        return [];
      }
    }
    const stmt = this.db.prepare(query);
    if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(query)) {
      return stmt.all(...params) as SqlRow[];
    }
    stmt.run(...params);
    return [];
  }
}

export type WorkspaceChangeListener = (wsId: string) => void;

/**
 * Node.js `node:sqlite` implementation of RuntimeBackend mirroring the exact
 * physical 1-SQLite-file-per-DO isolation of Cloudflare Durable Objects.
 * Used for `dev:local` and full end-to-end automated tests.
 */
export class NodeSqliteBackend implements RuntimeBackend {
  private readonly nsMap = new Map<string, { db: DatabaseSync; engine: NamespaceEngine }>();
  private readonly wsMap = new Map<string, { db: DatabaseSync; engine: WorkspaceEngine }>();
  private readonly listeners = new Set<WorkspaceChangeListener>();

  constructor(private readonly dataDir: string | ":memory:") {
    if (dataDir !== ":memory:") {
      mkdirSync(path.join(dataDir, "namespaces"), { recursive: true });
      mkdirSync(path.join(dataDir, "workspaces"), { recursive: true });
    }
  }

  onWorkspaceChange(fn: WorkspaceChangeListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emitChange(wsId: string): void {
    for (const fn of this.listeners) fn(wsId);
  }

  private getNs(nsId: string): NamespaceEngine {
    const existing = this.nsMap.get(nsId);
    if (existing) return existing.engine;
    const dbPath =
      this.dataDir === ":memory:"
        ? ":memory:"
        : path.join(this.dataDir, "namespaces", `${nsId}.sqlite`);
    const db = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
      db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    }
    const engine = new NamespaceEngine(new NodeSqlAdapter(db));
    this.nsMap.set(nsId, { db, engine });
    return engine;
  }

  private getWs(wsId: string): WorkspaceEngine {
    const existing = this.wsMap.get(wsId);
    if (existing) return existing.engine;
    const dbPath =
      this.dataDir === ":memory:"
        ? ":memory:"
        : path.join(this.dataDir, "workspaces", `${wsId}.sqlite`);
    const db = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
      db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    }
    const engine = new WorkspaceEngine(new NodeSqlAdapter(db));
    this.wsMap.set(wsId, { db, engine });
    return engine;
  }

  private syncSummary(nsId: string, wsId: string, engine: WorkspaceEngine) {
    this.getNs(nsId).updateWorkspaceSummary(wsId, engine.getListSummaryPatch());
    this.emitChange(wsId);
  }

  async createNamespace(nsId: string, nsSecret: string): Promise<void> {
    await this.getNs(nsId).init(nsId, nsSecret);
  }

  async verifyNamespace(nsId: string, nsSecret: string): Promise<boolean> {
    return this.getNs(nsId).verify(nsSecret);
  }

  async hasWorkspace(nsId: string, wsId: string): Promise<boolean> {
    return this.getNs(nsId).hasWorkspace(wsId);
  }

  async listWorkspaces(nsId: string) {
    return this.getNs(nsId).listWorkspaces();
  }

  async createWorkspace(nsId: string, title: string, rootQuestion: string) {
    const wsId = randomId("wm", 8);
    this.getWs(wsId).init(wsId, nsId, title, rootQuestion);
    this.getNs(nsId).registerWorkspace(wsId, title, rootQuestion);
    this.emitChange(wsId);
    return { workspaceId: wsId, rev: 0, title, rootQuestion };
  }

  async deleteWorkspace(nsId: string, wsId: string): Promise<void> {
    const entry = this.wsMap.get(wsId);
    if (entry) {
      entry.db.close();
      this.wsMap.delete(wsId);
    }
    if (this.dataDir !== ":memory:") {
      const dbPath = path.join(this.dataDir, "workspaces", `${wsId}.sqlite`);
      if (existsSync(dbPath)) rmSync(dbPath, { force: true });
    }
    this.getNs(nsId).removeWorkspace(wsId);
    this.emitChange(wsId);
  }

  async getOwnerSnapshot(
    nsId: string,
    wsId: string,
    redaction: ShareRedactionMode = "full"
  ): Promise<WorkspaceSnapshot | null> {
    if (!this.getNs(nsId).hasWorkspace(wsId)) return null;
    const engine = this.getWs(wsId);
    if (!engine.isInitialized()) return null;
    return engine.getSnapshot("human", redaction);
  }

  async getViewerSnapshot(
    wsId: string,
    viewSecret: string
  ): Promise<WorkspaceSnapshot | null> {
    const engine = this.getWs(wsId);
    if (!engine.isInitialized()) return null;
    const check = await engine.verifyViewSecret(viewSecret);
    if (!check.valid) return null;
    return engine.getSnapshot("viewer", check.mode);
  }

  async orient(nsId: string, wsId: string) {
    if (!this.getNs(nsId).hasWorkspace(wsId)) {
      throw new Error(`Workspace ${wsId} not found in namespace`);
    }
    return this.getWs(wsId).getOrientView();
  }

  async fork(nsId: string, wsId: string, expectedRev: number, question: string, options: Parameters<WorkspaceEngine["fork"]>[3], decisionId?: number) {
    if (!this.getNs(nsId).hasWorkspace(wsId)) {
      return { ok: false, error: "Workspace not found in namespace", rev: 0 };
    }
    const engine = this.getWs(wsId);
    const res = engine.fork("agent", expectedRev, question, options, decisionId);
    if (res.ok) this.syncSummary(nsId, wsId, engine);
    return res;
  }

  async choose(nsId: string, wsId: string, expectedRev: number, optionId: number, rationale?: string) {
    if (!this.getNs(nsId).hasWorkspace(wsId)) {
      return { ok: false, error: "Workspace not found in namespace", rev: 0 };
    }
    const engine = this.getWs(wsId);
    const res = engine.choose("agent", expectedRev, optionId, rationale);
    if (res.ok) this.syncSummary(nsId, wsId, engine);
    return res;
  }

  async observe(nsId: string, wsId: string, expectedRev: number, input: Parameters<WorkspaceEngine["observe"]>[2]) {
    if (!this.getNs(nsId).hasWorkspace(wsId)) {
      return { ok: false, error: "Workspace not found in namespace", rev: 0 };
    }
    const engine = this.getWs(wsId);
    const res = engine.observe("agent", expectedRev, input);
    if (res.ok) this.syncSummary(nsId, wsId, engine);
    return res;
  }

  async backtrack(nsId: string, wsId: string, expectedRev: number, input: Parameters<WorkspaceEngine["backtrack"]>[2]) {
    if (!this.getNs(nsId).hasWorkspace(wsId)) {
      return { ok: false, error: "Workspace not found in namespace", rev: 0 };
    }
    const engine = this.getWs(wsId);
    const res = engine.backtrack("agent", expectedRev, input);
    if (res.ok || res.snapshot) this.syncSummary(nsId, wsId, engine);
    return res;
  }

  async reopen(nsId: string, wsId: string, expectedRev: number, optionId: number, newEvidence: string) {
    if (!this.getNs(nsId).hasWorkspace(wsId)) {
      return { ok: false, error: "Workspace not found in namespace", rev: 0 };
    }
    const engine = this.getWs(wsId);
    const res = engine.reopen("agent", expectedRev, optionId, newEvidence);
    if (res.ok) this.syncSummary(nsId, wsId, engine);
    return res;
  }

  async conclude(nsId: string, wsId: string, expectedRev: number, summary?: string) {
    if (!this.getNs(nsId).hasWorkspace(wsId)) {
      return { ok: false, error: "Workspace not found in namespace", rev: 0 };
    }
    const engine = this.getWs(wsId);
    const res = engine.conclude("agent", expectedRev, summary);
    if (res.ok) this.syncSummary(nsId, wsId, engine);
    return res;
  }

  async resolveSteer(nsId: string, wsId: string, expectedRev: number, steerId: number, explanation?: string) {
    if (!this.getNs(nsId).hasWorkspace(wsId)) {
      return { ok: false, error: "Workspace not found in namespace", rev: 0 };
    }
    const engine = this.getWs(wsId);
    const res = engine.resolveSteer("agent", expectedRev, steerId, explanation);
    if (res.ok) this.syncSummary(nsId, wsId, engine);
    return res;
  }

  async humanAction(nsId: string, wsId: string, action: Record<string, unknown>) {
    const engine = this.getWs(wsId);
    const res = dispatchHumanActionOnEngine(engine, action);
    if (res.ok) this.syncSummary(nsId, wsId, engine);
    return res;
  }

  async enableShare(_nsId: string, wsId: string, mode: ShareRedactionMode) {
    const out = await this.getWs(wsId).enableOrRotateShare(mode);
    this.emitChange(wsId);
    return out;
  }

  async revokeShare(_nsId: string, wsId: string) {
    this.getWs(wsId).revokeShare();
    this.emitChange(wsId);
  }

  close(): void {
    for (const { db } of this.nsMap.values()) db.close();
    for (const { db } of this.wsMap.values()) db.close();
    this.nsMap.clear();
    this.wsMap.clear();
  }
}
