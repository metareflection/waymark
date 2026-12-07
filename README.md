# Waymark

**Explicit Decision Landscapes for Reflective AI Agents** — an MCP-connected workbench backed by a [LemmaScript](https://github.com/midspiral/LemmaScript)-checked TypeScript state machine (132 Dafny VCs), a [Quint](https://quint-lang.org/) multi-actor human ↔ agent protocol (`lemmascript-quint` contract emission, mutation testing, and 1,860-step MBT), and **Cloudflare Workers + SQLite Durable Objects** with zero-login capability-based privacy. *(Formal checks cover the structural state-machine and steering-protocol invariants, not the semantic truth of an agent's prose.)*

See [design.md](./design.md) for the complete formal data model, invariants **I1–I8**, transition laws **M1–M5**, and privacy architecture.

Built with Gemini 4 Neon (High) in Antigravity.

---

## Highlights

- **Reflective MCP Server (`POST /mcp`):** Stateless Streamable HTTP JSON-RPC (`405` on `GET`/`DELETE`) exposing `list_workspaces`, `create_workspace`, `orient`, `fork`, `choose`, `observe`, `backtrack`, `reopen`, `conclude`, and `resolve_steer`.
- **LemmaScript-Verified Core (`core/src/landscape.ts`):** Proves strict alternating tree acyclicity (non-recursive creation-sequence ordering), append-only exploration (no silent erasure on backtrack), human `Pin`/`Veto` authority, automatic nogood cascades when an `Assumption` is falsified, role attenuation (`human` / `agent` / `viewer`), and conclusion soundness.
- **Zero-Login Private Spaces (`worker/`):** One SQLite-backed `NamespaceDO` per user space and one SQLite-backed `WorkspaceDO` per exploration, authenticated by split 256-bit capability tokens (`<nsId>.<nsSecret>`). No global workspace table.
- **Revocable Read-Only Share Links & Redaction:** Share any exploration via `/v/<wsId>#k=<viewSecret>` in `structural_only` (strips `private` observations & raw payloads for grant/paper sharing) or `full` mode.
- **Live Browser Workbench (`web/`):** Real-time WebSocket/SSE landscape tree, one-click human steering (`Pin`, `Veto`, `Explore Next`, `Inject Option`, `Backtrack`), client-side **Time-Travel Replay** (`replayEvents`), and non-destructive **What-If Falsify Assumption** simulation (`previewFalsifyAssumption`).

---

## 1. Deploy to Cloudflare Workers (UI + API + MCP in One Deploy)

A single `wrangler deploy` uploads **both** the Worker (`NamespaceDO` + `WorkspaceDO` + `/mcp`) and the built React UI (`web/dist`) on the same origin.

```sh
# 1. Install all dependencies
npm run install:all

# 2. Authenticate Wrangler with your Cloudflare account (once)
npm --prefix worker exec wrangler login

# 3. Build web/dist and deploy Worker + Durable Objects + Static Assets
npm run deploy
```

**Custom domain** (`waymark.reflective.ink`): add a custom domain route in `worker/wrangler.toml`:

```toml
routes = [{ pattern = "waymark.reflective.ink", custom_domain = true }]
```

*(SQLite-backed Durable Objects via `new_sqlite_classes` work on both Cloudflare Free and Paid Workers plans.)*

---

## 2. Connect Your AI Agent (3 Steps)

1. **Create a Private Space:** Open your deployed Waymark URL (or local URL) and click **Create Private Space (Zero Login)**. Save your `#ns=...` bookmark URL — the secret lives in the hash fragment and is never sent in server logs.
2. **Add the MCP Server:** Click **Connect Agent (MCP)** in the top bar and copy the snippet for your client:
   - **Antigravity / Cursor / Windsurf:** paste the JSON block into `mcp_config.json`.
   - **Claude Code:** run the `claude mcp add --transport http waymark ...` command.
   - **Codex CLI:** add `[mcp_servers.waymark]` to `~/.codex/config.toml` (or run `export WAYMARK_TOKEN="<token>" && codex mcp add waymark --url https://waymark.reflective.ink/mcp --bearer-token-env-var WAYMARK_TOKEN`).
3. **Install the Reflective Skill *(Recommended)*:** Copy [skill/SKILL.md](./skill/SKILL.md) into your workspace or global skills folder (e.g., `.agents/skills/waymark/SKILL.md`) so the agent automatically frames forks before committing, records assumptions, backtracks explicitly with reasons, and checks `orient()` for your live pins, vetoes, and steers.

Then give your agent a task (or paste the starter prompt from the **Connect Agent** modal) and watch the decision landscape populate in real time.

---

## 3. Local Development

### Option A — Full Cloudflare Stack Locally (`:8787`)
Runs the real Worker, Durable Objects, Hibernatable WebSockets, `/mcp`, and built UI (`web/dist`) together on one port:

```sh
npm run build:web
cd worker && npm run dev   # http://127.0.0.1:8787 (UI + /api/* + /mcp)
```

### Option B — Fast Node + SQLite + Vite Hot Reload (`:3004` + `:5175`)
Best when iterating on the React UI (`web/vite.config.ts` proxies `/api` and `/mcp` to `127.0.0.1:3004`):

```sh
# Terminal 1: local Node + node:sqlite server (API + SSE + /mcp)
cd worker && npm run dev:local

# Terminal 2: Vite React dev server with HMR
cd web && npm run dev          # http://127.0.0.1:5175
```

---

## 4. Verification & Test Suite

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
