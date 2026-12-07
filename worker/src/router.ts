import {
  extractBearerToken,
  formatToken,
  parseSplitToken,
  randomId,
  randomSecret,
} from "./auth.js";
import { handleMcpPost, type McpBackend } from "./mcp.js";
import type {
  BacktrackInput,
  ForkOptionInput,
  ObserveInput,
  ShareRedactionMode,
  SteerInput,
  WorkspaceListItem,
  WorkspaceSnapshot,
} from "./types.js";
import type { TransitionResponse } from "./workspace-engine.js";

export interface RuntimeBackend extends McpBackend {
  createNamespace(nsId: string, nsSecret: string): Promise<void>;
  verifyNamespace(nsId: string, nsSecret: string): Promise<boolean>;
  hasWorkspace(nsId: string, wsId: string): Promise<boolean>;
  deleteWorkspace(nsId: string, wsId: string): Promise<void>;
  getOwnerSnapshot(
    nsId: string,
    wsId: string,
    redaction?: ShareRedactionMode
  ): Promise<WorkspaceSnapshot | null>;
  getViewerSnapshot(
    wsId: string,
    viewSecret: string
  ): Promise<WorkspaceSnapshot | null>;
  humanAction(
    nsId: string,
    wsId: string,
    action: Record<string, unknown>
  ): Promise<TransitionResponse>;
  enableShare(
    nsId: string,
    wsId: string,
    mode: ShareRedactionMode
  ): Promise<{ viewSecret: string; mode: ShareRedactionMode }>;
  revokeShare(nsId: string, wsId: string): Promise<void>;
  upgradeWebSocket?(
    req: Request,
    wsId: string,
    tag: string
  ): Promise<Response>;
  upgradeNamespaceWebSocket?(req: Request, nsId: string): Promise<Response>;
}

function json(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      ...extraHeaders,
    },
  });
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  if (!origin) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  };
}

async function authenticateNamespace(
  req: Request,
  backend: RuntimeBackend,
  tokenOverride?: string
): Promise<{ nsId: string } | null> {
  const raw = tokenOverride ?? extractBearerToken(req);
  const parsed = parseSplitToken(raw);
  if (!parsed) return null;
  const ok = await backend.verifyNamespace(parsed.id, parsed.secret);
  return ok ? { nsId: parsed.id } : null;
}

