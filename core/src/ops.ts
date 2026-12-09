import {
  PreconditionError,
  addAssumption,
  addOption,
  addSteer,
  backtrack,
  can,
  canAddAssumption,
  canAddOption,
  canAddSteer,
  canBacktrack,
  canChooseOption,
  canConclude,
  canOpenSubDecision,
  canReopenOption,
  canResolveSteer,
  canSetAssumptionStatus,
  canSetPin,
  canSetVeto,
  chooseOption,
  conclude,
  initialLandscape,
  openSubDecision,
  reopenOption,
  resolveSteer,
  setAssumptionStatus,
  setPin,
  setVeto,
  summarizeLandscape,
  wellFormed,
} from "./landscape.guarded.js";
import * as rawLandscape from "./landscape.js";
import type {
  ActorRole,
  AssumptionRecord,
  AssumptionStatus,
  AuthorRole,
  BacktrackDisposition,
  Cursor,
  DecisionRecord,
  Landscape,
  LandscapeSummary,
  OptId,
  OptionRecord,
  OptionStatus,
  SteerKind,
  SteerRecord,
  SteerStatus,
} from "./landscape.js";

export type LandscapeOp =
  | { tag: "add_assumption" }
  | { tag: "set_assumption_status"; assumptionId: number; status: AssumptionStatus }
  | { tag: "add_option"; decisionId: number; assumptionIds: number[] }
  | { tag: "choose_option"; optionId: number }
  | { tag: "open_sub_decision" }
  | {
      tag: "backtrack";
      targetDepth: number;
      disposition: BacktrackDisposition;
      hasReason: boolean;
    }
  | { tag: "reopen_option"; optionId: number; hasNewEvidence: boolean }
  | { tag: "conclude" }
  | { tag: "set_pin"; optionId: number; pinned: boolean }
  | { tag: "set_veto"; optionId: number; vetoed: boolean }
  | { tag: "add_steer"; kind: SteerKind; targetId: number }
  | { tag: "resolve_steer"; steerId: number };

export interface EventEnvelope {
  role: ActorRole;
  expectedRev: number;
  op: LandscapeOp;
}

export interface ApplyResult {
  applied: boolean;
  state: Landscape;
  reason?: string;
}

export function canApply(
  state: Landscape,
  role: ActorRole,
  expectedRev: number,
  op: LandscapeOp
): boolean {
  switch (op.tag) {
    case "add_assumption":
      return canAddAssumption(state, role, expectedRev);
    case "set_assumption_status":
      return canSetAssumptionStatus(state, role, expectedRev, op.assumptionId);
    case "add_option":
      return canAddOption(state, role, expectedRev, op.decisionId, op.assumptionIds);
    case "choose_option":
      return canChooseOption(state, role, expectedRev, op.optionId);
    case "open_sub_decision":
      return canOpenSubDecision(state, role, expectedRev);
    case "backtrack":
      return canBacktrack(
        state,
        role,
        expectedRev,
        op.targetDepth,
        op.disposition,
        op.hasReason
      );
    case "reopen_option":
      return canReopenOption(
        state,
        role,
        expectedRev,
        op.optionId,
        op.hasNewEvidence
      );
    case "conclude":
      return canConclude(state, role, expectedRev);
    case "set_pin":
      return canSetPin(state, role, expectedRev, op.optionId);
    case "set_veto":
      return canSetVeto(state, role, expectedRev, op.optionId);
    case "add_steer":
      return canAddSteer(state, role, expectedRev, op.kind, op.targetId);
    case "resolve_steer":
      return canResolveSteer(state, role, expectedRev, op.steerId);
  }
}

export function applyOp(
  state: Landscape,
  role: ActorRole,
  expectedRev: number,
  op: LandscapeOp
): Landscape {
  switch (op.tag) {
    case "add_assumption":
      return addAssumption(state, role, expectedRev);
    case "set_assumption_status":
      return setAssumptionStatus(
        state,
        role,
        expectedRev,
        op.assumptionId,
        op.status
      );
    case "add_option":
      return addOption(
        state,
        role,
        expectedRev,
        op.decisionId,
        op.assumptionIds
      );
    case "choose_option":
      return chooseOption(state, role, expectedRev, op.optionId);
    case "open_sub_decision":
      return openSubDecision(state, role, expectedRev);
    case "backtrack":
      return backtrack(
        state,
        role,
        expectedRev,
        op.targetDepth,
        op.disposition,
        op.hasReason
      );
    case "reopen_option":
      return reopenOption(
        state,
        role,
        expectedRev,
        op.optionId,
        op.hasNewEvidence
      );
    case "conclude":
      return conclude(state, role, expectedRev);
    case "set_pin":
      return setPin(state, role, expectedRev, op.optionId, op.pinned);
    case "set_veto":
      return setVeto(state, role, expectedRev, op.optionId, op.vetoed);
    case "add_steer":
      return addSteer(state, role, expectedRev, op.kind, op.targetId);
    case "resolve_steer":
      return resolveSteer(state, role, expectedRev, op.steerId);
  }
}

