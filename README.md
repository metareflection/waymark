# Waymark

**Verified Explicit Decision Landscapes for Reflective AI Agents** — backed by a [LemmaScript](https://github.com/midspiral/LemmaScript)-verified TypeScript state machine (132 Dafny VCs), a [Quint](https://quint-lang.org/)-verified multi-actor human ↔ agent protocol (`lemmascript-quint` contract emission, mutation testing, and 1,860-step MBT), and **Cloudflare Workers + SQLite Durable Objects** with zero-login capability-based privacy.

See [design.md](./design.md) for the complete formal data model, invariants **I1–I8**, transition laws **M1–M5**, and privacy architecture.

## Highlights

- **Reflective MCP Server (`POST /mcp`):** Stateless Streamable HTTP JSON-RPC (`405` on `GET`/`DELETE`) exposing `list_workspaces`, `create_workspace`, `orient`, `fork`, `choose`, `observe`, `backtrack`, `reopen`, `conclude`, and `resolve_steer`.
- **LemmaScript-Verified Core (`core/src/landscape.ts`):** Proves strict alternating tree acyclicity (non-recursive creation-sequence ordering), append-only exploration (no silent erasure on backtrack), human `Pin`/`Veto` authority, automatic nogood cascades when an `Assumption` is falsified, role attenuation (`human` / `agent` / `viewer`), and conclusion soundness.
- **Zero-Login Private Spaces (`worker/`):** One SQLite-backed `NamespaceDO` per user space and one SQLite-backed `WorkspaceDO` per exploration, authenticated by split 256-bit capability tokens (`<id>.<secret>`). No global workspace table.
- **Revocable Read-Only Share Links & Redaction:** Share any exploration via `/v/<wsId>#k=<viewSecret>` in `structural_only` (strips `private` observations & raw payloads for grant/paper sharing) or `full` mode.
- **Live Browser Workbench (`web/`):** Real-time WebSocket/SSE landscape tree, one-click human steering (`Pin`, `Veto`, `Explore Next`, `Inject Option`, `Backtrack`), verified client-side **Time-Travel Replay** (`replayEvents`), and non-destructive **What-If Falsify Assumption** simulation (`previewFalsifyAssumption`).

## Quick Start

```sh
# Install root, worker, and web dependencies
npm run install:all

# Run the full verification & test suite
npm run test:core
npm run test:mbt
npm run test:worker
npm run build:web

# Local mode (Node + SQLite on 127.0.0.1:3004, Vite dev UI on :5175)
cd worker && npm run dev:local
# in another terminal:
cd web && npm run dev

# Or run on Cloudflare Workers locally / deploy to Cloudflare
cd worker && npm run dev      # wrangler dev
cd worker && npm run deploy   # wrangler deploy
```

## Verification Commands

```sh
dafny verify --unicode-char:true core/src/landscape.dfy
npm run verify:quint:emit     # emit + typecheck specs/landscape.contracts.qnt
npm run verify:quint:mutate   # challenge guard sub-conjuncts against Safety
npm run verify:quint:tlc      # exhaustive TLC verification (specs/landscape_exhaustive.qnt)
npm run test:mbt              # 1,860-step quint-connect MBT against TypeScript store
```
