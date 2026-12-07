import type {
  BacktrackInput,
  ForkOptionInput,
  ObserveInput,
  WorkspaceListItem,
} from "./types.js";
import type { TransitionResponse } from "./workspace-engine.js";

export interface McpBackend {
  listWorkspaces(nsId: string): Promise<WorkspaceListItem[]>;
  createWorkspace(
    nsId: string,
    title: string,
    rootQuestion: string
  ): Promise<{ workspaceId: string; rev: number; title: string; rootQuestion: string }>;
  orient(nsId: string, workspaceId: string): Promise<unknown>;
  fork(
    nsId: string,
    workspaceId: string,
    expectedRev: number,
    question: string,
    options: ForkOptionInput[],
    decisionId?: number
  ): Promise<TransitionResponse>;
  choose(
    nsId: string,
    workspaceId: string,
    expectedRev: number,
    optionId: number,
    rationale?: string
  ): Promise<TransitionResponse>;
  observe(
    nsId: string,
    workspaceId: string,
    expectedRev: number,
    input: ObserveInput
  ): Promise<TransitionResponse>;
  backtrack(
    nsId: string,
    workspaceId: string,
    expectedRev: number,
    input: BacktrackInput
  ): Promise<TransitionResponse>;
  reopen(
    nsId: string,
    workspaceId: string,
    expectedRev: number,
    optionId: number,
    newEvidence: string
  ): Promise<TransitionResponse>;
  conclude(
    nsId: string,
    workspaceId: string,
    expectedRev: number,
    summary?: string
  ): Promise<TransitionResponse>;
  resolveSteer(
    nsId: string,
    workspaceId: string,
    expectedRev: number,
    steerId: number,
    explanation?: string
  ): Promise<TransitionResponse>;
}

const EXPECTED_REV_SCHEMA = {
  type: "integer",
  description:
    "Current workspace rev. Always pass the exact `rev` returned by the previous tool call or `orient` (multi-op calls like `fork` advance `rev` by 1 per op; note-only `observe` leaves `rev` unchanged).",
};

const TOOL_DEFINITIONS = [
  {
    name: "list_workspaces",
    description:
      "List all decision landscape explorations in your private Waymark namespace.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_workspace",
    description:
      "Create a new explicit decision landscape workspace for an agentic exploration.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short exploration title" },
        rootQuestion: {
          type: "string",
          description: "The root decision/problem framing (D0)",
        },
      },
      required: ["title", "rootQuestion"],
    },
  },
  {
    name: "orient",
    description:
      "Read current rev, cursor, active path, open frontier options, assumptions/nogoods, pin conflicts, and open human steers.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
      },
      required: ["workspaceId"],
    },
  },
  {
    name: "fork",
    description:
      "Frame a decision point (automatically opening a sub-decision if cursor is at an option) and add candidate options with rationales and assumption dependencies.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        expectedRev: EXPECTED_REV_SCHEMA,
        question: {
          type: "string",
          description: "The decision question being framed",
        },
        decisionId: {
          type: "integer",
          description:
            "Optional existing DecisionId to append additional options to (omit to use cursor / open child decision)",
        },
        options: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              rationale: { type: "string" },
              assumptionIds: {
                type: "array",
                items: { type: "integer" },
              },
            },
            required: ["title"],
          },
        },
      },
      required: ["workspaceId", "expectedRev", "question", "options"],
    },
  },
  {
    name: "choose",
    description:
      "Commit cursor onto an open or deferred option at the active decision (rejected if vetoed, pruned, invalidated, or stale rev).",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        expectedRev: EXPECTED_REV_SCHEMA,
        optionId: { type: "integer" },
        rationale: { type: "string" },
      },
      required: ["workspaceId", "expectedRev", "optionId"],
    },
  },
  {
    name: "observe",
    description:
      "Record a typed observation (note, file_span, command_result, url) and/or add or update Assumption statuses. Falsifying an assumption cascades invalidation across all dependent options.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        expectedRev: EXPECTED_REV_SCHEMA,
        nodeKind: { type: "string", enum: ["decision", "option", "assumption"] },
        nodeId: { type: "integer" },
        obsType: {
          type: "string",
          enum: ["note", "file_span", "command_result", "url"],
        },
        summary: { type: "string" },
        payload: { type: "object" },
        visibility: { type: "string", enum: ["structural", "private"] },
        addAssumptions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              rationale: { type: "string" },
            },
            required: ["title"],
          },
        },
        updateAssumptions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              assumptionId: { type: "integer" },
              status: {
                type: "string",
                enum: ["tentative", "confirmed", "falsified"],
              },
              rationale: { type: "string" },
            },
            required: ["assumptionId", "status"],
          },
        },
      },
      required: ["workspaceId", "expectedRev"],
    },
  },
  {
    name: "backtrack",
    description:
      "Explicitly backtrack activePath to targetDepth, marking the abandoned branch pruned (requires reason) or deferred, optionally recording a learned constraint and pivoting directly to a sibling option.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        expectedRev: EXPECTED_REV_SCHEMA,
        targetDepth: {
          type: "integer",
          description:
            "Prefix length of activePath to return to (0 returns to root decision D0)",
        },
        disposition: { type: "string", enum: ["pruned", "deferred"] },
        reason: {
          type: "string",
          description: "Required when disposition is 'pruned'",
        },
        learnedConstraint: {
          type: "string",
          description: "Optional confirmed constraint learned from this dead end",
        },
        pivotToOptionId: {
          type: "integer",
          description: "Optional sibling OptionId at targetDepth to choose immediately",
        },
        pivotRationale: { type: "string" },
      },
      required: ["workspaceId", "expectedRev", "targetDepth", "disposition"],
    },
  },
  {
    name: "reopen",
    description:
      "Explicitly reopen a previously pruned or invalidated (off-active-path) option with new evidence.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        expectedRev: EXPECTED_REV_SCHEMA,
        optionId: { type: "integer" },
        newEvidence: { type: "string" },
      },
      required: ["workspaceId", "expectedRev", "optionId", "newEvidence"],
    },
  },
  {
    name: "conclude",
    description:
      "Certify the current active path as the concluded solution (requires healthy active path and zero open blocking human steers).",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        expectedRev: EXPECTED_REV_SCHEMA,
        summary: { type: "string" },
      },
      required: ["workspaceId", "expectedRev"],
    },
  },
  {
    name: "resolve_steer",
    description:
      "Mark a human steer (direct / force_backtrack / note) as resolved with a short explanation.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        expectedRev: EXPECTED_REV_SCHEMA,
        steerId: { type: "integer" },
        explanation: { type: "string" },
      },
      required: ["workspaceId", "expectedRev", "steerId"],
    },
  },
];

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function rpcOk(id: string | number | null | undefined, result: unknown): Response {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", id: id ?? null, result }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    }
  );
}

