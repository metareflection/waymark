# Waymark

[![LemmaScript verified](https://img.shields.io/github/actions/workflow/status/metareflection/waymark/verify.yml?branch=main&label=LemmaScript%20verified)](https://github.com/metareflection/waymark/actions/workflows/verify.yml)

**Explicit decision landscapes via MCP.** Watch an AI agent map its forks, options, assumptions, and backtracks in real time — and steer the exploration directly from your browser at **[waymark.reflective.ink](https://waymark.reflective.ink)**.

See [design.md](./design.md) for the data model, invariants, and privacy design.

Built with Gemini 4 Neon (High) in Antigravity.

---

## What It Does

- **Explicit Search & Backtracking:** Connected agents externalize their search over MCP (`list_workspaces`, `create_workspace`, `orient`, `fork`, `choose`, `observe`, `backtrack`, `reopen`, `conclude`, `resolve_steer`). Abandoned branches stay visible as `pruned` (with an explicit reason) or `deferred` rather than silently disappearing.
- **Assumptions & Nogood Cascades:** Options can declare the assumptions they depend on. Falsifying an assumption automatically invalidates every dependent option across the tree, and **What-If Falsify** lets you preview that cascade in the browser before committing.
- **Live Human Steering:** Click any node to **Pin** a branch (preventing the agent from backtracking past it), **Veto** an option, **Direct** the agent toward an unexplored frontier option, or **Inject** an option the agent didn't consider.
- **Time-Travel Replay:** Scrub through the exploration history step by step to see how the landscape evolved.
- **Zero-Login Private Spaces & Redacted Sharing:** Create an isolated private space with a single click (`#ns=...` capability bookmark, no accounts). Share individual explorations via revocable read-only links (`/v/<wsId>#k=...`) in **structural-only** mode (stripping `private` observations and raw payloads) or **full** mode, or export traces as JSON.

---

## Connect Your AI Agent

1. **Create a Private Space:** Open [waymark.reflective.ink](https://waymark.reflective.ink) (or your own deployment) and click **Create Private Space (Zero Login)**. Save your `#ns=...` bookmark URL — the secret stays in the URL hash fragment and is never sent in server logs.
2. **Add the MCP Server:** Click **Connect Agent (MCP)** in the top bar and copy the snippet for your client:
   - **Antigravity / Cursor / Windsurf:** paste the JSON block into `mcp_config.json`.
   - **Claude Code:** run the `claude mcp add --transport http waymark ...` command.
   - **Codex CLI:** add `[mcp_servers.waymark]` to `~/.codex/config.toml` (or run `export WAYMARK_TOKEN="<token>" && codex mcp add waymark --url https://waymark.reflective.ink/mcp --bearer-token-env-var WAYMARK_TOKEN`).
3. **Optional Reflective Skill:** Copy [skill/SKILL.md](./skill/SKILL.md) into your skills folder (e.g., `.agents/skills/waymark/SKILL.md`) for stronger habits around framing forks, marking sensitive observations `private`, and checking `orient()`. *(Most MCP-capable agents can also use the tools directly without installing a skill.)*

Then give your agent a task (or paste the starter prompt from the **Connect Agent** modal) and watch the decision landscape populate in real time.

---

## Architecture & Stack

- **State Machine & Protocol Checks (`core/`, `specs/`):** Pure TypeScript core (`core/src/landscape.ts`) checked with [LemmaScript](https://github.com/midspiral/LemmaScript) (Dafny backend, 132 VCs), wrapped with fail-closed `lsc guard` runtime precondition checks (`core/src/landscape.guarded.ts` enforced via `core/src/ops.ts`), and paired with a [Quint](https://quint-lang.org/) multi-actor human ↔ agent protocol (`lemmascript-quint` contract emission, mutation testing, TLC exhaustive verification, and 1,860-step MBT) covering structural invariants: tree acyclicity, append-only history, human pin/veto authority, nogood cascades, and revision fencing.
- **Backend & Hosting (`worker/`):** Cloudflare Workers with SQLite-backed Durable Objects (`NamespaceDO` per user space, `WorkspaceDO` per exploration — no global workspace table), stateless Streamable HTTP `POST /mcp` (`405` on `GET`/`DELETE`), Hibernatable WebSockets, and split 256-bit SHA-256 capability tokens.
- **Frontend (`web/`):** React + Vite + Tailwind SPA served via Workers Static Assets, importing `core/src/ops.ts` directly for client-side time-travel replay and what-if simulation.

---

## Self-Hosting (Cloudflare Workers)

A single `wrangler deploy` uploads **both** the Worker (`NamespaceDO` + `WorkspaceDO` + `/mcp`) and the built React UI (`web/dist`) on the same origin.

```sh
# 1. Install all dependencies
npm run install:all

# 2. Authenticate Wrangler with your Cloudflare account (once)
npm --prefix worker exec wrangler login

# 3. Build web/dist and deploy Worker + Durable Objects + Static Assets
npm run deploy
```

**Custom domain** (`waymark.reflective.ink`): attach a Custom Domain in the Cloudflare Dashboard, or add a route in `worker/wrangler.toml`:

```toml
routes = [{ pattern = "waymark.reflective.ink", custom_domain = true }]
```

*(SQLite-backed Durable Objects via `new_sqlite_classes` work on both Cloudflare Free and Paid Workers plans.)*

---

## Local Development

### Option A — Full Cloudflare Stack Locally (`:8787`)
Runs the Worker, Durable Objects, Hibernatable WebSockets, `/mcp`, and built UI (`web/dist`) together on one port:

```sh
npm run build:web
cd worker && npm run dev   # http://127.0.0.1:8787 (UI + /api/* + /mcp)
```

### Option B — Node + SQLite + Vite Hot Reload (`:3004` + `:5175`)
Best when iterating on the React UI (`web/vite.config.ts` proxies `/api` and `/mcp` to `127.0.0.1:3004`):

```sh
# Terminal 1: local Node + node:sqlite server (API + SSE + /mcp)
cd worker && npm run dev:local

# Terminal 2: Vite React dev server with HMR
cd web && npm run dev          # http://127.0.0.1:5175
```

---

## Verification & Test Suite

```sh
# Run the full verification & test suite (same as GitHub Actions CI)
npm run verify:all

# Or run individual stages:
npm run verify:dafny         # LemmaScript / Dafny proof verification (132 VCs, 0 errors)
npm run verify:quint:emit    # Emit & typecheck Quint contracts from core/src/landscape.ts
npm run verify:quint:sim     # 500-trace Quint simulation against Safety
npm run verify:quint:tlc     # Exhaustive TLC verification on finite instance (specs/landscape_exhaustive.qnt)
npm run verify:quint:mutate  # Quint clause-level mutation checking against Safety
npm run test:core
npm run test:mbt
npm run typecheck:core
npm run typecheck:worker
npm run test:worker
npm run typecheck:web
npm run build:web
npm run check:worker         # Wrangler Worker + Durable Objects + static assets dry-run bundle check
```
