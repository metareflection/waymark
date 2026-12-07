import { DurableObject } from "cloudflare:workers";
import { randomId } from "./auth.js";
import { NamespaceEngine } from "./namespace-engine.js";
import {
  dispatchHumanActionOnEngine,
  handleApiRequest,
  type RuntimeBackend,
} from "./router.js";
import { CloudflareSqlAdapter } from "./sql.js";
import type {
  BacktrackInput,
  ForkOptionInput,
  ObserveInput,
  ShareRedactionMode,
  WorkspaceListItem,
  WorkspaceSnapshot,
} from "./types.js";
import { WorkspaceEngine, type TransitionResponse } from "./workspace-engine.js";

export interface Env {
  NAMESPACE: DurableObjectNamespace<NamespaceDO>;
  WORKSPACE: DurableObjectNamespace<WorkspaceDO>;
  ASSETS?: Fetcher;
}

export class NamespaceDO extends DurableObject<Env> {
  private readonly engine: NamespaceEngine;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.engine = new NamespaceEngine(new CloudflareSqlAdapter(ctx.storage.sql));
  }

  private broadcastList(): void {
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) return;
    const msg = JSON.stringify({
      type: "workspaces",
      workspaces: this.engine.listWorkspaces(),
    });
    for (const ws of sockets) {
      try {
        ws.send(msg);
      } catch {
        // Closed socket will be cleaned up automatically
      }
    }
  }

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, ["owner"]);
      server.send(
        JSON.stringify({
          type: "workspaces",
          workspaces: this.engine.listWorkspaces(),
        })
      );
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response("Not Found", { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") {
      ws.send("pong");
    }
  }

  async initNamespace(nsId: string, nsSecret: string): Promise<void> {
    await this.engine.init(nsId, nsSecret);
  }

  async verifySecret(nsSecret: string): Promise<boolean> {
    return this.engine.verify(nsSecret);
  }

  async hasWorkspace(wsId: string): Promise<boolean> {
    return this.engine.hasWorkspace(wsId);
  }

  async registerWorkspace(
    wsId: string,
    title: string,
    rootQuestion: string
  ): Promise<WorkspaceListItem> {
    const item = this.engine.registerWorkspace(wsId, title, rootQuestion);
    this.broadcastList();
    return item;
  }

  async updateSummary(
    wsId: string,
    patch: {
      title?: string;
      rev: number;
      openFrontierCount: number;
      prunedCount: number;
      concluded: boolean;
      openBlockingSteers: number;
      updatedAt: number;
    }
  ): Promise<void> {
    this.engine.updateWorkspaceSummary(wsId, patch);
    this.broadcastList();
  }

  async removeWorkspace(wsId: string): Promise<void> {
    this.engine.removeWorkspace(wsId);
    this.broadcastList();
  }

  async listWorkspaces(): Promise<WorkspaceListItem[]> {
    return this.engine.listWorkspaces();
  }
}

