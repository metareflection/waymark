import type {
  ActorRole,
  Landscape,
  LandscapeOp,
  LandscapeSummary,
} from "../../core/src/ops.js";

export type ShareRedactionMode = "full" | "structural_only";

export interface NodeMeta {
  kind: "decision" | "option" | "assumption" | "steer";
  id: number;
  title: string;
  rationale: string;
  extra: Record<string, unknown>;
  createdAt: number;
}

export interface ObservationEntry {
  id: number;
  nodeKind: "decision" | "option" | "assumption";
  nodeId: number;
  obsType: "note" | "file_span" | "command_result" | "url";
  summary: string;
  payload: Record<string, unknown>;
  visibility: "structural" | "private";
  author: "human" | "agent";
  createdAt: number;
}

export interface EventLogEntry {
  seq: number;
  rev: number;
  role: ActorRole;
  expectedRev: number;
  op: LandscapeOp;
  note?: string;
  createdAt: number;
}

export interface WorkspaceSnapshot {
  workspaceId: string;
  title: string;
  rootQuestion: string;
  role: ActorRole;
  redaction: ShareRedactionMode;
  createdAt: number;
  updatedAt: number;
  state: Landscape;
  summary: LandscapeSummary;
  decisionsMeta: Record<number, NodeMeta>;
  optionsMeta: Record<number, NodeMeta>;
  assumptionsMeta: Record<number, NodeMeta>;
  steersMeta: Record<number, NodeMeta>;
  observations: ObservationEntry[];
  events: EventLogEntry[];
  share: { enabled: boolean; mode: ShareRedactionMode; viewSecret?: string };
}

export interface WorkspaceListItem {
  workspaceId: string;
  title: string;
  rootQuestion: string;
  rev: number;
  openFrontierCount: number;
  prunedCount: number;
  concluded: boolean;
  openBlockingSteers: number;
  createdAt: number;
  updatedAt: number;
}

export type SessionMode =
  | { kind: "empty" }
  | { kind: "owner"; token: string; namespaceId: string }
  | { kind: "viewer"; workspaceId: string; viewSecret: string };

const STORAGE_KEY = "waymark_namespace_token_v1";

export function parseInitialSession(): SessionMode {
  const pathMatch = window.location.pathname.match(/^\/v\/([A-Za-z0-9_-]+)$/);
  const hash = window.location.hash.replace(/^#/, "");
  const hashParams = new URLSearchParams(hash);

  if (pathMatch) {
    const viewSecret = hashParams.get("k") ?? "";
    if (viewSecret) {
      return { kind: "viewer", workspaceId: pathMatch[1], viewSecret };
    }
  }

  const nsFromHash = hashParams.get("ns");
  if (nsFromHash && nsFromHash.includes(".")) {
    try {
      localStorage.setItem(STORAGE_KEY, nsFromHash);
    } catch {
      // ignore storage errors
    }
    return {
      kind: "owner",
      token: nsFromHash,
      namespaceId: nsFromHash.split(".")[0],
    };
  }

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved.includes(".")) {
      return {
        kind: "owner",
        token: saved,
        namespaceId: saved.split(".")[0],
      };
    }
  } catch {
    // ignore
  }

  return { kind: "empty" };
}

export function saveOwnerToken(token: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, token);
  } catch {
    // ignore
  }
  window.history.replaceState(null, "", `/#ns=${token}`);
}

export function clearOwnerToken(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  window.history.replaceState(null, "", "/");
}

async function apiFetch<T>(
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.token) headers["authorization"] = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(path, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (data as { error?: string }).error ?? `Request failed (${res.status})`
    );
  }
  return data as T;
}

export async function createPrivateNamespace(): Promise<{
  namespaceId: string;
  token: string;
  mcpUrl: string;
}> {
  return apiFetch("/api/namespaces", { method: "POST" });
}

export async function listWorkspaces(
  token: string
): Promise<{ namespaceId: string; workspaces: WorkspaceListItem[] }> {
  return apiFetch("/api/workspaces", { token });
}

export async function createWorkspace(
  token: string,
  title: string,
  rootQuestion: string
): Promise<{ workspaceId: string; rev: number; title: string; rootQuestion: string }> {
  return apiFetch("/api/workspaces", {
    method: "POST",
    token,
    body: { title, rootQuestion },
  });
}

export async function deleteWorkspace(
  token: string,
  workspaceId: string
): Promise<void> {
  await apiFetch(`/api/workspaces/${workspaceId}`, { method: "DELETE", token });
}

export async function fetchOwnerSnapshot(
  token: string,
  workspaceId: string
): Promise<WorkspaceSnapshot> {
  return apiFetch(`/api/workspaces/${workspaceId}`, { token });
}

export async function fetchViewerSnapshot(
  workspaceId: string,
  viewSecret: string
): Promise<WorkspaceSnapshot> {
  return apiFetch(`/api/share/${workspaceId}`, { token: viewSecret });
}

