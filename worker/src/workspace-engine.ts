import {
  initialLandscape,
  replayEvents,
  summarizeLandscape,
  tryApply,
  type ActorRole,
  type AssumptionStatus,
  type EventEnvelope,
  type Landscape,
  type LandscapeOp,
} from "../../core/src/ops.js";
import { randomSecret, sha256Hex, verifySecretHash } from "./auth.js";
import type { SqlAdapter } from "./sql.js";
import type {
  BacktrackInput,
  EventLogEntry,
  ForkOptionInput,
  NodeMeta,
  ObservationEntry,
  ObserveInput,
  ShareRedactionMode,
  SteerInput,
  WorkspaceSnapshot,
} from "./types.js";

export interface TransitionResponse {
  ok: boolean;
  error?: string;
  rev: number;
  revChanged?: boolean;
  decisionId?: number;
  createdOptionIds?: number[];
  createdAssumptionIds?: number[];
  snapshot?: WorkspaceSnapshot;
}

/**
 * Isolated per-exploration workspace engine (1 WorkspaceDO per exploration).
 * Backed by SQLite append-only event log + LemmaScript-verified state machine.
 */
export class WorkspaceEngine {
  private cachedState: Landscape | null = null;

  constructor(private readonly sql: SqlAdapter) {
    this.ensureSchema();
  }

