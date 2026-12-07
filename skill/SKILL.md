---
name: waymark
description: >-
  Reflectively externalize decisions, candidate options, assumptions, dead ends,
  and backtracks into a live Waymark Explicit Decision Landscape via MCP, and
  respond to human steers, pins, and vetoes in real time.
---

# Waymark Reflective Decision Landscape Skill

Use Waymark whenever you are tackling a non-trivial design, debugging, proof, or
research task where exploring alternatives and backtracking explicitly helps the
human see and steer your reasoning.

## Standard Reflective Loop

1. **Create or Orient First**
   - Call `list_workspaces` to see existing explorations in your private
     namespace, or `create_workspace(title, rootQuestion)` to start a new one.
   - Before every transition, call `orient(workspaceId)` to read the current
     `rev` (required for concurrency fencing), active path, frontier, and any
     **`openSteers`** or **`pinConflicts`** left by the human in the UI.

2. **Frame Forks Before Committing**
   - Whenever you face a meaningful architectural, algorithmic, debugging, or
     proof choice, call `fork(workspaceId, expectedRev, question, options)` with
     2+ concrete alternatives (including any `assumptionIds` each option relies
     on).
   - Call `choose(workspaceId, expectedRev, optionId, rationale)` to commit your
     active cursor onto the option you want to test first.

3. **Record Observations & Assumptions Explicitly**
   - As you gather evidence (test outputs, file spans, compiler/proof errors,
     benchmarks), call `observe(...)`.
   - Mark sensitive local paths or proprietary code snippets with
     `visibility: "private"` so structural exports and redacted share links stay
     clean.
   - Whenever an assumption is confirmed or disproved, update it via
     `updateAssumptions: [{ assumptionId, status: "falsified" | "confirmed" }]`.
     Falsifying an assumption automatically invalidates every dependent option
     across the landscape.

4. **Backtrack Explicitly — Never Silently Pivot**
   - When a branch hits a dead end or gets invalidated, call
     `backtrack(workspaceId, expectedRev, targetDepth, disposition, reason, learnedConstraint?, pivotToOptionId?)`.
   - Use `disposition: "pruned"` with a concrete `reason` for dead ends, or
     `"deferred"` for valid branches you want to park.
   - If a human **Pinned** an option on the active path, the verified core will
     reject backtracking past it (and `orient` will surface any `pinConflicts`).
     Pause and ask the human before attempting to unwind a pinned branch.

5. **Honor Human Steers & Conclude Cleanly**
   - Prioritize `openSteers` (`direct`, `force_backtrack`, `note`) surfaced by
     `orient`, and call `resolve_steer(workspaceId, expectedRev, steerId, explanation)`
     once addressed.
   - When the active path solves the task with zero open blocking steers, call
     `conclude(workspaceId, expectedRev, summary)`.