export async function sendHumanAction(
  token: string,
  workspaceId: string,
  action: Record<string, unknown>
): Promise<{ ok: boolean; error?: string; rev: number; snapshot?: WorkspaceSnapshot }> {
  return apiFetch(`/api/workspaces/${workspaceId}/actions`, {
    method: "POST",
    token,
    body: action,
  });
}

export async function updateShare(
  token: string,
  workspaceId: string,
  body: { action: "enable" | "rotate" | "revoke"; mode?: ShareRedactionMode }
): Promise<{
  enabled: boolean;
  mode?: ShareRedactionMode;
  viewSecret?: string;
  shareUrl?: string;
}> {
  return apiFetch(`/api/workspaces/${workspaceId}/share`, {
    method: "POST",
    token,
    body,
  });
}

/**
 * Subscribe to real-time workspace updates: tries Cloudflare Hibernatable
 * WebSockets first, falls back cleanly to local SSE / polling.
 */
export function subscribeWorkspace(
  wsId: string,
  creds: { nsToken?: string; viewSecret?: string },
  onSnapshot: (snap: WorkspaceSnapshot) => void,
  onNeedRefresh: () => void,
  onStatusChange: (status: "live" | "polling" | "offline") => void
): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let sse: EventSource | null = null;
  let pollTimer: number | null = null;

  const startFallback = () => {
    if (closed) return;
    try {
      sse = new EventSource(`/api/events/${wsId}`);
      sse.addEventListener("update", () => {
        if (!closed) onNeedRefresh();
      });
      sse.onopen = () => {
        if (!closed) onStatusChange("live");
      };
      sse.onerror = () => {
        sse?.close();
        sse = null;
        if (!closed) {
          onStatusChange("polling");
          if (pollTimer === null) {
            pollTimer = window.setInterval(() => {
              if (!closed) onNeedRefresh();
            }, 3000);
          }
        }
      };
    } catch {
      onStatusChange("polling");
      pollTimer = window.setInterval(() => {
        if (!closed) onNeedRefresh();
      }, 3000);
    }
  };

  try {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const qs = creds.nsToken
      ? `ns=${encodeURIComponent(creds.nsToken)}`
      : `view=${encodeURIComponent(creds.viewSecret ?? "")}`;
    ws = new WebSocket(`${proto}//${window.location.host}/api/ws/${wsId}?${qs}`);
    ws.onopen = () => {
      if (!closed) onStatusChange("live");
    };
    ws.onmessage = ev => {
      if (closed) return;
      try {
        const msg = JSON.parse(String(ev.data)) as {
          type?: string;
          snapshot?: WorkspaceSnapshot;
        };
        if (msg.type === "snapshot" && msg.snapshot) {
          onSnapshot(msg.snapshot);
        }
      } catch {
        // ignore ping/pong
      }
    };
    ws.onerror = () => {
      ws?.close();
    };
    ws.onclose = () => {
      if (!closed) startFallback();
    };
  } catch {
    startFallback();
  }

  return () => {
    closed = true;
    ws?.close();
    sse?.close();
    if (pollTimer !== null) window.clearInterval(pollTimer);
  };
}

/**
 * Subscribe to real-time namespace workspace-list updates via NamespaceDO
 * Hibernatable WebSocket, with visibility-aware polling + focus fallback.
 */
export function subscribeNamespace(
  nsToken: string,
  onWorkspaces: (workspaces: WorkspaceListItem[]) => void,
  onNeedRefresh: () => void
): () => void {
  let closed = false;
  let everOpened = false;
  let ws: WebSocket | null = null;
  let pollTimer: number | null = null;
  let reconnectTimer: number | null = null;

  const stopPolling = () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const startFallbackPolling = () => {
    if (closed || pollTimer !== null) return;
    pollTimer = window.setInterval(() => {
      if (!closed && document.visibilityState === "visible") {
        onNeedRefresh();
      }
    }, 5000);
  };

  const connect = () => {
    if (closed) return;
    try {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(
        `${proto}//${window.location.host}/api/ns/ws?ns=${encodeURIComponent(nsToken)}`
      );
      ws.onopen = () => {
        if (closed) return;
        everOpened = true;
        stopPolling();
      };
      ws.onmessage = ev => {
        if (closed) return;
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            workspaces?: WorkspaceListItem[];
          };
          if (msg.type === "workspaces" && Array.isArray(msg.workspaces)) {
            onWorkspaces(msg.workspaces);
          }
        } catch {
          // ignore ping/pong
        }
      };
      ws.onerror = () => {
        ws?.close();
      };
      ws.onclose = () => {
        ws = null;
        if (closed) return;
        startFallbackPolling();
        if (everOpened && reconnectTimer === null) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, 5000);
        }
      };
    } catch {
      startFallbackPolling();
    }
  };

  const onVisible = () => {
    if (!closed && document.visibilityState === "visible") {
      onNeedRefresh();
    }
  };

  window.addEventListener("focus", onVisible);
  document.addEventListener("visibilitychange", onVisible);
  connect();

  return () => {
    closed = true;
    window.removeEventListener("focus", onVisible);
    document.removeEventListener("visibilitychange", onVisible);
    ws?.close();
    stopPolling();
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
  };
}