  private ensureSchema(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS ws_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        rev INTEGER NOT NULL,
        role TEXT NOT NULL,
        expected_rev INTEGER NOT NULL,
        op_json TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS node_meta (
        kind TEXT NOT NULL,
        id INTEGER NOT NULL,
        title TEXT NOT NULL,
        rationale TEXT NOT NULL DEFAULT '',
        extra_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        PRIMARY KEY (kind, id)
      );
      CREATE TABLE IF NOT EXISTS observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        node_kind TEXT NOT NULL,
        node_id INTEGER NOT NULL,
        obs_type TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        visibility TEXT NOT NULL DEFAULT 'structural',
        author TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  private getMeta(key: string): string | null {
    const rows = this.sql.exec("SELECT value FROM ws_meta WHERE key = ?", key);
    return rows.length > 0 ? String(rows[0].value) : null;
  }

  private setMeta(key: string, value: string): void {
    this.sql.exec(
      "INSERT INTO ws_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value
    );
  }

  private deleteMeta(key: string): void {
    this.sql.exec("DELETE FROM ws_meta WHERE key = ?", key);
  }

  isInitialized(): boolean {
    return this.getMeta("workspace_id") !== null;
  }

  init(
    workspaceId: string,
    namespaceId: string,
    title: string,
    rootQuestion: string,
    now = Date.now()
  ): void {
    if (this.isInitialized()) {
      throw new Error("Workspace already initialized");
    }
    this.setMeta("workspace_id", workspaceId);
    this.setMeta("namespace_id", namespaceId);
    this.setMeta("title", title);
    this.setMeta("root_question", rootQuestion);
    this.setMeta("created_at", String(now));
    this.setMeta("updated_at", String(now));
    this.setMeta("share_mode", "structural_only");
    this.upsertNodeMeta("decision", 0, rootQuestion || title, "Root exploration framing", {}, now);
    this.cachedState = initialLandscape();
  }

  getNamespaceId(): string | null {
    return this.getMeta("namespace_id");
  }

  getState(): Landscape {
    if (this.cachedState) return this.cachedState;
    const rows = this.sql.exec(
      "SELECT role, expected_rev, op_json FROM events ORDER BY seq ASC"
    );
    const envelopes: EventEnvelope[] = rows.map(r => ({
      role: String(r.role) as ActorRole,
      expectedRev: Number(r.expected_rev),
      op: JSON.parse(String(r.op_json)) as LandscapeOp,
    }));
    this.cachedState = replayEvents(envelopes);
    return this.cachedState;
  }

  private upsertNodeMeta(
    kind: NodeMeta["kind"],
    id: number,
    title: string,
    rationale = "",
    extra: Record<string, unknown> = {},
    now = Date.now()
  ): void {
    this.sql.exec(
      `INSERT INTO node_meta (kind, id, title, rationale, extra_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(kind, id) DO UPDATE SET
         title = excluded.title,
         rationale = excluded.rationale,
         extra_json = excluded.extra_json`,
      kind,
      id,
      title,
      rationale,
      JSON.stringify(extra),
      now
    );
  }

  private mergeNodeExtra(
    kind: NodeMeta["kind"],
    id: number,
    patch: Record<string, unknown>
  ): void {
    const rows = this.sql.exec(
      "SELECT title, rationale, extra_json, created_at FROM node_meta WHERE kind = ? AND id = ?",
      kind,
      id
    );
    if (rows.length === 0) return;
    const prevExtra = JSON.parse(String(rows[0].extra_json)) as Record<string, unknown>;
    const merged = { ...prevExtra, ...patch };
    this.sql.exec(
      "UPDATE node_meta SET extra_json = ? WHERE kind = ? AND id = ?",
      JSON.stringify(merged),
      kind,
      id
    );
  }

  private appendObservation(
    nodeKind: "decision" | "option" | "assumption",
    nodeId: number,
    obsType: ObservationEntry["obsType"],
    summary: string,
    payload: Record<string, unknown>,
    visibility: ObservationEntry["visibility"],
    author: "human" | "agent",
    now = Date.now()
  ): number {
    this.sql.exec(
      `INSERT INTO observations (node_kind, node_id, obs_type, summary, payload_json, visibility, author, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      nodeKind,
      nodeId,
      obsType,
      summary,
      JSON.stringify(payload),
      visibility,
      author,
      now
    );
    const idRows = this.sql.exec("SELECT last_insert_rowid() AS id");
    return Number(idRows[0]?.id ?? 0);
  }

  /**
   * Apply a single verified LemmaScript transition and persist to SQLite.
   */
  applyVerified(
    role: ActorRole,
    expectedRev: number,
    op: LandscapeOp,
    note = "",
    now = Date.now()
  ): { ok: boolean; error?: string; state: Landscape } {
    return this.applyBatch(role, expectedRev, [{ op, note }], now);
  }

  /**
   * Atomically validate a sequence of transitions in memory via `tryApply`
   * before persisting any rows to SQLite.
   */
  private applyBatch(
    role: ActorRole,
    expectedRev: number,
    steps: Array<{ op: LandscapeOp; note: string; label?: string }>,
    now = Date.now()
  ): { ok: boolean; error?: string; state: Landscape } {
    const start = this.getState();
    if (expectedRev !== start.rev) {
      return {
        ok: false,
        error: `Stale revision: expected rev ${expectedRev}, current rev is ${start.rev}. Re-orient first.`,
        state: start,
      };
    }

    let sim = start;
    const accepted: Array<{
      rev: number;
      expectedRev: number;
      op: LandscapeOp;
      note: string;
    }> = [];

    for (const step of steps) {
      const res = tryApply(sim, role, sim.rev, step.op);
      if (!res.applied) {
        const msg = res.reason ?? "Rejected by verified core";
        return {
          ok: false,
          error: step.label ? `${step.label}: ${msg}` : msg,
          state: start,
        };
      }
      accepted.push({
        rev: res.state.rev,
        expectedRev: sim.rev,
        op: step.op,
        note: step.note,
      });
      sim = res.state;
    }

    for (const ev of accepted) {
      this.sql.exec(
        `INSERT INTO events (rev, role, expected_rev, op_json, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        ev.rev,
        role,
        ev.expectedRev,
        JSON.stringify(ev.op),
        ev.note,
        now
      );
    }
    if (accepted.length > 0) {
      this.setMeta("updated_at", String(now));
    }
    this.cachedState = sim;
    return { ok: true, state: sim };
  }

  // -------------------------------------------------------------------------
  // High-level Domain Operations (shared by REST UI and MCP tools)
  // -------------------------------------------------------------------------

  fork(
    role: ActorRole,
    expectedRev: number,
    question: string,
    options: ForkOptionInput[],
    decisionIdOverride?: number
  ): TransitionResponse {
    if (!options || options.length < 1) {
      return { ok: false, error: "fork requires at least 1 option", rev: this.getState().rev };
    }
    const start = this.getState();
    const openSub =
      decisionIdOverride === undefined && start.cursor.tag === "at_option";
    const targetDecisionId =
      decisionIdOverride !== undefined
        ? decisionIdOverride
        : openSub
          ? start.decisions.length
          : start.cursor.tag === "at_decision"
            ? start.cursor.decisionId
            : 0;

    const steps: Array<{ op: LandscapeOp; note: string; label?: string }> = [];
    if (openSub) {
      steps.push({ op: { tag: "open_sub_decision" }, note: question });
    }
    options.forEach((opt, i) => {
      steps.push({
        op: {
          tag: "add_option",
          decisionId: targetDecisionId,
          assumptionIds: opt.assumptionIds ?? [],
        },
        note: opt.title,
        label: `Option #${i} ("${opt.title}") rejected`,
      });
    });

    const now = Date.now();
    const res = this.applyBatch(role, expectedRev, steps, now);
    if (!res.ok) return { ok: false, error: res.error, rev: res.state.rev };

    if (openSub) {
      this.upsertNodeMeta("decision", targetDecisionId, question, "", {}, now);
    } else if (
      question.trim().length > 0 &&
      targetDecisionId === 0 &&
      !(this.getMeta("root_question") ?? "").trim()
    ) {
      this.upsertNodeMeta("decision", 0, question.trim(), "Root exploration framing", {}, now);
      this.setMeta("root_question", question.trim());
    }

    const firstOptId = start.options.length;
    const createdOptionIds: number[] = [];
    options.forEach((opt, i) => {
      const id = firstOptId + i;
      createdOptionIds.push(id);
      this.upsertNodeMeta("option", id, opt.title, opt.rationale ?? "", {}, now);
    });

    return {
      ok: true,
      rev: res.state.rev,
      revChanged: res.state.rev !== start.rev,
      decisionId: targetDecisionId,
      createdOptionIds,
      snapshot: this.getSnapshot(role, "full"),
    };
  }

  choose(
    role: ActorRole,
    expectedRev: number,
    optionId: number,
    rationale = ""
  ): TransitionResponse {
    const res = this.applyVerified(
      role,
      expectedRev,
      { tag: "choose_option", optionId },
      rationale
    );
    if (!res.ok) return { ok: false, error: res.error, rev: res.state.rev };
    if (rationale) {
      this.mergeNodeExtra("option", optionId, { chooseRationale: rationale });
    }
    return { ok: true, rev: res.state.rev, snapshot: this.getSnapshot(role, "full") };
  }

  observe(
    role: ActorRole,
    expectedRev: number,
    input: ObserveInput
  ): TransitionResponse {
    if (role === "viewer") {
      return { ok: false, error: "Viewer role is read-only", rev: this.getState().rev };
    }
    const start = this.getState();
    const adds = input.addAssumptions ?? [];
    const updates = input.updateAssumptions ?? [];

    const steps: Array<{ op: LandscapeOp; note: string }> = [
      ...adds.map(a => ({ op: { tag: "add_assumption" } as LandscapeOp, note: a.title })),
      ...updates.map(u => ({
        op: {
          tag: "set_assumption_status",
          assumptionId: u.assumptionId,
          status: u.status,
        } as LandscapeOp,
        note: u.rationale ?? `Set A${u.assumptionId} = ${u.status}`,
      })),
    ];

    const now = Date.now();
    const res = this.applyBatch(role, expectedRev, steps, now);
    if (!res.ok) return { ok: false, error: res.error, rev: res.state.rev };

    const firstAId = start.assumptions.length;
    const createdAssumptionIds: number[] = [];
    adds.forEach((a, i) => {
      const id = firstAId + i;
      createdAssumptionIds.push(id);
      this.upsertNodeMeta("assumption", id, a.title, a.rationale ?? "", {}, now);
    });
    for (const u of updates) {
      if (u.rationale) {
        this.mergeNodeExtra("assumption", u.assumptionId, {
          lastUpdateRationale: u.rationale,
          lastStatus: u.status,
        });
      }
    }

    const cur = res.state;
    const author: "human" | "agent" = role === "human" ? "human" : "agent";
    if (input.summary && input.summary.trim().length > 0) {
      const defaultKind = cur.cursor.tag === "at_option" ? "option" : "decision";
      const defaultId =
        cur.cursor.tag === "at_option" ? cur.cursor.optionId : cur.cursor.decisionId;
      this.appendObservation(
        input.nodeKind ?? defaultKind,
        input.nodeId ?? defaultId,
        input.obsType ?? "note",
        input.summary.trim(),
        input.payload ?? {},
        input.visibility ?? "structural",
        author,
        now
      );
      this.setMeta("updated_at", String(now));
    }

    return {
      ok: true,
      rev: cur.rev,
      revChanged: cur.rev !== start.rev,
      createdAssumptionIds,
      snapshot: this.getSnapshot(role, "full"),
    };
  }

  backtrack(
    role: ActorRole,
    expectedRev: number,
    input: BacktrackInput
  ): TransitionResponse {
    let cur = this.getState();
    const reason = (input.reason ?? "").trim();
    const poppedRootId =
      input.targetDepth >= 0 && input.targetDepth < cur.activePath.length
        ? cur.activePath[input.targetDepth]
        : -1;

    const btRes = this.applyVerified(
      role,
      expectedRev,
      {
        tag: "backtrack",
        targetDepth: input.targetDepth,
        disposition: input.disposition,
        hasReason: reason.length > 0,
      },
      reason
    );
    if (!btRes.ok) {
      return { ok: false, error: btRes.error, rev: cur.rev };
    }
    cur = btRes.state;
    const now = Date.now();

    if (poppedRootId >= 0 && reason.length > 0) {
      this.mergeNodeExtra("option", poppedRootId, {
        backtrackReason: reason,
        backtrackDisposition: input.disposition,
      });
    }

    if (input.learnedConstraint && input.learnedConstraint.trim().length > 0) {
      const aRes = this.applyVerified(role, cur.rev, { tag: "add_assumption" }, input.learnedConstraint, now);
      if (aRes.ok) {
        cur = aRes.state;
        const aId = cur.assumptions.length - 1;
        this.upsertNodeMeta(
          "assumption",
          aId,
          input.learnedConstraint.trim(),
          `Learned constraint from backtracking O${poppedRootId}`,
          { learnedFromOptionId: poppedRootId },
          now
        );
        const fRes = this.applyVerified(
          role,
          cur.rev,
          { tag: "set_assumption_status", assumptionId: aId, status: "confirmed" },
          "Confirmed learned constraint",
          now
        );
        if (fRes.ok) cur = fRes.state;
      }
    }

    if (input.pivotToOptionId !== undefined && role === "agent") {
      const pivotRes = this.applyVerified(
        role,
        cur.rev,
        { tag: "choose_option", optionId: input.pivotToOptionId },
        input.pivotRationale ?? "Pivot after backtrack",
        now
      );
      if (!pivotRes.ok) {
        return {
          ok: false,
          error: `Backtrack succeeded (now rev ${cur.rev}), but pivot to O${input.pivotToOptionId} failed: ${pivotRes.error}`,
          rev: cur.rev,
          snapshot: this.getSnapshot(role, "full"),
        };
      }
      cur = pivotRes.state;
      if (input.pivotRationale) {
        this.mergeNodeExtra("option", input.pivotToOptionId, {
          chooseRationale: input.pivotRationale,
        });
      }
    }

    return { ok: true, rev: cur.rev, snapshot: this.getSnapshot(role, "full") };
  }

  reopen(
    role: ActorRole,
    expectedRev: number,
    optionId: number,
    newEvidence: string
  ): TransitionResponse {
    const trimmed = newEvidence.trim();
    const res = this.applyVerified(
      role,
      expectedRev,
      { tag: "reopen_option", optionId, hasNewEvidence: trimmed.length > 0 },
      trimmed
    );
    if (!res.ok) return { ok: false, error: res.error, rev: res.state.rev };
    this.mergeNodeExtra("option", optionId, { reopenEvidence: trimmed });
    return { ok: true, rev: res.state.rev, snapshot: this.getSnapshot(role, "full") };
  }

  conclude(
    role: ActorRole,
    expectedRev: number,
    summary = ""
  ): TransitionResponse {
    const res = this.applyVerified(role, expectedRev, { tag: "conclude" }, summary);
    if (!res.ok) return { ok: false, error: res.error, rev: res.state.rev };
    if (summary.trim()) {
      this.setMeta("conclusion_summary", summary.trim());
    }
    return { ok: true, rev: res.state.rev, snapshot: this.getSnapshot(role, "full") };
  }

  setPin(
    role: ActorRole,
    expectedRev: number,
    optionId: number,
    pinned: boolean
  ): TransitionResponse {
    const res = this.applyVerified(
      role,
      expectedRev,
      { tag: "set_pin", optionId, pinned },
      pinned ? `Pinned O${optionId}` : `Unpinned O${optionId}`
    );
    if (!res.ok) return { ok: false, error: res.error, rev: res.state.rev };
    return { ok: true, rev: res.state.rev, snapshot: this.getSnapshot(role, "full") };
  }

  setVeto(
    role: ActorRole,
    expectedRev: number,
    optionId: number,
    vetoed: boolean,
    reason = ""
  ): TransitionResponse {
    const res = this.applyVerified(
      role,
      expectedRev,
      { tag: "set_veto", optionId, vetoed },
      reason || (vetoed ? `Vetoed O${optionId}` : `Removed veto on O${optionId}`)
    );
    if (!res.ok) return { ok: false, error: res.error, rev: res.state.rev };
    if (reason) {
      this.mergeNodeExtra("option", optionId, { vetoReason: reason });
    }
    return { ok: true, rev: res.state.rev, snapshot: this.getSnapshot(role, "full") };
  }

  addSteer(
    role: ActorRole,
    expectedRev: number,
    input: SteerInput
  ): TransitionResponse {
    const res = this.applyVerified(
      role,
      expectedRev,
      { tag: "add_steer", kind: input.kind, targetId: input.targetId },
      input.message
    );
    if (!res.ok) return { ok: false, error: res.error, rev: res.state.rev };
    const steerId = res.state.steers.length - 1;
    this.upsertNodeMeta("steer", steerId, input.message, "", { kind: input.kind });
    return { ok: true, rev: res.state.rev, snapshot: this.getSnapshot(role, "full") };
  }

  resolveSteer(
    role: ActorRole,
    expectedRev: number,
    steerId: number,
    explanation = ""
  ): TransitionResponse {
    const res = this.applyVerified(
      role,
      expectedRev,
      { tag: "resolve_steer", steerId },
      explanation
    );
    if (!res.ok) return { ok: false, error: res.error, rev: res.state.rev };
    if (explanation) {
      this.mergeNodeExtra("steer", steerId, { resolution: explanation });
    }
    return { ok: true, rev: res.state.rev, snapshot: this.getSnapshot(role, "full") };
  }

  // -------------------------------------------------------------------------
  // Share Link Capabilities & Redaction
  // -------------------------------------------------------------------------

  async enableOrRotateShare(mode: ShareRedactionMode): Promise<{
    viewSecret: string;
    mode: ShareRedactionMode;
  }> {
    const existingHash = this.getMeta("view_secret_hash");
    const existingSecret = this.getMeta("view_secret");
    if (existingHash !== null) {
      this.setMeta("share_mode", mode);
      return { viewSecret: existingSecret ?? "", mode };
    }
    const viewSecret = randomSecret(32);
    const hash = await sha256Hex(viewSecret);
    this.setMeta("view_secret_hash", hash);
    this.setMeta("view_secret", viewSecret);
    this.setMeta("share_mode", mode);
    return { viewSecret, mode };
  }

  revokeShare(): void {
    this.deleteMeta("view_secret_hash");
    this.deleteMeta("view_secret");
  }

  async verifyViewSecret(secret: string): Promise<{
    valid: boolean;
    mode: ShareRedactionMode;
  }> {
    const expected = this.getMeta("view_secret_hash");
    if (!expected) return { valid: false, mode: "structural_only" };
    const valid = await verifySecretHash(secret, expected);
    const mode = (this.getMeta("share_mode") as ShareRedactionMode) || "structural_only";
    return { valid, mode };
  }

  // -------------------------------------------------------------------------
  // Snapshot & Agent Orient Views
  // -------------------------------------------------------------------------

  getSnapshot(
    role: ActorRole,
    redaction: ShareRedactionMode
  ): WorkspaceSnapshot {
    const state = this.getState();
    const summary = summarizeLandscape(state);

    const metaRows = this.sql.exec(
      "SELECT kind, id, title, rationale, extra_json, created_at FROM node_meta ORDER BY id ASC"
    );
    const decisionsMeta: Record<number, NodeMeta> = {};
    const optionsMeta: Record<number, NodeMeta> = {};
    const assumptionsMeta: Record<number, NodeMeta> = {};
    const steersMeta: Record<number, NodeMeta> = {};

    for (const r of metaRows) {
      const m: NodeMeta = {
        kind: String(r.kind) as NodeMeta["kind"],
        id: Number(r.id),
        title: String(r.title),
        rationale: String(r.rationale),
        extra: JSON.parse(String(r.extra_json)) as Record<string, unknown>,
        createdAt: Number(r.created_at),
      };
      if (m.kind === "decision") decisionsMeta[m.id] = m;
      else if (m.kind === "option") optionsMeta[m.id] = m;
      else if (m.kind === "assumption") assumptionsMeta[m.id] = m;
      else if (m.kind === "steer") steersMeta[m.id] = m;
    }

    const obsRows = this.sql.exec(
      "SELECT id, node_kind, node_id, obs_type, summary, payload_json, visibility, author, created_at FROM observations ORDER BY id ASC"
    );
    const observations: ObservationEntry[] = [];
    for (const r of obsRows) {
      const vis = String(r.visibility) as ObservationEntry["visibility"];
      if (redaction === "structural_only" && vis === "private") {
        continue;
      }
      observations.push({
        id: Number(r.id),
        nodeKind: String(r.node_kind) as ObservationEntry["nodeKind"],
        nodeId: Number(r.node_id),
        obsType: String(r.obs_type) as ObservationEntry["obsType"],
        summary: String(r.summary),
        payload:
          redaction === "structural_only"
            ? {}
            : (JSON.parse(String(r.payload_json)) as Record<string, unknown>),
        visibility: vis,
        author: String(r.author) as "human" | "agent",
        createdAt: Number(r.created_at),
      });
    }

    const evRows = this.sql.exec(
      "SELECT seq, rev, role, expected_rev, op_json, note, created_at FROM events ORDER BY seq ASC"
    );
    const events: EventLogEntry[] = evRows.map(r => ({
      seq: Number(r.seq),
      rev: Number(r.rev),
      role: String(r.role) as ActorRole,
      expectedRev: Number(r.expected_rev),
      op: JSON.parse(String(r.op_json)) as LandscapeOp,
      note: redaction === "structural_only" ? "" : String(r.note),
      createdAt: Number(r.created_at),
    }));

    return {
      workspaceId: this.getMeta("workspace_id") ?? "",
      title: this.getMeta("title") ?? "Untitled Exploration",
      rootQuestion: this.getMeta("root_question") ?? "",
      role,
      redaction,
      createdAt: Number(this.getMeta("created_at") ?? 0),
      updatedAt: Number(this.getMeta("updated_at") ?? 0),
      state,
      summary,
      decisionsMeta,
      optionsMeta,
      assumptionsMeta,
      steersMeta,
      observations,
      events,
      share: {
        enabled: this.getMeta("view_secret_hash") !== null,
        mode: (this.getMeta("share_mode") as ShareRedactionMode) || "structural_only",
        ...(role === "human" && this.getMeta("view_secret")
          ? { viewSecret: this.getMeta("view_secret")! }
          : {}),
      },
    };
  }

  getOrientView() {
    const snap = this.getSnapshot("agent", "full");
    const { state } = snap;
    const openSteers = state.steers
      .filter(s => s.status === "open")
      .map(s => ({
        steerId: s.id,
        kind: s.kind,
        targetId: s.targetId,
        message: snap.steersMeta[s.id]?.title ?? "",
      }));

    const pinConflicts = state.activePath
      .map(oId => state.options[oId])
      .filter(o => o.pinned && (o.status === "invalidated" || o.vetoed))
      .map(o => ({
        optionId: o.id,
        title: snap.optionsMeta[o.id]?.title ?? `O${o.id}`,
        status: o.status,
        vetoed: o.vetoed,
      }));

    const activePath = state.activePath.map((oId, depth) => ({
      depth,
      optionId: oId,
      decisionId: state.options[oId].decisionId,
      decisionTitle: snap.decisionsMeta[state.options[oId].decisionId]?.title ?? "",
      title: snap.optionsMeta[oId]?.title ?? `O${oId}`,
      status: state.options[oId].status,
      pinned: state.options[oId].pinned,
      vetoed: state.options[oId].vetoed,
      assumptionIds: state.options[oId].assumptionIds,
    }));

    const frontier = state.options
      .filter(o => (o.status === "open" || o.status === "deferred") && !o.vetoed)
      .map(o => ({
        optionId: o.id,
        decisionId: o.decisionId,
        status: o.status,
        title: snap.optionsMeta[o.id]?.title ?? `O${o.id}`,
        rationale: snap.optionsMeta[o.id]?.rationale ?? "",
        assumptionIds: o.assumptionIds,
        injectedBy: o.injectedBy,
      }));

    const assumptions = state.assumptions.map(a => ({
      assumptionId: a.id,
      status: a.status,
      title: snap.assumptionsMeta[a.id]?.title ?? `A${a.id}`,
      rationale: snap.assumptionsMeta[a.id]?.rationale ?? "",
    }));

    return {
      workspaceId: snap.workspaceId,
      title: snap.title,
      rootQuestion: snap.rootQuestion,
      rev: state.rev,
      cursor: state.cursor,
      concludedOptionId: state.concludedOptionId,
      summary: snap.summary,
      openSteers,
      pinConflicts,
      activePath,
      frontier,
      assumptions,
      recentObservations: snap.observations.slice(-8),
    };
  }

  getListSummaryPatch() {
    const state = this.getState();
    const summary = summarizeLandscape(state);
    return {
      title: this.getMeta("title") ?? "Untitled Exploration",
      rev: state.rev,
      openFrontierCount: summary.openFrontierCount,
      prunedCount: summary.prunedCount,
      concluded: state.concludedOptionId.tag === "present",
      openBlockingSteers: summary.openBlockingSteers,
      updatedAt: Number(this.getMeta("updated_at") ?? Date.now()),
    };
  }
}