function rpcErr(
  id: string | number | null | undefined,
  code: number,
  message: string
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code, message },
    }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    }
  );
}

function toolJsonResult(payload: unknown, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);

export async function handleMcpPost(
  req: Request,
  nsId: string,
  backend: McpBackend
): Promise<Response> {
  let body: JsonRpcRequest;
  try {
    body = (await req.json()) as JsonRpcRequest;
  } catch {
    return rpcErr(null, -32700, "Parse error: invalid JSON");
  }

  const { id, method, params } = body;

  // Per MCP Streamable HTTP spec, JSON-RPC notifications (no `id`) MUST
  // receive 202 Accepted with an empty body (required by strict clients like Codex/rmcp).
  if (
    id === undefined ||
    (typeof method === "string" && method.startsWith("notifications/"))
  ) {
    return new Response(null, { status: 202 });
  }

  if (method === "initialize") {
    const requestedVersion =
      typeof params?.protocolVersion === "string" ? params.protocolVersion : "";
    const negotiated = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
      ? requestedVersion
      : "2025-03-26";
    return rpcOk(id, {
      protocolVersion: negotiated,
      capabilities: { tools: {} },
      serverInfo: { name: "waymark", version: "0.1.0" },
    });
  }

  if (method === "ping") {
    return rpcOk(id, {});
  }

  if (method === "tools/list") {
    return rpcOk(id, { tools: TOOL_DEFINITIONS });
  }

  if (method === "resources/list") {
    return rpcOk(id, { resources: [] });
  }

  if (method === "prompts/list") {
    return rpcOk(id, { prompts: [] });
  }

  if (method === "tools/call") {
    const toolName = String(params?.name ?? "");
    const args = (params?.arguments ?? {}) as Record<string, unknown>;
    try {
      switch (toolName) {
        case "list_workspaces": {
          const workspaces = await backend.listWorkspaces(nsId);
          return rpcOk(id, toolJsonResult({ workspaces }));
        }
        case "create_workspace": {
          const created = await backend.createWorkspace(
            nsId,
            String(args.title ?? "Untitled Exploration"),
            String(args.rootQuestion ?? "")
          );
          return rpcOk(id, toolJsonResult(created));
        }
        case "orient": {
          const view = await backend.orient(nsId, String(args.workspaceId ?? ""));
          return rpcOk(id, toolJsonResult(view));
        }
        case "fork": {
          const res = await backend.fork(
            nsId,
            String(args.workspaceId ?? ""),
            Number(args.expectedRev),
            String(args.question ?? ""),
            (args.options ?? []) as ForkOptionInput[],
            args.decisionId !== undefined ? Number(args.decisionId) : undefined
          );
          return rpcOk(
            id,
            toolJsonResult(
              res.ok
                ? {
                    ok: true,
                    rev: res.rev,
                    decisionId: res.decisionId,
                    createdOptionIds: res.createdOptionIds,
                    cursor: res.snapshot?.state.cursor,
                  }
                : { ok: false, error: res.error, rev: res.rev },
              !res.ok
            )
          );
        }
        case "choose": {
          const res = await backend.choose(
            nsId,
            String(args.workspaceId ?? ""),
            Number(args.expectedRev),
            Number(args.optionId),
            args.rationale !== undefined ? String(args.rationale) : ""
          );
          return rpcOk(
            id,
            toolJsonResult(
              res.ok
                ? {
                    ok: true,
                    rev: res.rev,
                    decisionId: res.decisionId,
                    createdOptionIds: res.createdOptionIds,
                    cursor: res.snapshot?.state.cursor,
                  }
                : { ok: false, error: res.error, rev: res.rev },
              !res.ok
            )
          );
        }
        case "observe": {
          const res = await backend.observe(
            nsId,
            String(args.workspaceId ?? ""),
            Number(args.expectedRev),
            {
              nodeKind: args.nodeKind as ObserveInput["nodeKind"],
              nodeId: args.nodeId !== undefined ? Number(args.nodeId) : undefined,
              obsType: args.obsType as ObserveInput["obsType"],
              summary: args.summary !== undefined ? String(args.summary) : undefined,
              payload: (args.payload as Record<string, unknown>) ?? undefined,
              visibility: args.visibility as ObserveInput["visibility"],
              addAssumptions: args.addAssumptions as ObserveInput["addAssumptions"],
              updateAssumptions:
                args.updateAssumptions as ObserveInput["updateAssumptions"],
            }
          );
          return rpcOk(
            id,
            toolJsonResult(
              res.ok
                ? {
                    ok: true,
                    rev: res.rev,
                    revChanged: res.revChanged,
                    createdAssumptionIds: res.createdAssumptionIds,
                    summary: res.snapshot?.summary,
                  }
                : { ok: false, error: res.error, rev: res.rev },
              !res.ok
            )
          );
        }
        case "backtrack": {
          const res = await backend.backtrack(
            nsId,
            String(args.workspaceId ?? ""),
            Number(args.expectedRev),
            {
              targetDepth: Number(args.targetDepth),
              disposition: String(args.disposition) as BacktrackInput["disposition"],
              reason: args.reason !== undefined ? String(args.reason) : "",
              learnedConstraint:
                args.learnedConstraint !== undefined
                  ? String(args.learnedConstraint)
                  : undefined,
              pivotToOptionId:
                args.pivotToOptionId !== undefined
                  ? Number(args.pivotToOptionId)
                  : undefined,
              pivotRationale:
                args.pivotRationale !== undefined
                  ? String(args.pivotRationale)
                  : undefined,
            }
          );
          return rpcOk(
            id,
            toolJsonResult(
              res.ok
                ? {
                    ok: true,
                    rev: res.rev,
                    cursor: res.snapshot?.state.cursor,
                    activePath: res.snapshot?.state.activePath,
                  }
                : { ok: false, error: res.error, rev: res.rev },
              !res.ok
            )
          );
        }
        case "reopen": {
          const res = await backend.reopen(
            nsId,
            String(args.workspaceId ?? ""),
            Number(args.expectedRev),
            Number(args.optionId),
            String(args.newEvidence ?? "")
          );
          return rpcOk(
            id,
            toolJsonResult(
              res.ok
                ? { ok: true, rev: res.rev }
                : { ok: false, error: res.error, rev: res.rev },
              !res.ok
            )
          );
        }
        case "conclude": {
          const res = await backend.conclude(
            nsId,
            String(args.workspaceId ?? ""),
            Number(args.expectedRev),
            args.summary !== undefined ? String(args.summary) : ""
          );
          return rpcOk(
            id,
            toolJsonResult(
              res.ok
                ? {
                    ok: true,
                    rev: res.rev,
                    concludedOptionId: res.snapshot?.state.concludedOptionId,
                  }
                : { ok: false, error: res.error, rev: res.rev },
              !res.ok
            )
          );
        }
        case "resolve_steer": {
          const res = await backend.resolveSteer(
            nsId,
            String(args.workspaceId ?? ""),
            Number(args.expectedRev),
            Number(args.steerId),
            args.explanation !== undefined ? String(args.explanation) : ""
          );
          return rpcOk(
            id,
            toolJsonResult(
              res.ok
                ? { ok: true, rev: res.rev }
                : { ok: false, error: res.error, rev: res.rev },
              !res.ok
            )
          );
        }
        default:
          return rpcErr(id, -32601, `Unknown tool: ${toolName}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return rpcOk(id, toolJsonResult({ ok: false, error: msg }, true));
    }
  }

  return rpcErr(id, -32601, `Method not found: ${String(method)}`);
}
