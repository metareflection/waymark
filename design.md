# Waymark — Explicit Decision Landscapes (v1 Design)

Waymark is an MCP-connected web workbench where an AI agent reflectively externalizes its search and decision process (forks, options, assumptions, dead ends, backtracks) while a human visually monitors and steers the landscape in real time.

Its structural state machine is checked in **LemmaScript** (Dafny backend), its multi-actor human ↔ agent protocol is checked in **Quint** via `lemmascript-quint` (these checks cover tree/history/authority invariants, not the semantic truth of an agent's prose), and it deploys to **Cloudflare Workers + SQLite Durable Objects** with zero-login capability-based privacy.

---

## 1. Architecture & Verification Boundary

```mermaid
flowchart LR
  Agent["External Agent (Antigravity / Claude Code)"] -->|"POST /mcp (Bearer nsId.nsSecret)"| Worker["Cloudflare Worker"]
  Browser["Human / Viewer Browser"] -->|"HTTPS + WebSocket (#k=secret)"| Worker
  Worker --> NS["NamespaceDO (1 per user space)"]
  Worker --> WS["WorkspaceDO (1 per exploration)"]
  WS --> Core["LemmaScript Core (core/src/landscape.ts)"]
  Browser -.->|"Client-side Replay & What-If"| Core
```

State is split into two layers:
- **Verified Kernel (`core/src/landscape.ts`)**: Pure, total TypeScript state machine operating over dense integer IDs, enums, flags, and dependency lists. Contains **zero** `null`/`undefined` or floating-point arithmetic so every type and contract emits cleanly through `lemmascript-quint`.
- **Metadata & Payload Layer (`WorkspaceDO` SQLite)**: Stores human-readable text (titles, rationales, typed observation payloads like `note`, `file_span`, `command_result`, `url`), timestamps, and per-observation `visibility: "structural" | "private"` flags for redacted sharing.

---

## 2. Formal Data Model (`core/src/landscape.ts`)

All records live in append-only arrays indexed by their `id` (`0 .. arr.length - 1`). A shared monotonic `nextSeq` counter timestamps creation of every `Decision` and `Option` so tree acyclicity holds as a non-recursive structural invariant.

```ts
export type OptId =
  | { tag: "absent" }
  | { tag: "present"; id: number };

export type ActorRole = "human" | "agent" | "viewer";

export type AssumptionStatus = "tentative" | "confirmed" | "falsified";

export type OptionStatus =
  | "open"        // unexplored frontier
  | "chosen"      // currently on activePath
  | "deferred"    // parked via backtrack; resumable without reopen
  | "pruned"      // dead end with explicit reason; requires explicit Reopen
  | "invalidated"; // auto-marked when a depended-on Assumption is falsified

export type SteerKind =
  | "direct"          // human asks agent to explore target OptionId next
  | "force_backtrack" // human asks agent to backtrack to target depth/DecisionId
  | "note";           // non-blocking human annotation

export type SteerStatus = "open" | "resolved";

export type Cursor =
  | { tag: "at_decision"; decisionId: number }
  | { tag: "at_option"; optionId: number };

export interface DecisionRecord {
  id: number;
  parentOptionId: OptId; // absent iff id === 0 (root decision)
  createdSeq: number;
}

export interface OptionRecord {
  id: number;
  decisionId: number;     // owning DecisionRecord
  createdSeq: number;
  status: OptionStatus;
  assumptionIds: number[]; // AssumptionRecord IDs this option relies on
  pinned: boolean;         // human lock: agent cannot backtrack past this option
  vetoed: boolean;         // human ban: agent cannot choose this option
  pruneCount: number;      // increments on each prune (audit trail)
  hasPruneReason: boolean; // witness that non-empty rationale was recorded
  injectedBy: "human" | "agent";
}

export interface AssumptionRecord {
  id: number;
  status: AssumptionStatus;
}

export interface SteerRecord {
  id: number;
  kind: SteerKind;
  targetId: number;       // OptionId (for direct) or DecisionId (for force_backtrack/note)
  status: SteerStatus;
}

export interface Landscape {
  decisions: DecisionRecord[];
  options: OptionRecord[];
  assumptions: AssumptionRecord[];
  steers: SteerRecord[];
  activePath: number[];    // stack of OptionIds from root D0 to current depth
  cursor: Cursor;
  nextSeq: number;         // monotonic creation sequence for acyclicity
  rev: number;             // monotonic state revision for concurrency fencing
  concludedOptionId: OptId;
}
```

### Derived Summary (`LandscapeSummary`)

Computed by verified structural list folds (emitted directly to Quint `pure def`s):
- `openFrontierCount`: count of options with `status === "open" && !vetoed`
- `chosenCount`, `deferredCount`, `prunedCount`, `invalidatedCount`
- `openBlockingSteers`: count of steers with `status === "open" && kind !== "note"`
- `activePathHealthy`: `true` iff every option in `activePath` has `status === "chosen"`, `!vetoed`, and no falsified assumption.

---

## 3. LemmaScript State Invariants (`wellFormed(L)`)

Every transition `apply(L, role, expectedRev, action)` requires `wellFormed(L)` and proves `wellFormed(L')`:

| ID | Invariant | Formal Condition (Bounded First-Order Logic) |
| :--- | :--- | :--- |
| **I1** | **Non-Empty Rooted Tree** | `decisions.length >= 1`, `decisions[0].parentOptionId.tag === "absent"`, and for all `1 <= d < decisions.length`, `decisions[d].parentOptionId` is `present(o)` with `0 <= o < options.length`. |
| **I2** | **Dense ID & Ownership Integrity** | Every record satisfies `arr[i].id === i`. Every option `o` has `0 <= o.decisionId < decisions.length`, and every `a` in `o.assumptionIds` has `0 <= a < assumptions.length`. |
| **I3** | **Strict Acyclicity (No Recursion Needed)** | Every `Decision` and `Option` has `createdSeq < nextSeq`. Every option satisfies `decisions[o.decisionId].createdSeq < o.createdSeq`, and every non-root decision satisfies `options[d.parentOptionId.id].createdSeq < d.createdSeq`. |
| **I4** | **Active Path Chain & Cursor Soundness** | Every `activePath[k]` is a valid `OptionId`. If `activePath.length === 0`, `cursor` is `at_decision(0)`. If `activePath.length > 0`: `options[activePath[0]].decisionId === 0`; for `k > 0`, `decisions[options[activePath[k]].decisionId].parentOptionId === present(activePath[k - 1])`; and `cursor` is either `at_option(tip)` or `at_decision(d)` with `decisions[d].parentOptionId === present(tip)`. |
| **I5** | **Chosen-Set Coherence** | An option has `status === "chosen"` **iff** it appears in `activePath` (and is not invalidated). No option appears twice in `activePath`. |
| **I6** | **Nogood / Assumption Soundness** | For every option `o`: if any `a` in `o.assumptionIds` has `assumptions[a].status === "falsified"`, then `o.status === "invalidated"` (unless already `"pruned"`). |
| **I7** | **Prune Witness Discipline** | Every option with `status === "pruned"` satisfies `hasPruneReason === true && pruneCount >= 1`. |
| **I8** | **Conclusion Soundness** | If `concludedOptionId` is `present(o)`: `cursor` is `at_option(o)`, `activePath.length > 0`, `activePath[activePath.length - 1] === o`, every `activePath[k]` is `"chosen"`, `!vetoed`, and assumption-intact, and `openBlockingSteers === 0`. |

### Cross-Step Monotonicity Invariants (Transition Laws)

Proven across every accepted transition `L -> L'`:
- **M1 (Append-Only Exploration — No Silent Erasure):** `L'.decisions.length >= L.decisions.length`, `L'.options.length >= L.options.length`, `L'.assumptions.length >= L.assumptions.length`, `L'.steers.length >= L.steers.length`, and `L'.rev === L.rev + 1`.
- **M2 (Role Attenuation):**
  - `role === "viewer"` is **always** rejected.
  - `role === "agent"` can **never** mutate `pinned`, `vetoed`, or create a `SteerRecord`.
- **M3 (Human Authority — Pin & Veto):**
  - `ChooseOption(o)` is rejected if `options[o].vetoed === true`.
  - `Backtrack(targetDepth, ...)` is rejected if any `i` in `targetDepth .. activePath.length - 1` has `options[activePath[i]].pinned === true`.
- **M4 (Anti-Thrashing):** `ChooseOption(o)` is rejected if `options[o].status === "pruned"` or `"invalidated"` (requires explicit `ReopenOption` with new evidence / repaired assumption).
- **M5 (Revision Fencing):** Any action with `expectedRev !== L.rev` is rejected without modifying state.

> **Pin × Falsified Assumption:** If a human pins `O1` and the agent later falsifies an assumption `A2` that `O1` depends on, `O1` flips to `invalidated` (blocking forward progress and conclusion), **but `O1.pinned` stays `true`**. The agent cannot silently override the human's pin to backtrack — instead, the UI flags a visible Pin Conflict until the human explicitly unpins `O1` or restores `A2`.

---

## 4. Transitions (`Action` Union)

| Action | Allowed Roles | Key Guards & Effects |
| :--- | :--- | :--- |
| `AddAssumption` | `agent`, `human` | Appends `AssumptionRecord` with `status: "tentative"`. |
| `SetAssumptionStatus(aId, status)` | `agent`, `human` | Updates `assumptions[aId].status`. If `"falsified"`, runs verified structural list-map `invalidateByAssumption(options, aId)` across the entire tree and clears `concludedOptionId` if the active path became unhealthy. |
| `AddOption(decisionId, assumptionIds)` | `agent`, `human` | Appends option (`injectedBy: role`). If any referenced assumption is already `"falsified"`, starts `"invalidated"`, else `"open"`. |
| `ChooseOption(optionId)` | `agent` | Requires `cursor === at_decision(o.decisionId)`, `o.status === "open" \|\| "deferred"`, `!o.vetoed`, active path healthy, and no falsified assumptions on `o`. Pushes `optionId` to `activePath`, sets `cursor = at_option(optionId)`, clears `concludedOptionId`. |
| `OpenSubDecision` | `agent` | Requires `cursor === at_option(oId)` and active path healthy. Appends `DecisionRecord` with `parentOptionId = present(oId)`, moves `cursor = at_decision(newD)`, clears `concludedOptionId`. |
| `Backtrack(targetDepth, disposition, hasReason)` | `agent`, `human` | Requires `0 <= targetDepth < activePath.length`, no pinned option in `activePath[targetDepth .. end]`, and `disposition === "pruned" ==> hasReason`. Marks `activePath[targetDepth]` as `disposition` (and deeper popped options `"deferred"` unless already `"invalidated"`), slices `activePath` to `targetDepth`, moves `cursor = at_decision(options[activePath[targetDepth]].decisionId)`, clears `concludedOptionId`. |
| `ReopenOption(optionId, hasNewEvidence)` | `agent`, `human` | Requires `(o.status === "pruned" \|\| o.status === "invalidated")`, `hasNewEvidence`, `!o.vetoed`, and all assumptions non-falsified. Sets `status = "open"`. |
| `Conclude` | `agent` | Requires `cursor === at_option(tip)`, `activePathHealthy`, and `openBlockingSteers === 0`. Sets `concludedOptionId = present(tip)`. |
| `SetPin(optionId, pinned)` | `human` | Sets `options[optionId].pinned`. |
| `SetVeto(optionId, vetoed)` | `human` | Sets `options[optionId].vetoed`. If `vetoed` and `optionId` is on `activePath`, clears `concludedOptionId`. |
| `AddSteer(kind, targetId)` | `human` | Appends open `SteerRecord` (`direct`, `force_backtrack`, or `note`). If blocking (`kind !== "note"`), clears `concludedOptionId`. |
| `ResolveSteer(steerId)` | `agent`, `human` | Marks `steers[steerId].status = "resolved"`. |

---

## 5. Quint Multi-Actor Protocol (`specs/landscape.qnt`)

`lemmascript-quint` emits `specs/landscape.contracts.qnt` directly from `core/src/landscape.ts`, and `specs/landscape.qnt` models concurrent `Agent`, `Human`, and `Viewer` actors interacting with a `WorkspaceDO`:

1. **Safety Invariants (TLC + Simulation):**
   - `WellFormedInv`: `wellFormed(state)` holds across every interleaved human/agent/viewer trace.
   - `RoleBoundaryInv`: No viewer action changes `rev`; no agent action changes `pinned`, `vetoed`, or adds a steer.
   - `PinRespectInv`: If an option on `activePath` is `pinned`, no agent step can shrink `activePath` below its index.
   - `NogoodCascadeInv`: No option referencing a `falsified` assumption is `open` or `chosen`, and no concluded landscape has a falsified assumption on `activePath`.
   - `StaleRevisionInv`: Concurrent agent proposals carrying a stale `expectedRev` after a human `Veto` or `Pin` are cleanly rejected.
2. **Contract Adequacy (`lemmascript-quint mutate`):**
   - Mutating/dropping any guard in `canChooseOption`, `canBacktrack`, `canConclude`, `canReopenOption`, or `invalidateByAssumption` is killed by the Quint safety invariants.
3. **Model-Based Testing (`quint-connect`):**
   - Drives the real TypeScript `EventSourcedLandscapeStore` across multi-actor traces with exact canonical state comparison and required action coverage.

---

## 6. Reflective MCP Tool Surface (`POST /mcp`)

Stateless JSON-RPC (`405` on `GET`/`DELETE`), authenticated by `Authorization: Bearer <nsId>.<nsSecret>`:

| Tool | Purpose |
| :--- | :--- |
| `list_workspaces` | List explorations in the authenticated `NamespaceDO` |
| `create_workspace` | Create a new `WorkspaceDO` with initial root question (`D0`) |
| `orient` | Return `rev`, `cursor`, `activePath`, open frontier, assumptions, recent observations, and open human steers |
| `fork` | Open a sub-decision (if `at_option`) + add 2+ `Option`s with titles, rationales, and `assumptionIds` in one ergonomic call |
| `choose` | `ChooseOption(optionId)` with rationale |
| `observe` | Record a typed observation (`note`, `file_span`, `command_result`, `url`, `visibility`) and/or add/update `Assumption` statuses |
| `backtrack` | `Backtrack(targetDepth, disposition, reason)` — with optional `pivotToOptionId` to jump and pick a sibling in one call |
| `reopen` | `ReopenOption(optionId, newEvidence)` |
| `conclude` | `Conclude` with final summary |
| `resolve_steer` | `ResolveSteer(steerId, explanation)` |

---

## 7. Cloudflare Deployment & Privacy Model

- **Single Worker + Static Assets** (`worker/wrangler.toml`): serves React SPA (`web/dist`), `/api/*`, WebSocket upgrade `/api/ws/:wsId`, and `/mcp`.
- **`NamespaceDO`** (1 per private user space): verifies `SHA-256(nsSecret)` from `<nsId>.<nsSecret>`, lists/creates workspaces strictly for that namespace. Zero global workspace table.
- **`WorkspaceDO`** (1 per exploration): SQLite-backed append-only event log + metadata tables + Hibernatable WebSockets. Stores independent hashes for `owner` (from namespace), `agent` (MCP), and optional revocable `viewSecret` (`/v/<wsId>#k=<viewSecret>`).
- **Redacted Share Toggle**: Each share link can be set to `full` or `structural_only` (omitting `private` observation payloads while keeping the complete decision tree, backtracks, assumptions, and steers intact for grant figures and datasets).
- **Local Mode**: `npx wrangler dev` runs the exact same Worker + DOs on `127.0.0.1` for strictly local-only explorations.