export async function handleApiRequest(
  req: Request,
  backend: RuntimeBackend
): Promise<Response | null> {
  const url = new URL(req.url);
  const pathname = url.pathname;
  const cors = corsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  // Health check
  if (pathname === "/api/health" && req.method === "GET") {
    return json({ ok: true, name: "waymark", mcpEndpoint: "/mcp" }, 200, cors);
  }

  // Stateless Streamable HTTP MCP endpoint (/mcp or /mcp/<nsId>.<nsSecret>)
  if (pathname === "/mcp" || pathname.startsWith("/mcp/")) {
    if (req.method !== "POST") {
      return json(
        {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32000,
            message: "Method Not Allowed: stateless /mcp endpoint accepts POST only",
          },
        },
        405,
        { ...cors, allow: "POST" }
      );
    }
    const pathToken =
      pathname.length > 5 ? decodeURIComponent(pathname.slice(5)) : undefined;
    const auth = await authenticateNamespace(req, backend, pathToken);
    if (!auth) {
      return json(
        {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32001,
            message:
              "Unauthorized: provide Authorization: Bearer <nsId>.<nsSecret>",
          },
        },
        401,
        cors
      );
    }
    const res = await handleMcpPost(req, auth.nsId, backend);
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  }

  // Create a fresh zero-login private namespace
  if (pathname === "/api/namespaces" && req.method === "POST") {
    const nsId = randomId("ns", 8);
    const nsSecret = randomSecret(32);
    await backend.createNamespace(nsId, nsSecret);
    const token = formatToken(nsId, nsSecret);
    return json(
      {
        namespaceId: nsId,
        namespaceSecret: nsSecret,
        token,
        spaceHash: `#ns=${token}`,
        mcpUrl: `${url.origin}/mcp`,
      },
      201,
      cors
    );
  }

  // Namespace-scoped workspace listing & creation
  if (pathname === "/api/workspaces") {
    const auth = await authenticateNamespace(req, backend);
    if (!auth) return json({ error: "Unauthorized" }, 401, cors);

    if (req.method === "GET") {
      const workspaces: WorkspaceListItem[] = await backend.listWorkspaces(
        auth.nsId
      );
      return json({ namespaceId: auth.nsId, workspaces }, 200, cors);
    }

    if (req.method === "POST") {
      const body = (await req.json().catch(() => ({}))) as {
        title?: string;
        rootQuestion?: string;
      };
      const title = String(body.title ?? "New Exploration").trim() || "New Exploration";
      const rootQuestion = String(body.rootQuestion ?? title).trim() || title;
      const created = await backend.createWorkspace(auth.nsId, title, rootQuestion);
      return json(created, 201, cors);
    }
  }

  // Read-only share viewer endpoint: GET /api/share/:wsId (Bearer <viewSecret>)
  const shareViewMatch = pathname.match(/^\/api\/share\/([A-Za-z0-9_-]+)$/);
  if (shareViewMatch && req.method === "GET") {
    const wsId = shareViewMatch[1];
    const viewSecret = extractBearerToken(req);
    if (!viewSecret) return json({ error: "Missing share secret" }, 401, cors);
    const snap = await backend.getViewerSnapshot(wsId, viewSecret);
    if (!snap) return json({ error: "Invalid or revoked share link" }, 403, cors);
    return json(snap, 200, cors);
  }

  // Namespace-level WebSocket upgrade: /api/ns/ws?ns=<token>
  if (
    pathname === "/api/ns/ws" &&
    req.method === "GET" &&
    backend.upgradeNamespaceWebSocket
  ) {
    const nsToken = url.searchParams.get("ns");
    if (!nsToken) return json({ error: "Missing credentials" }, 401, cors);
    const auth = await authenticateNamespace(req, backend, nsToken);
    if (!auth) return json({ error: "Unauthorized" }, 401, cors);
    return backend.upgradeNamespaceWebSocket(req, auth.nsId);
  }

  // WebSocket upgrade: /api/ws/:wsId?token=... or ?view=...
  const wsMatch = pathname.match(/^\/api\/ws\/([A-Za-z0-9_-]+)$/);
  if (wsMatch && req.method === "GET" && backend.upgradeWebSocket) {
    const wsId = wsMatch[1];
    const nsToken = url.searchParams.get("ns");
    const viewSecret = url.searchParams.get("view");
    if (nsToken) {
      const auth = await authenticateNamespace(req, backend, nsToken);
      if (!auth) return json({ error: "Unauthorized" }, 401, cors);
      const owned = await backend.hasWorkspace(auth.nsId, wsId);
      if (!owned) return json({ error: "Not found" }, 404, cors);
      return backend.upgradeWebSocket(req, wsId, "owner:full");
    }
    if (viewSecret) {
      const snap = await backend.getViewerSnapshot(wsId, viewSecret);
      if (!snap) return json({ error: "Forbidden" }, 403, cors);
      return backend.upgradeWebSocket(req, wsId, `viewer:${snap.redaction}`);
    }
    return json({ error: "Missing credentials" }, 401, cors);
  }

  // Workspace-specific owner routes: /api/workspaces/:wsId[/actions|/share|/export]
  const wsRouteMatch = pathname.match(
    /^\/api\/workspaces\/([A-Za-z0-9_-]+)(?:\/(actions|share|export))?$/
  );
  if (wsRouteMatch) {
    const wsId = wsRouteMatch[1];
    const sub = wsRouteMatch[2];
    const auth = await authenticateNamespace(req, backend);
    if (!auth) return json({ error: "Unauthorized" }, 401, cors);
    const owned = await backend.hasWorkspace(auth.nsId, wsId);
    if (!owned) return json({ error: "Workspace not found" }, 404, cors);

    if (!sub && req.method === "GET") {
      const snap = await backend.getOwnerSnapshot(auth.nsId, wsId, "full");
      if (!snap) return json({ error: "Workspace not found" }, 404, cors);
      return json(snap, 200, cors);
    }

    if (!sub && req.method === "DELETE") {
      await backend.deleteWorkspace(auth.nsId, wsId);
      return json({ ok: true, deleted: wsId }, 200, cors);
    }

    if (sub === "export" && req.method === "GET") {
      const mode: ShareRedactionMode =
        url.searchParams.get("mode") === "full" ? "full" : "structural_only";
      const snap = await backend.getOwnerSnapshot(auth.nsId, wsId, mode);
      if (!snap) return json({ error: "Workspace not found" }, 404, cors);
      const exportSnap: WorkspaceSnapshot = {
        ...snap,
        share: { enabled: snap.share.enabled, mode: snap.share.mode },
      };
      return json(exportSnap, 200, {
        ...cors,
        "content-disposition": `attachment; filename="waymark-${wsId}-${mode}.json"`,
      });
    }

    if (sub === "share" && req.method === "POST") {
      const body = (await req.json().catch(() => ({}))) as {
        action?: "enable" | "rotate" | "revoke";
        mode?: ShareRedactionMode;
      };
      if (body.action === "revoke") {
        await backend.revokeShare(auth.nsId, wsId);
        return json({ enabled: false }, 200, cors);
      }
      const mode: ShareRedactionMode =
        body.mode === "full" ? "full" : "structural_only";
      const res = await backend.enableShare(auth.nsId, wsId, mode);
      return json(
        {
          enabled: true,
          mode: res.mode,
          viewSecret: res.viewSecret || undefined,
          shareUrl: res.viewSecret
            ? `${url.origin}/v/${wsId}#k=${res.viewSecret}`
            : undefined,
        },
        200,
        cors
      );
    }

    if (sub === "actions" && req.method === "POST") {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const res = await backend.humanAction(auth.nsId, wsId, body);
      return json(res, res.ok ? 200 : 409, cors);
    }
  }

  return null;
}