export class WorkspaceDO extends DurableObject<Env> {
  private readonly engine: WorkspaceEngine;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.engine = new WorkspaceEngine(new CloudflareSqlAdapter(ctx.storage.sql));
  }

  private broadcastUpdate(): void {
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) return;

    let ownerPayload: string | null = null;
    let viewerFullPayload: string | null = null;
    let viewerRedactedPayload: string | null = null;

    for (const ws of sockets) {
      const tags = this.ctx.getTags(ws);
      const tag = tags[0] ?? "viewer:structural_only";
      let msg: string;
      if (tag === "owner:full") {
        if (!ownerPayload) {
          ownerPayload = JSON.stringify({
            type: "snapshot",
            snapshot: this.engine.getSnapshot("human", "full"),
          });
        }
        msg = ownerPayload;
      } else if (tag === "viewer:full") {
        if (!viewerFullPayload) {
          viewerFullPayload = JSON.stringify({
            type: "snapshot",
            snapshot: this.engine.getSnapshot("viewer", "full"),
          });
        }
        msg = viewerFullPayload;
      } else {
        if (!viewerRedactedPayload) {
          viewerRedactedPayload = JSON.stringify({
            type: "snapshot",
            snapshot: this.engine.getSnapshot("viewer", "structural_only"),
          });
        }
        msg = viewerRedactedPayload;
      }
      try {
        ws.send(msg);
      } catch {
        // Closed socket will be cleaned up automatically
      }
    }
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const tag = url.searchParams.get("tag") ?? "viewer:structural_only";
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [tag]);
      const role = tag.startsWith("owner:") ? "human" : "viewer";
      const redaction: ShareRedactionMode = tag.endsWith(":full")
        ? "full"
        : "structural_only";
      server.send(
        JSON.stringify({
          type: "snapshot",
          snapshot: this.engine.getSnapshot(role, redaction),
        })
      );
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response("Not Found", { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") {
      ws.send("pong");
    }
  }

  async initWorkspace(
    wsId: string,
    nsId: string,
    title: string,
    rootQuestion: string
  ): Promise<{ workspaceId: string; rev: number; title: string; rootQuestion: string }> {
    this.engine.init(wsId, nsId, title, rootQuestion);
    return { workspaceId: wsId, rev: 0, title, rootQuestion };
  }

  async getOwnerSnapshot(redaction: ShareRedactionMode): Promise<WorkspaceSnapshot | null> {
    if (!this.engine.isInitialized()) return null;
    return this.engine.getSnapshot("human", redaction);
  }

  async getViewerSnapshot(viewSecret: string): Promise<WorkspaceSnapshot | null> {
    if (!this.engine.isInitialized()) return null;
    const check = await this.engine.verifyViewSecret(viewSecret);
    if (!check.valid) return null;
    return this.engine.getSnapshot("viewer", check.mode);
  }

  async orient(): Promise<unknown> {
    if (!this.engine.isInitialized()) throw new Error("Workspace not found");
    return this.engine.getOrientView();
  }

  async fork(
    expectedRev: number,
    question: string,
    options: ForkOptionInput[],
    decisionId?: number
  ): Promise<{ res: TransitionResponse; summaryPatch?: ReturnType<WorkspaceEngine["getListSummaryPatch"]> }> {
    const res = this.engine.fork("agent", expectedRev, question, options, decisionId);
    if (res.ok) {
      this.broadcastUpdate();
      return { res, summaryPatch: this.engine.getListSummaryPatch() };
    }
    return { res };
  }

  async choose(
    expectedRev: number,
    optionId: number,
    rationale?: string
  ): Promise<{ res: TransitionResponse; summaryPatch?: ReturnType<WorkspaceEngine["getListSummaryPatch"]> }> {
    const res = this.engine.choose("agent", expectedRev, optionId, rationale);
    if (res.ok) {
      this.broadcastUpdate();
      return { res, summaryPatch: this.engine.getListSummaryPatch() };
    }
    return { res };
  }

  async observe(
    expectedRev: number,
    input: ObserveInput
  ): Promise<{ res: TransitionResponse; summaryPatch?: ReturnType<WorkspaceEngine["getListSummaryPatch"]> }> {
    const res = this.engine.observe("agent", expectedRev, input);
    if (res.ok) {
      this.broadcastUpdate();
      return { res, summaryPatch: this.engine.getListSummaryPatch() };
    }
    return { res };
  }

  async backtrack(
    expectedRev: number,
    input: BacktrackInput
  ): Promise<{ res: TransitionResponse; summaryPatch?: ReturnType<WorkspaceEngine["getListSummaryPatch"]> }> {
    const res = this.engine.backtrack("agent", expectedRev, input);
    if (res.ok || res.snapshot) {
      this.broadcastUpdate();
      return { res, summaryPatch: this.engine.getListSummaryPatch() };
    }
    return { res };
  }

  async reopen(
    expectedRev: number,
    optionId: number,
    newEvidence: string
  ): Promise<{ res: TransitionResponse; summaryPatch?: ReturnType<WorkspaceEngine["getListSummaryPatch"]> }> {
    const res = this.engine.reopen("agent", expectedRev, optionId, newEvidence);
    if (res.ok) {
      this.broadcastUpdate();
      return { res, summaryPatch: this.engine.getListSummaryPatch() };
    }
    return { res };
  }

  async conclude(
    expectedRev: number,
    summary?: string
  ): Promise<{ res: TransitionResponse; summaryPatch?: ReturnType<WorkspaceEngine["getListSummaryPatch"]> }> {
    const res = this.engine.conclude("agent", expectedRev, summary);
    if (res.ok) {
      this.broadcastUpdate();
      return { res, summaryPatch: this.engine.getListSummaryPatch() };
    }
    return { res };
  }

  async resolveSteer(
    expectedRev: number,
    steerId: number,
    explanation?: string
  ): Promise<{ res: TransitionResponse; summaryPatch?: ReturnType<WorkspaceEngine["getListSummaryPatch"]> }> {
    const res = this.engine.resolveSteer("agent", expectedRev, steerId, explanation);
    if (res.ok) {
      this.broadcastUpdate();
      return { res, summaryPatch: this.engine.getListSummaryPatch() };
    }
    return { res };
  }

  async humanAction(
    body: Record<string, unknown>
  ): Promise<{ res: TransitionResponse; summaryPatch?: ReturnType<WorkspaceEngine["getListSummaryPatch"]> }> {
    const res = dispatchHumanActionOnEngine(this.engine, body);
    if (res.ok) {
      this.broadcastUpdate();
      return { res, summaryPatch: this.engine.getListSummaryPatch() };
    }
    return { res };
  }

  async enableShare(
    mode: ShareRedactionMode
  ): Promise<{ viewSecret: string; mode: ShareRedactionMode }> {
    const out = await this.engine.enableOrRotateShare(mode);
    this.broadcastUpdate();
    return out;
  }

  async revokeShare(): Promise<void> {
    this.engine.revokeShare();
    for (const ws of this.ctx.getWebSockets()) {
      const tag = this.ctx.getTags(ws)[0] ?? "";
      if (tag.startsWith("viewer:")) {
        try {
          ws.close(4403, "Share link revoked");
        } catch {
          // ignore
        }
      }
    }
    this.broadcastUpdate();
  }

  async destroyWorkspace(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, "Workspace deleted");
      } catch {
        // ignore
      }
    }
    await this.ctx.storage.deleteAll();
  }
}