export function explainRejection(
  state: Landscape,
  role: ActorRole,
  expectedRev: number,
  op: LandscapeOp
): string {
  if (expectedRev !== state.rev) {
    return `Stale revision: expected rev ${expectedRev}, current rev is ${state.rev}. Re-orient first.`;
  }
  if (role === "viewer") {
    return "Viewer role is strictly read-only.";
  }
  switch (op.tag) {
    case "set_pin":
    case "set_veto":
    case "add_steer":
      if (role !== "human") return `Only human role may execute ${op.tag}.`;
      return `Invalid target ID for ${op.tag}.`;
    case "add_option": {
      if (op.decisionId < 0 || op.decisionId >= state.decisions.length) {
        return `Decision D${op.decisionId} does not exist (valid: 0..${state.decisions.length - 1}).`;
      }
      const bad = op.assumptionIds.filter(
        a => a < 0 || a >= state.assumptions.length
      );
      if (bad.length > 0) {
        return state.assumptions.length === 0
          ? `Invalid assumptionIds [${bad.join(", ")}]: no assumptions exist yet (call observe with addAssumptions first).`
          : `Invalid assumptionIds [${bad.join(", ")}]: valid assumption IDs are 0..${state.assumptions.length - 1}.`;
      }
      return "Cannot add option in current state.";
    }
    case "set_assumption_status":
      if (op.assumptionId < 0 || op.assumptionId >= state.assumptions.length) {
        return state.assumptions.length === 0
          ? `Assumption A${op.assumptionId} does not exist (no assumptions exist yet).`
          : `Assumption A${op.assumptionId} does not exist (valid: 0..${state.assumptions.length - 1}).`;
      }
      return "Cannot update assumption status in current state.";
    case "choose_option":
      if (role !== "agent") return "Only agent role may choose an option.";
      if (op.optionId < 0 || op.optionId >= state.options.length) {
        return `Option O${op.optionId} does not exist.`;
      }
      if (state.cursor.tag !== "at_decision") {
        return "Cursor is currently at an option; open a sub-decision or backtrack first.";
      }
      if (state.options[op.optionId].decisionId !== state.cursor.decisionId) {
        return `Option O${op.optionId} does not belong to active decision D${state.cursor.decisionId}.`;
      }
      if (state.options[op.optionId].vetoed) {
        return `Option O${op.optionId} is vetoed by the human.`;
      }
      if (
        state.options[op.optionId].status === "pruned" ||
        state.options[op.optionId].status === "invalidated"
      ) {
        return `Option O${op.optionId} is ${state.options[op.optionId].status}; explicit reopen required.`;
      }
      return "Active path or option assumptions are not healthy.";
    case "backtrack":
      if (op.targetDepth < 0 || op.targetDepth >= state.activePath.length) {
        return `Invalid targetDepth ${op.targetDepth} for activePath length ${state.activePath.length}.`;
      }
      if (op.disposition === "pruned" && !op.hasReason) {
        return "Pruning a branch requires a non-empty reason.";
      }
      return "Cannot backtrack past a human-pinned option on the active path.";
    case "conclude":
      if (role !== "agent") return "Only agent role may conclude.";
      if (state.cursor.tag !== "at_option") {
        return "Cursor must be at a chosen option to conclude.";
      }
      return "Cannot conclude while active path is unhealthy or blocking human steers remain open.";
    case "reopen_option":
      return "Option can only be reopened from pruned/invalidated (off active path) with new evidence, intact assumptions, and no veto.";
    default:
      return `Transition ${op.tag} rejected by verified landscape guard.`;
  }
}

export function tryApply(
  state: Landscape,
  role: ActorRole,
  expectedRev: number,
  op: LandscapeOp
): ApplyResult {
  const next = applyOp(state, role, expectedRev, op);
  if (next.rev === state.rev) {
    return {
      applied: false,
      state,
      reason: explainRejection(state, role, expectedRev, op),
    };
  }
  return { applied: true, state: next };
}