/**
 * Helper to dispatch human UI actions against a WorkspaceEngine consistently
 * across both Cloudflare DO and local Node SQLite backends.
 */
export function dispatchHumanActionOnEngine(
  engine: {
    setPin(role: "human", expectedRev: number, optionId: number, pinned: boolean): TransitionResponse;
    setVeto(role: "human", expectedRev: number, optionId: number, vetoed: boolean, reason?: string): TransitionResponse;
    addSteer(role: "human", expectedRev: number, input: SteerInput): TransitionResponse;
    resolveSteer(role: "human", expectedRev: number, steerId: number, explanation?: string): TransitionResponse;
    fork(role: "human", expectedRev: number, question: string, options: ForkOptionInput[], decisionId?: number): TransitionResponse;
    observe(role: "human", expectedRev: number, input: ObserveInput): TransitionResponse;
    backtrack(role: "human", expectedRev: number, input: BacktrackInput): TransitionResponse;
    reopen(role: "human", expectedRev: number, optionId: number, newEvidence: string): TransitionResponse;
    getState(): { rev: number };
  },
  body: Record<string, unknown>
): TransitionResponse {
  const kind = String(body.type ?? "");
  const expectedRev = Number(body.expectedRev ?? engine.getState().rev);

  switch (kind) {
    case "set_pin":
      return engine.setPin("human", expectedRev, Number(body.optionId), Boolean(body.pinned));
    case "set_veto":
      return engine.setVeto(
        "human",
        expectedRev,
        Number(body.optionId),
        Boolean(body.vetoed),
        body.reason !== undefined ? String(body.reason) : ""
      );
    case "add_steer":
      return engine.addSteer("human", expectedRev, {
        kind: String(body.kind) as SteerInput["kind"],
        targetId: Number(body.targetId),
        message: String(body.message ?? ""),
      });
    case "resolve_steer":
      return engine.resolveSteer(
        "human",
        expectedRev,
        Number(body.steerId),
        body.explanation !== undefined ? String(body.explanation) : ""
      );
    case "inject_option":
      return engine.fork(
        "human",
        expectedRev,
        "",
        [
          {
            title: String(body.title ?? "Human Option"),
            rationale: body.rationale !== undefined ? String(body.rationale) : "",
            assumptionIds: (body.assumptionIds as number[]) ?? [],
          },
        ],
        Number(body.decisionId)
      );
    case "observe":
      return engine.observe("human", expectedRev, body.input as ObserveInput);
    case "backtrack":
      return engine.backtrack("human", expectedRev, {
        targetDepth: Number(body.targetDepth),
        disposition: String(body.disposition ?? "deferred") as BacktrackInput["disposition"],
        reason: body.reason !== undefined ? String(body.reason) : "",
      });
    case "reopen":
      return engine.reopen(
        "human",
        expectedRev,
        Number(body.optionId),
        String(body.newEvidence ?? "")
      );
    default:
      return {
        ok: false,
        error: `Unsupported human UI action: ${kind}`,
        rev: engine.getState().rev,
      };
  }
}