function createCloudflareBackend(env: Env): RuntimeBackend {
  const nsStub = (nsId: string) =>
    env.NAMESPACE.get(env.NAMESPACE.idFromName(nsId));
  const wsStub = (wsId: string) =>
    env.WORKSPACE.get(env.WORKSPACE.idFromName(wsId));

  async function syncSummary(
    nsId: string,
    wsId: string,
    patch?: ReturnType<WorkspaceEngine["getListSummaryPatch"]>
  ) {
    if (patch) {
      await nsStub(nsId).updateSummary(wsId, patch);
    }
  }

  return {
    async createNamespace(nsId, nsSecret) {
      await nsStub(nsId).initNamespace(nsId, nsSecret);
    },
    async verifyNamespace(nsId, nsSecret) {
      return nsStub(nsId).verifySecret(nsSecret);
    },
    async hasWorkspace(nsId, wsId) {
      return nsStub(nsId).hasWorkspace(wsId);
    },
    async listWorkspaces(nsId) {
      return nsStub(nsId).listWorkspaces();
    },
    async createWorkspace(nsId, title, rootQuestion) {
      const wsId = randomId("wm", 8);
      const created = await wsStub(wsId).initWorkspace(wsId, nsId, title, rootQuestion);
      await nsStub(nsId).registerWorkspace(wsId, title, rootQuestion);
      return created;
    },
    async deleteWorkspace(nsId, wsId) {
      await wsStub(wsId).destroyWorkspace();
      await nsStub(nsId).removeWorkspace(wsId);
    },
    async getOwnerSnapshot(_nsId, wsId, redaction = "full") {
      return wsStub(wsId).getOwnerSnapshot(redaction);
    },
    async getViewerSnapshot(wsId, viewSecret) {
      return wsStub(wsId).getViewerSnapshot(viewSecret);
    },
    async orient(nsId, wsId) {
      if (!(await nsStub(nsId).hasWorkspace(wsId))) {
        throw new Error(`Workspace ${wsId} not found in namespace`);
      }
      return wsStub(wsId).orient();
    },
    async fork(nsId, wsId, expectedRev, question, options, decisionId) {
      if (!(await nsStub(nsId).hasWorkspace(wsId))) {
        return { ok: false, error: "Workspace not found in namespace", rev: 0 };
      }
      const { res, summaryPatch } = await wsStub(wsId).fork(
        expectedRev,
        question,
        options,
        decisionId
      );
      await syncSummary(nsId, wsId, summaryPatch);
      return res;
    },
    async choose(nsId, wsId, expectedRev, optionId, rationale) {
      if (!(await nsStub(nsId).hasWorkspace(wsId))) {
        return { ok: false, error: "Workspace not found in namespace", rev: 0 };
      }
      const { res, summaryPatch } = await wsStub(wsId).choose(
        expectedRev,
        optionId,
        rationale
      );
      await syncSummary(nsId, wsId, summaryPatch);
      return res;
    },
    async observe(nsId, wsId, expectedRev, input) {
      if (!(await nsStub(nsId).hasWorkspace(wsId))) {
        return { ok: false, error: "Workspace not found in namespace", rev: 0 };
      }
      const { res, summaryPatch } = await wsStub(wsId).observe(expectedRev, input);
      await syncSummary(nsId, wsId, summaryPatch);
      return res;
    },
    async backtrack(nsId, wsId, expectedRev, input) {
      if (!(await nsStub(nsId).hasWorkspace(wsId))) {
        return { ok: false, error: "Workspace not found in namespace", rev: 0 };
      }
      const { res, summaryPatch } = await wsStub(wsId).backtrack(expectedRev, input);
      await syncSummary(nsId, wsId, summaryPatch);
      return res;
    },
    async reopen(nsId, wsId, expectedRev, optionId, newEvidence) {
      if (!(await nsStub(nsId).hasWorkspace(wsId))) {
        return { ok: false, error: "Workspace not found in namespace", rev: 0 };
      }
      const { res, summaryPatch } = await wsStub(wsId).reopen(
        expectedRev,
        optionId,
        newEvidence
      );
      await syncSummary(nsId, wsId, summaryPatch);
      return res;
    },
    async conclude(nsId, wsId, expectedRev, summary) {
      if (!(await nsStub(nsId).hasWorkspace(wsId))) {
        return { ok: false, error: "Workspace not found in namespace", rev: 0 };
      }
      const { res, summaryPatch } = await wsStub(wsId).conclude(expectedRev, summary);
      await syncSummary(nsId, wsId, summaryPatch);
      return res;
    },
    async resolveSteer(nsId, wsId, expectedRev, steerId, explanation) {
      if (!(await nsStub(nsId).hasWorkspace(wsId))) {
        return { ok: false, error: "Workspace not found in namespace", rev: 0 };
      }
      const { res, summaryPatch } = await wsStub(wsId).resolveSteer(
        expectedRev,
        steerId,
        explanation
      );
      await syncSummary(nsId, wsId, summaryPatch);
      return res;
    },
    async humanAction(nsId, wsId, action) {
      const { res, summaryPatch } = await wsStub(wsId).humanAction(action);
      await syncSummary(nsId, wsId, summaryPatch);
      return res;
    },
    async enableShare(_nsId, wsId, mode) {
      return wsStub(wsId).enableShare(mode);
    },
    async revokeShare(_nsId, wsId) {
      return wsStub(wsId).revokeShare();
    },
    async upgradeWebSocket(req, wsId, tag) {
      const u = new URL(req.url);
      u.searchParams.set("tag", tag);
      return wsStub(wsId).fetch(new Request(u.toString(), req));
    },
    async upgradeNamespaceWebSocket(req, nsId) {
      return nsStub(nsId).fetch(req);
    },
  };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const backend = createCloudflareBackend(env);
    const apiRes = await handleApiRequest(req, backend);
    if (apiRes) return apiRes;
    if (env.ASSETS) {
      return env.ASSETS.fetch(req);
    }
    return new Response("Not Found", { status: 404 });
  },
};
