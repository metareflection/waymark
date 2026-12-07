---
name: waymark
description: >-
  Track design choices, candidate options, assumptions, dead ends, and pivots in
  a shared Waymark decision board via MCP, and respond to human steers, pins,
  and vetoes.
---

# Waymark Decision Tracking Skill

Use Waymark on non-trivial design, debugging, proof, or research tasks where
recording candidate approaches, assumptions, and pivots in a shared board helps
the human follow progress and steer choices.

## Standard Workflow

1. **Create or Orient First**
   - Call `list_workspaces` to see existing workspaces, or
     `create_workspace(title, rootQuestion)` to start a new one.
   - Call `orient(workspaceId)` to read the current `rev` (required for
     concurrency checks), active path, open options, and any **`openSteers`**
     or **`pinConflicts`** left by the human in the UI.
   - Always pass the exact `rev` returned by the previous tool call or `orient`
     (multi-op calls like `fork` advance `rev` by 1 per op; note-only `observe`
     leaves `rev` unchanged).

2. **Record Options Before Committing**
   - If candidate options depend on unverified assumptions, register them first
     via `observe(..., addAssumptions: [...])` so you can attach their returned
     `assumptionIds` in `fork`.
   - At a meaningful architectural, algorithmic, debugging, or proof choice,
     call `fork(workspaceId, expectedRev, question, options)` with 2+ concrete
     alternatives (including any `assumptionIds` each option relies on).
   - Call `choose(workspaceId, expectedRev, optionId, rationale)` to move the
     active cursor onto the option you will try first.

3. **Log Observations & Assumptions**
   - As you gather evidence (test outputs, file spans, compiler/proof errors,
     benchmarks), call `observe(...)`.
   - Mark sensitive local paths or proprietary code snippets with
     `visibility: "private"` so redacted share links stay clean.
   - Whenever an assumption is confirmed or disproved by evidence, update it via
     `updateAssumptions: [{ assumptionId, status: "falsified" | "confirmed" }]`.
     Falsifying an assumption automatically invalidates every dependent option
     across the board.

4. **Backtrack Explicitly on Dead Ends**
   - When an approach hits a dead end or gets invalidated, call
     `backtrack(workspaceId, expectedRev, targetDepth, disposition, reason, learnedConstraint?, pivotToOptionId?)`.
   - Use `disposition: "pruned"` with a concrete `reason` for dead ends, or
     `"deferred"` for valid alternatives you want to park.
   - If a human **Pinned** an option on the active path, Waymark rejects
     backtracking past it (and `orient` surfaces any `pinConflicts`). Pause and
     ask the human before unwinding a pinned branch.

5. **Honor Human Steers & Conclude**
   - Prioritize `openSteers` (`direct`, `force_backtrack`, `note`) surfaced by
     `orient`, and call `resolve_steer(workspaceId, expectedRev, steerId, explanation)`
     once addressed.
   - When the active path finishes the task with zero open blocking steers, call
     `conclude(workspaceId, expectedRev, summary)`.