function applyOpRaw(
  state: Landscape,
  role: ActorRole,
  expectedRev: number,
  op: LandscapeOp
): Landscape {
  switch (op.tag) {
    case "add_assumption":
      return rawLandscape.addAssumption(state, role, expectedRev);
    case "set_assumption_status":
      return rawLandscape.setAssumptionStatus(
        state,
        role,
        expectedRev,
        op.assumptionId,
        op.status
      );
    case "add_option":
      return rawLandscape.addOption(
        state,
        role,
        expectedRev,
        op.decisionId,
        op.assumptionIds
      );
    case "choose_option":
      return rawLandscape.chooseOption(state, role, expectedRev, op.optionId);
    case "open_sub_decision":
      return rawLandscape.openSubDecision(state, role, expectedRev);
    case "backtrack":
      return rawLandscape.backtrack(
        state,
        role,
        expectedRev,
        op.targetDepth,
        op.disposition,
        op.hasReason
      );
    case "reopen_option":
      return rawLandscape.reopenOption(
        state,
        role,
        expectedRev,
        op.optionId,
        op.hasNewEvidence
      );
    case "conclude":
      return rawLandscape.conclude(state, role, expectedRev);
    case "set_pin":
      return rawLandscape.setPin(state, role, expectedRev, op.optionId, op.pinned);
    case "set_veto":
      return rawLandscape.setVeto(state, role, expectedRev, op.optionId, op.vetoed);
    case "add_steer":
      return rawLandscape.addSteer(state, role, expectedRev, op.kind, op.targetId);
    case "resolve_steer":
      return rawLandscape.resolveSteer(state, role, expectedRev, op.steerId);
  }
}

/**
 * Replays an event log from the verified initial landscape.
 * Uses raw verified transitions internally because Dafny proves `initialLandscape()`
 * is `wellFormed` and every transition preserves `wellFormed` (avoiding O(M^2)
 * redundant re-checks on long event logs). External entry points (`applyOp`,
 * `tryApply`, `previewFalsifyAssumption`, and exported transitions) remain guarded.
 */
export function replayEvents(events: EventEnvelope[]): Landscape {
  let state = rawLandscape.initialLandscape();
  for (const ev of events) {
    state = applyOpRaw(state, ev.role, ev.expectedRev, ev.op);
  }
  return state;
}

/**
 * Client-side "What-If" simulation powered by the verified core:
 * previews which options become invalidated and whether the active path /
 * conclusion breaks if `assumptionId` is falsified.
 */
export function previewFalsifyAssumption(
  state: Landscape,
  assumptionId: number
): {
  after: Landscape;
  newlyInvalidatedOptionIds: number[];
  breaksActivePath: boolean;
  blockedByPinOptionIds: number[];
} {
  const after = setAssumptionStatus(
    state,
    "human",
    state.rev,
    assumptionId,
    "falsified"
  );
  const newlyInvalidatedOptionIds: number[] = [];
  for (let i = 0; i < state.options.length; i++) {
    if (
      state.options[i].status !== "invalidated" &&
      after.options[i].status === "invalidated"
    ) {
      newlyInvalidatedOptionIds.push(i);
    }
  }
  const blockedByPinOptionIds: number[] = [];
  for (const oId of after.activePath) {
    const opt = after.options[oId];
    if (opt.status === "invalidated" && opt.pinned) {
      blockedByPinOptionIds.push(oId);
    }
  }
  const beforeSummary = summarizeLandscape(state);
  const afterSummary = summarizeLandscape(after);
  return {
    after,
    newlyInvalidatedOptionIds,
    breaksActivePath:
      beforeSummary.activePathHealthy && !afterSummary.activePathHealthy,
    blockedByPinOptionIds,
  };
}

export {
  PreconditionError,
  addAssumption,
  addOption,
  addSteer,
  backtrack,
  can,
  canAddAssumption,
  canAddOption,
  canAddSteer,
  canBacktrack,
  canChooseOption,
  canConclude,
  canOpenSubDecision,
  canReopenOption,
  canResolveSteer,
  canSetAssumptionStatus,
  canSetPin,
  canSetVeto,
  chooseOption,
  conclude,
  initialLandscape,
  openSubDecision,
  reopenOption,
  resolveSteer,
  setAssumptionStatus,
  setPin,
  setVeto,
  summarizeLandscape,
  wellFormed,
  type ActorRole,
  type AssumptionRecord,
  type AssumptionStatus,
  type AuthorRole,
  type BacktrackDisposition,
  type Cursor,
  type DecisionRecord,
  type Landscape,
  type LandscapeSummary,
  type OptId,
  type OptionRecord,
  type OptionStatus,
  type SteerKind,
  type SteerRecord,
  type SteerStatus,
};
