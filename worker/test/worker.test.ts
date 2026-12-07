import { test } from "node:test";
import assert from "node:assert/strict";
import { NodeSqliteBackend } from "../src/node-backend.js";
import { handleApiRequest } from "../src/router.js";
import type { WorkspaceSnapshot } from "../src/types.js";

async function reqJson(
  backend: NodeSqliteBackend,
  method: string,
  path: string,
  body?: unknown,
  token?: string
) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers["authorization"] = `Bearer ${token}`;
  const req = new Request(`https://waymark.test${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await handleApiRequest(req, backend);
  assert.ok(res, `Expected response for ${method} ${path}`);
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    json: text ? JSON.parse(text) : null,
  };
}

async function mcpCall(
  backend: NodeSqliteBackend,
  token: string,
  toolName: string,
  args: Record<string, unknown> = {}
) {
  const res = await reqJson(
    backend,
    "POST",
    "/mcp",
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    },
    token
  );
  assert.equal(res.status, 200);
  const content = res.json.result.content[0].text;
  return {
    isError: Boolean(res.json.result.isError),
    data: JSON.parse(content),
  };
}

test("end-to-end MCP workflow, human steering, pin conflicts, namespace isolation, and redacted sharing", async () => {
  const backend = new NodeSqliteBackend(":memory:");
  try {
    // 1. GET /mcp must return 405 Method Not Allowed (stateless Streamable HTTP)
    const getMcp = await handleApiRequest(
      new Request("https://waymark.test/mcp", { method: "GET" }),
      backend
    );
    assert.equal(getMcp?.status, 405);
    assert.equal(getMcp?.headers.get("allow"), "POST");

    // 2. Create two isolated namespaces A and B
    const nsA = await reqJson(backend, "POST", "/api/namespaces");
    assert.equal(nsA.status, 201);
    const tokenA: string = nsA.json.token;

    const nsB = await reqJson(backend, "POST", "/api/namespaces");
    assert.equal(nsB.status, 201);
    const tokenB: string = nsB.json.token;

    // 3. MCP initialize (negotiating 2025-06-18), notifications/initialized (202 empty), & tools/list
    const initRes = await reqJson(
      backend,
      "POST",
      "/mcp",
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18" },
      },
      tokenA
    );
    assert.equal(initRes.json.result.serverInfo.name, "waymark");
    assert.equal(initRes.json.result.protocolVersion, "2025-06-18");

    const notifRes = await reqJson(
      backend,
      "POST",
      "/mcp",
      { jsonrpc: "2.0", method: "notifications/initialized" },
      tokenA
    );
    assert.equal(notifRes.status, 202);
    assert.equal(notifRes.json, null);

    const listToolsRes = await reqJson(
      backend,
      "POST",
      "/mcp",
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      tokenA
    );
    assert.equal(listToolsRes.json.result.tools.length, 10);

    // 4. Agent creates a workspace in Namespace A via MCP
    const created = await mcpCall(backend, tokenA, "create_workspace", {
      title: "Storage Engine Exploration",
      rootQuestion: "How should Waymark store per-workspace state?",
    });
    assert.equal(created.isError, false);
    const wsId: string = created.data.workspaceId;

    // 5. Cross-namespace isolation: Namespace B cannot list, GET, or MCP-orient Namespace A's workspace
    const listB = await reqJson(backend, "GET", "/api/workspaces", undefined, tokenB);
    assert.equal(listB.json.workspaces.length, 0);

    const peekB = await reqJson(backend, "GET", `/api/workspaces/${wsId}`, undefined, tokenB);
    assert.equal(peekB.status, 404);

    const orientB = await mcpCall(backend, tokenB, "orient", { workspaceId: wsId });
    assert.equal(orientB.isError, true);

    // 6. Agent adds assumption A0 + records one structural and one PRIVATE observation
    const obs1 = await mcpCall(backend, tokenA, "observe", {
      workspaceId: wsId,
      expectedRev: 0,
      summary: "Private local path /Users/alice/secret-repo/db.ts",
      obsType: "file_span",
      payload: { path: "/Users/alice/secret-repo/db.ts", line: 42 },
      visibility: "private",
      addAssumptions: [
        { title: "DO SQLite supports full synchronous SQL", rationale: "Needed for pure apply()" },
      ],
    });
    assert.equal(obs1.isError, false);
    assert.deepEqual(obs1.data.createdAssumptionIds, [0]);
    assert.equal(obs1.data.revChanged, true);
    let rev = obs1.data.rev;

    const obs2 = await mcpCall(backend, tokenA, "observe", {
      workspaceId: wsId,
      expectedRev: rev,
      summary: "Benchmarked single-DO write latency at <2ms",
      obsType: "note",
      visibility: "structural",
    });
    assert.equal(obs2.isError, false);
    assert.equal(obs2.data.rev, rev);
    assert.equal(obs2.data.revChanged, false);
    assert.deepEqual(obs2.data.createdAssumptionIds, []);

    // 7. Agent forks two options under D0: O0 (relies on A0) and O1 (KV store)
    const fork1 = await mcpCall(backend, tokenA, "fork", {
      workspaceId: wsId,
      expectedRev: rev,
      question: "Pick state backend",
      options: [
        { title: "SQLite Durable Object", rationale: "Strong consistency", assumptionIds: [0] },
        { title: "Global KV Table", rationale: "Eventual consistency", assumptionIds: [] },
      ],
    });
    assert.equal(fork1.isError, false);
    assert.equal(fork1.data.decisionId, 0);
    assert.deepEqual(fork1.data.createdOptionIds, [0, 1]);
    rev = fork1.data.rev;

    // 8. Agent chooses O0
    const ch1 = await mcpCall(backend, tokenA, "choose", {
      workspaceId: wsId,
      expectedRev: rev,
      optionId: 0,
      rationale: "Strict serialization fits verified apply()",
    });
    assert.equal(ch1.isError, false);
    rev = ch1.data.rev;

    // 9. Human pins O0 via UI REST API
    const pinRes = await reqJson(
      backend,
      "POST",
      `/api/workspaces/${wsId}/actions`,
      { type: "set_pin", expectedRev: rev, optionId: 0, pinned: true },
      tokenA
    );
    assert.equal(pinRes.status, 200);
    const revBeforePin = rev;
    rev = pinRes.json.rev;

    // 10. Stale revision attempt from agent is cleanly rejected
    const staleAttempt = await mcpCall(backend, tokenA, "conclude", {
      workspaceId: wsId,
      expectedRev: revBeforePin,
      summary: "Stale conclude",
    });
    assert.equal(staleAttempt.isError, true);

    // 11. Agent cannot backtrack past pinned O0
    const blockedBt = await mcpCall(backend, tokenA, "backtrack", {
      workspaceId: wsId,
      expectedRev: rev,
      targetDepth: 0,
      disposition: "pruned",
      reason: "Trying to abandon pinned branch",
    });
    assert.equal(blockedBt.isError, true);

    // 12. Human adds blocking steer, then unpins O0 so agent can pivot
    const steerRes = await reqJson(
      backend,
      "POST",
      `/api/workspaces/${wsId}/actions`,
      { type: "add_steer", expectedRev: rev, kind: "direct", targetId: 1, message: "Evaluate O1 too" },
      tokenA
    );
    assert.equal(steerRes.status, 200);
    rev = steerRes.json.rev;

    // Orient surfaces open human steer cleanly
    const orientView = await mcpCall(backend, tokenA, "orient", { workspaceId: wsId });
    assert.equal(orientView.data.openSteers.length, 1);
    assert.equal(orientView.data.openSteers[0].message, "Evaluate O1 too");

    // Agent cannot conclude while blocking steer is open
    const blockedConclude = await mcpCall(backend, tokenA, "conclude", {
      workspaceId: wsId,
      expectedRev: rev,
    });
    assert.equal(blockedConclude.isError, true);

    // Agent resolves steer and concludes
    const resSteer = await mcpCall(backend, tokenA, "resolve_steer", {
      workspaceId: wsId,
      expectedRev: rev,
      steerId: 0,
      explanation: "Evaluated O1 tradeoffs; KV lacks strong serialization.",
    });
    assert.equal(resSteer.isError, false);
    rev = resSteer.data.rev;

    const concluded = await mcpCall(backend, tokenA, "conclude", {
      workspaceId: wsId,
      expectedRev: rev,
      summary: "SQLite Durable Object selected and verified.",
    });
    assert.equal(concluded.isError, false);

    // 13. Redacted read-only share link: structural_only strips private observations!
    const shareRes = await reqJson(
      backend,
      "POST",
      `/api/workspaces/${wsId}/share`,
      { action: "enable", mode: "structural_only" },
      tokenA
    );
    assert.equal(shareRes.status, 200);
    const viewSecret: string = shareRes.json.viewSecret;

    const viewerSnapRes = await reqJson(
      backend,
      "GET",
      `/api/share/${wsId}`,
      undefined,
      viewSecret
    );
    assert.equal(viewerSnapRes.status, 200);
    const viewerSnap = viewerSnapRes.json as WorkspaceSnapshot;
    assert.equal(viewerSnap.role, "viewer");
    assert.equal(viewerSnap.redaction, "structural_only");
    assert.equal(viewerSnap.share.viewSecret, undefined);
    assert.equal(viewerSnap.observations.length, 1);
    assert.equal(viewerSnap.observations[0].summary, "Benchmarked single-DO write latency at <2ms");

    // Owner sees both observations AND the persisted share viewSecret
    const ownerSnapRes = await reqJson(
      backend,
      "GET",
      `/api/workspaces/${wsId}`,
      undefined,
      tokenA
    );
    const ownerSnap = ownerSnapRes.json as WorkspaceSnapshot;
    assert.equal(ownerSnap.observations.length, 2);
    assert.equal(ownerSnap.share.enabled, true);
    assert.equal(ownerSnap.share.viewSecret, viewSecret);

    // Exported JSON strips viewSecret so downloads never leak share links
    const exportRes = await reqJson(
      backend,
      "GET",
      `/api/workspaces/${wsId}/export?mode=full`,
      undefined,
      tokenA
    );
    assert.equal(exportRes.status, 200);
    assert.equal((exportRes.json as WorkspaceSnapshot).share.viewSecret, undefined);

    // Updating share mode preserves the existing link without rotating it
    const updateModeRes = await reqJson(
      backend,
      "POST",
      `/api/workspaces/${wsId}/share`,
      { action: "enable", mode: "full" },
      tokenA
    );
    assert.equal(updateModeRes.status, 200);
    assert.equal(updateModeRes.json.viewSecret, viewSecret);

    const viewerFullRes = await reqJson(
      backend,
      "GET",
      `/api/share/${wsId}`,
      undefined,
      viewSecret
    );
    assert.equal(viewerFullRes.status, 200);
    assert.equal((viewerFullRes.json as WorkspaceSnapshot).observations.length, 2);

    // Revoke share link -> immediately 403 and clears stored viewSecret
    const revokeRes = await reqJson(
      backend,
      "POST",
      `/api/workspaces/${wsId}/share`,
      { action: "revoke" },
      tokenA
    );
    assert.equal(revokeRes.status, 200);

    const ownerAfterRevoke = (
      await reqJson(backend, "GET", `/api/workspaces/${wsId}`, undefined, tokenA)
    ).json as WorkspaceSnapshot;
    assert.equal(ownerAfterRevoke.share.enabled, false);
    assert.equal(ownerAfterRevoke.share.viewSecret, undefined);

    const revokedAttempt = await reqJson(
      backend,
      "GET",
      `/api/share/${wsId}`,
      undefined,
      viewSecret
    );
    assert.equal(revokedAttempt.status, 403);

    // Delete workspace permanently
    const delRes = await reqJson(
      backend,
      "DELETE",
      `/api/workspaces/${wsId}`,
      undefined,
      tokenA
    );
    assert.equal(delRes.status, 200);
    const afterDel = await reqJson(backend, "GET", "/api/workspaces", undefined, tokenA);
    assert.equal(afterDel.json.workspaces.length, 0);
  } finally {
    backend.close();
  }
});

test("atomicity: rejected fork and observe leave rootQuestion, decisions, options, and assumptions untouched", async () => {
  const backend = new NodeSqliteBackend(":memory:");
  try {
    const ns = await reqJson(backend, "POST", "/api/namespaces");
    const token: string = ns.json.token;

    const origQuestion = "Original workspace root framing";
    const created = await mcpCall(backend, token, "create_workspace", {
      title: "Atomicity Test",
      rootQuestion: origQuestion,
    });
    const wsId: string = created.data.workspaceId;

    // 1. Rejected fork at D0 with invalid assumptionId must NOT overwrite rootQuestion or add partial options
    const badFork = await mcpCall(backend, token, "fork", {
      workspaceId: wsId,
      expectedRev: 0,
      question: "How to specify and prove reachable?",
      options: [
        { title: "Valid option first", assumptionIds: [] },
        { title: "Invalid assumption second", assumptionIds: [99] },
      ],
    });
    assert.equal(badFork.isError, true);
    assert.match(badFork.data.error, /Invalid assumptionIds \[99\]/);

    const snapAfterBadFork = (
      await reqJson(backend, "GET", `/api/workspaces/${wsId}`, undefined, token)
    ).json as WorkspaceSnapshot;
    assert.equal(snapAfterBadFork.rootQuestion, origQuestion);
    assert.equal(snapAfterBadFork.decisionsMeta[0].title, origQuestion);
    assert.equal(snapAfterBadFork.state.rev, 0);
    assert.equal(snapAfterBadFork.state.options.length, 0);

    // 2. Successful fork at D0 preserves non-empty rootQuestion from create_workspace
    const goodFork = await mcpCall(backend, token, "fork", {
      workspaceId: wsId,
      expectedRev: 0,
      question: "Different fork question wording",
      options: [{ title: "Approach A" }, { title: "Approach B" }],
    });
    assert.equal(goodFork.isError, false);
    let rev: number = goodFork.data.rev;

    const snapAfterGoodFork = (
      await reqJson(backend, "GET", `/api/workspaces/${wsId}`, undefined, token)
    ).json as WorkspaceSnapshot;
    assert.equal(snapAfterGoodFork.rootQuestion, origQuestion);
    assert.equal(snapAfterGoodFork.decisionsMeta[0].title, origQuestion);

    // 3. Rejected sub-decision fork from at_option must NOT leave an orphan Decision D1 behind
    const chosen = await mcpCall(backend, token, "choose", {
      workspaceId: wsId,
      expectedRev: rev,
      optionId: 0,
    });
    assert.equal(chosen.isError, false);
    rev = chosen.data.rev;

    const badSubFork = await mcpCall(backend, token, "fork", {
      workspaceId: wsId,
      expectedRev: rev,
      question: "Sub-decision that should roll back",
      options: [{ title: "Bad sub-option", assumptionIds: [5] }],
    });
    assert.equal(badSubFork.isError, true);

    const snapAfterBadSub = (
      await reqJson(backend, "GET", `/api/workspaces/${wsId}`, undefined, token)
    ).json as WorkspaceSnapshot;
    assert.equal(snapAfterBadSub.state.rev, rev);
    assert.equal(snapAfterBadSub.state.decisions.length, 1);
    assert.deepEqual(snapAfterBadSub.state.cursor, { tag: "at_option", optionId: 0 });

    // 4. Rejected observe (valid addAssumptions + bad updateAssumptions) must NOT persist partial assumption or observation
    const badObs = await mcpCall(backend, token, "observe", {
      workspaceId: wsId,
      expectedRev: rev,
      summary: "Should not be stored",
      addAssumptions: [{ title: "Temp assumption" }],
      updateAssumptions: [{ assumptionId: 42, status: "falsified" }],
    });
    assert.equal(badObs.isError, true);
    assert.match(badObs.data.error, /Assumption A42 does not exist/);

    const snapAfterBadObs = (
      await reqJson(backend, "GET", `/api/workspaces/${wsId}`, undefined, token)
    ).json as WorkspaceSnapshot;
    assert.equal(snapAfterBadObs.state.rev, rev);
    assert.equal(snapAfterBadObs.state.assumptions.length, 0);
    assert.equal(snapAfterBadObs.observations.length, 0);
  } finally {
    backend.close();
  }
});
