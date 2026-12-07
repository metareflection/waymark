//@ backend dafny

// Verified Explicit Decision Landscape Core for Waymark.
//
// Pure, total state machine verified with LemmaScript (Dafny backend) and
// exported to Quint via `lemmascript-quint` for multi-actor protocol checking,
// contract mutation testing, exhaustive TLC verification, and MBT.

export type OptId =
  | { tag: "absent" }
  | { tag: "present"; id: number };

export type ActorRole = "human" | "agent" | "viewer";

export type AuthorRole = "human" | "agent";

export type AssumptionStatus = "tentative" | "confirmed" | "falsified";

export type OptionStatus =
  | "open"
  | "chosen"
  | "deferred"
  | "pruned"
  | "invalidated";

export type BacktrackDisposition = "pruned" | "deferred";

export type SteerKind = "direct" | "force_backtrack" | "note";

export type SteerStatus = "open" | "resolved";

export type Cursor =
  | { tag: "at_decision"; decisionId: number }
  | { tag: "at_option"; optionId: number };

export interface DecisionRecord {
  id: number;
  parentOptionId: OptId;
  createdSeq: number;
}

export interface OptionRecord {
  id: number;
  decisionId: number;
  createdSeq: number;
  status: OptionStatus;
  assumptionIds: number[];
  pinned: boolean;
  vetoed: boolean;
  pruneCount: number;
  hasPruneReason: boolean;
  injectedBy: AuthorRole;
}

export interface AssumptionRecord {
  id: number;
  status: AssumptionStatus;
}

export interface SteerRecord {
  id: number;
  kind: SteerKind;
  targetId: number;
  status: SteerStatus;
}

export interface Landscape {
  decisions: DecisionRecord[];
  options: OptionRecord[];
  assumptions: AssumptionRecord[];
  steers: SteerRecord[];
  activePath: number[];
  cursor: Cursor;
  nextSeq: number;
  rev: number;
  concludedOptionId: OptId;
}

export interface LandscapeSummary {
  openFrontierCount: number;
  chosenCount: number;
  deferredCount: number;
  prunedCount: number;
  invalidatedCount: number;
  openBlockingSteers: number;
  activePathHealthy: boolean;
}

// ---------------------------------------------------------------------------
// Total Basic Predicates (definitional contracts -> Quint pure defs)
// ---------------------------------------------------------------------------

//@ pure
export function containsId(ids: number[], target: number): boolean {
  //@ ensures \result === exists(i, 0 <= i && i < ids.length && ids[i] === target)
  //@ decreases ids.length
  if (ids.length === 0) return false;
  if (ids[0] === target) return true;
  return containsId(ids.slice(1), target);
}

//@ pure
export function allIdsDistinct(ids: number[]): boolean {
  //@ ensures \result === forall(i, 0 <= i && i < ids.length ==> forall(j, i + 1 <= j && j < ids.length ==> ids[i] !== ids[j]))
  //@ decreases ids.length
  if (ids.length === 0) return true;
  return !containsId(ids.slice(1), ids[0]) && allIdsDistinct(ids.slice(1));
}

//@ pure
export function assumptionRefsValid(
  assumptionIds: number[],
  assumptionCount: number
): boolean {
  //@ ensures \result === forall(i, 0 <= i && i < assumptionIds.length ==> (0 <= assumptionIds[i] && assumptionIds[i] < assumptionCount))
  //@ decreases assumptionIds.length
  if (assumptionIds.length === 0) return true;
  const a = assumptionIds[0];
  return (
    0 <= a &&
    a < assumptionCount &&
    assumptionRefsValid(assumptionIds.slice(1), assumptionCount)
  );
}

//@ pure
export function assumptionsIntact(
  assumptions: AssumptionRecord[],
  assumptionIds: number[]
): boolean {
  //@ ensures \result === forall(i, 0 <= i && i < assumptionIds.length ==> (0 <= assumptionIds[i] && assumptionIds[i] < assumptions.length && assumptions[assumptionIds[i]].status !== "falsified"))
  //@ decreases assumptionIds.length
  if (assumptionIds.length === 0) return true;
  const a = assumptionIds[0];
  return (
    0 <= a &&
    a < assumptions.length &&
    assumptions[a].status !== "falsified" &&
    assumptionsIntact(assumptions, assumptionIds.slice(1))
  );
}

//@ pure
export function optionIntact(
  assumptions: AssumptionRecord[],
  opt: OptionRecord
): boolean {
  //@ ensures \result === assumptionsIntact(assumptions, opt.assumptionIds)
  return assumptionsIntact(assumptions, opt.assumptionIds);
}

//@ pure
export function activePathHealthy(
  options: OptionRecord[],
  assumptions: AssumptionRecord[],
  activePath: number[]
): boolean {
  //@ ensures \result === forall(k, 0 <= k && k < activePath.length ==> (0 <= activePath[k] && activePath[k] < options.length && options[activePath[k]].status === "chosen" && !options[activePath[k]].vetoed && optionIntact(assumptions, options[activePath[k]])))
  //@ decreases activePath.length
  if (activePath.length === 0) return true;
  const id = activePath[0];
  if (id < 0 || id >= options.length) return false;
  const o = options[id];
  return (
    o.status === "chosen" &&
    !o.vetoed &&
    optionIntact(assumptions, o) &&
    activePathHealthy(options, assumptions, activePath.slice(1))
  );
}

//@ pure
export function noPinnedFrom(
  options: OptionRecord[],
  activePath: number[],
  fromIdx: number
): boolean {
  //@ requires 0 <= fromIdx && fromIdx <= activePath.length
  //@ ensures \result === forall(k, fromIdx <= k && k < activePath.length ==> (0 <= activePath[k] && activePath[k] < options.length && !options[activePath[k]].pinned))
  //@ decreases activePath.length - fromIdx
  if (fromIdx === activePath.length) return true;
  const id = activePath[fromIdx];
  return (
    0 <= id &&
    id < options.length &&
    !options[id].pinned &&
    noPinnedFrom(options, activePath, fromIdx + 1)
  );
}

//@ pure
export function hasOpenBlockingSteer(steers: SteerRecord[]): boolean {
  //@ ensures \result === exists(i, 0 <= i && i < steers.length && steers[i].status === "open" && steers[i].kind !== "note")
  //@ decreases steers.length
  if (steers.length === 0) return false;
  const s = steers[0];
  return (
    (s.status === "open" && s.kind !== "note") ||
    hasOpenBlockingSteer(steers.slice(1))
  );
}

//@ pure
export function isRoleAllowedAuthor(role: ActorRole): boolean {
  //@ ensures \result === (role === "human" || role === "agent")
  return role === "human" || role === "agent";
}

// ---------------------------------------------------------------------------
// Well-Formedness Invariants (I1 - I8)
// ---------------------------------------------------------------------------

//@ pure
export function decisionWellFormedAt(
  decisions: DecisionRecord[],
  options: OptionRecord[],
  nextSeq: number,
  d: number
): boolean {
  //@ requires 1 <= d && d < decisions.length
  //@ ensures \result === (decisions[d].id === d && decisions[d].createdSeq < nextSeq && decisions[d].parentOptionId.tag === "present" && 0 <= decisions[d].parentOptionId.id && decisions[d].parentOptionId.id < options.length && options[decisions[d].parentOptionId.id].createdSeq < decisions[d].createdSeq)
  const dec = decisions[d];
  return (
    dec.id === d &&
    dec.createdSeq < nextSeq &&
    dec.parentOptionId.tag === "present" &&
    0 <= dec.parentOptionId.id &&
    dec.parentOptionId.id < options.length &&
    options[dec.parentOptionId.id].createdSeq < dec.createdSeq
  );
}

//@ pure
export function decisionsRestWellFormed(
  decisions: DecisionRecord[],
  options: OptionRecord[],
  nextSeq: number,
  idx: number
): boolean {
  //@ requires 1 <= idx && idx <= decisions.length
  //@ ensures \result === forall(d, idx <= d && d < decisions.length ==> decisionWellFormedAt(decisions, options, nextSeq, d))
  //@ decreases decisions.length - idx
  if (idx === decisions.length) return true;
  return (
    decisionWellFormedAt(decisions, options, nextSeq, idx) &&
    decisionsRestWellFormed(decisions, options, nextSeq, idx + 1)
  );
}

//@ pure
export function decisionsWellFormed(
  decisions: DecisionRecord[],
  options: OptionRecord[],
  nextSeq: number
): boolean {
  //@ ensures \result === (decisions.length >= 1 && decisions[0].id === 0 && decisions[0].parentOptionId.tag === "absent" && decisions[0].createdSeq < nextSeq && decisionsRestWellFormed(decisions, options, nextSeq, 1))
  if (decisions.length < 1) return false;
  if (
    decisions[0].id !== 0 ||
    decisions[0].parentOptionId.tag !== "absent" ||
    decisions[0].createdSeq >= nextSeq
  ) {
    return false;
  }
  return decisionsRestWellFormed(decisions, options, nextSeq, 1);
}

//@ pure
export function optionWellFormedAt(
  decisions: DecisionRecord[],
  options: OptionRecord[],
  assumptions: AssumptionRecord[],
  activePath: number[],
  nextSeq: number,
  i: number
): boolean {
  //@ requires 0 <= i && i < options.length
  //@ ensures \result === (options[i].id === i && 0 <= options[i].decisionId && options[i].decisionId < decisions.length && options[i].createdSeq < nextSeq && decisions[options[i].decisionId].createdSeq < options[i].createdSeq && assumptionRefsValid(options[i].assumptionIds, assumptions.length) && options[i].pruneCount >= 0 && (options[i].status === "chosen" ==> containsId(activePath, i)) && (!optionIntact(assumptions, options[i]) ==> (options[i].status === "invalidated" || options[i].status === "pruned")) && (options[i].status === "pruned" ==> (options[i].hasPruneReason && options[i].pruneCount >= 1)))
  const o = options[i];
  return (
    o.id === i &&
    0 <= o.decisionId &&
    o.decisionId < decisions.length &&
    o.createdSeq < nextSeq &&
    decisions[o.decisionId].createdSeq < o.createdSeq &&
    assumptionRefsValid(o.assumptionIds, assumptions.length) &&
    o.pruneCount >= 0 &&
    (o.status !== "chosen" || containsId(activePath, i)) &&
    (optionIntact(assumptions, o) ||
      o.status === "invalidated" ||
      o.status === "pruned") &&
    (o.status !== "pruned" || (o.hasPruneReason && o.pruneCount >= 1))
  );
}

//@ pure
export function optionsWellFormedFrom(
  decisions: DecisionRecord[],
  options: OptionRecord[],
  assumptions: AssumptionRecord[],
  activePath: number[],
  nextSeq: number,
  idx: number
): boolean {
  //@ requires 0 <= idx && idx <= options.length
  //@ ensures \result === forall(i, idx <= i && i < options.length ==> optionWellFormedAt(decisions, options, assumptions, activePath, nextSeq, i))
  //@ decreases options.length - idx
  if (idx === options.length) return true;
  return (
    optionWellFormedAt(
      decisions,
      options,
      assumptions,
      activePath,
      nextSeq,
      idx
    ) &&
    optionsWellFormedFrom(
      decisions,
      options,
      assumptions,
      activePath,
      nextSeq,
      idx + 1
    )
  );
}

//@ pure
export function assumptionsWellFormedFrom(
  assumptions: AssumptionRecord[],
  idx: number
): boolean {
  //@ requires 0 <= idx && idx <= assumptions.length
  //@ ensures \result === forall(i, idx <= i && i < assumptions.length ==> assumptions[i].id === i)
  //@ decreases assumptions.length - idx
  if (idx === assumptions.length) return true;
  return (
    assumptions[idx].id === idx &&
    assumptionsWellFormedFrom(assumptions, idx + 1)
  );
}

//@ pure
export function steersWellFormedFrom(
  steers: SteerRecord[],
  idx: number
): boolean {
  //@ requires 0 <= idx && idx <= steers.length
  //@ ensures \result === forall(i, idx <= i && i < steers.length ==> steers[i].id === i)
  //@ decreases steers.length - idx
  if (idx === steers.length) return true;
  return steers[idx].id === idx && steersWellFormedFrom(steers, idx + 1);
}

//@ pure
export function activePathStepValid(
  decisions: DecisionRecord[],
  options: OptionRecord[],
  activePath: number[],
  k: number
): boolean {
  //@ requires 0 <= k && k < activePath.length
  //@ ensures \result === (0 <= activePath[k] && activePath[k] < options.length && 0 <= options[activePath[k]].decisionId && options[activePath[k]].decisionId < decisions.length && (options[activePath[k]].status === "chosen" || options[activePath[k]].status === "invalidated") && (k === 0 ? options[activePath[k]].decisionId === 0 : (decisions[options[activePath[k]].decisionId].parentOptionId.tag === "present" && decisions[options[activePath[k]].decisionId].parentOptionId.id === activePath[k - 1])))
  const oId = activePath[k];
  if (oId < 0 || oId >= options.length) return false;
  const opt = options[oId];
  if (opt.decisionId < 0 || opt.decisionId >= decisions.length) return false;
  if (opt.status !== "chosen" && opt.status !== "invalidated") return false;
  if (k === 0) {
    return opt.decisionId === 0;
  }
  const parentOpt = decisions[opt.decisionId].parentOptionId;
  return parentOpt.tag === "present" && parentOpt.id === activePath[k - 1];
}

//@ pure
export function activePathChainFrom(
  decisions: DecisionRecord[],
  options: OptionRecord[],
  activePath: number[],
  idx: number
): boolean {
  //@ requires 0 <= idx && idx <= activePath.length
  //@ ensures \result === forall(k, idx <= k && k < activePath.length ==> activePathStepValid(decisions, options, activePath, k))
  //@ decreases activePath.length - idx
  if (idx === activePath.length) return true;
  return (
    activePathStepValid(decisions, options, activePath, idx) &&
    activePathChainFrom(decisions, options, activePath, idx + 1)
  );
}

//@ pure
export function cursorWellFormed(
  decisions: DecisionRecord[],
  activePath: number[],
  cursor: Cursor
): boolean {
  //@ ensures \result === (decisions.length >= 1 && (activePath.length === 0 ? (cursor.tag === "at_decision" && cursor.decisionId === 0) : ((cursor.tag === "at_option" && cursor.optionId === activePath[activePath.length - 1]) || (cursor.tag === "at_decision" && 0 <= cursor.decisionId && cursor.decisionId < decisions.length && decisions[cursor.decisionId].parentOptionId.tag === "present" && decisions[cursor.decisionId].parentOptionId.id === activePath[activePath.length - 1]))))
  if (decisions.length < 1) return false;
  if (activePath.length === 0) {
    return cursor.tag === "at_decision" && cursor.decisionId === 0;
  }
  const tip = activePath[activePath.length - 1];
  if (cursor.tag === "at_option") {
    return cursor.optionId === tip;
  }
  if (cursor.decisionId < 0 || cursor.decisionId >= decisions.length) {
    return false;
  }
  const parentOpt = decisions[cursor.decisionId].parentOptionId;
  return parentOpt.tag === "present" && parentOpt.id === tip;
}

//@ pure
export function wellFormed(l: Landscape): boolean {
  //@ ensures \result === (decisionsWellFormed(l.decisions, l.options, l.nextSeq) && optionsWellFormedFrom(l.decisions, l.options, l.assumptions, l.activePath, l.nextSeq, 0) && assumptionsWellFormedFrom(l.assumptions, 0) && steersWellFormedFrom(l.steers, 0) && activePathChainFrom(l.decisions, l.options, l.activePath, 0) && allIdsDistinct(l.activePath) && cursorWellFormed(l.decisions, l.activePath, l.cursor) && l.rev >= 0 && (l.concludedOptionId.tag === "absent" || (l.activePath.length > 0 && l.cursor.tag === "at_option" && l.cursor.optionId === l.concludedOptionId.id && l.activePath[l.activePath.length - 1] === l.concludedOptionId.id && activePathHealthy(l.options, l.assumptions, l.activePath) && !hasOpenBlockingSteer(l.steers))))
  if (!decisionsWellFormed(l.decisions, l.options, l.nextSeq)) return false;
  if (
    !optionsWellFormedFrom(
      l.decisions,
      l.options,
      l.assumptions,
      l.activePath,
      l.nextSeq,
      0
    )
  ) {
    return false;
  }
  if (!assumptionsWellFormedFrom(l.assumptions, 0)) return false;
  if (!steersWellFormedFrom(l.steers, 0)) return false;
  if (!activePathChainFrom(l.decisions, l.options, l.activePath, 0)) {
    return false;
  }
  if (!allIdsDistinct(l.activePath)) return false;
  if (!cursorWellFormed(l.decisions, l.activePath, l.cursor)) return false;
  if (l.rev < 0) return false;
  if (l.concludedOptionId.tag === "present") {
    return (
      l.activePath.length > 0 &&
      l.cursor.tag === "at_option" &&
      l.cursor.optionId === l.concludedOptionId.id &&
      l.activePath[l.activePath.length - 1] === l.concludedOptionId.id &&
      activePathHealthy(l.options, l.assumptions, l.activePath) &&
      !hasOpenBlockingSteer(l.steers)
    );
  }
  return true;
}

// ---------------------------------------------------------------------------
// Transition Guard Predicates (Definitional -> Quint pure defs & mutation targets)
// ---------------------------------------------------------------------------

//@ pure
export function canAddAssumption(
  l: Landscape,
  role: ActorRole,
  expectedRev: number
): boolean {
  //@ ensures \result === (expectedRev === l.rev && isRoleAllowedAuthor(role))
  return expectedRev === l.rev && isRoleAllowedAuthor(role);
}

//@ pure
export function canSetAssumptionStatus(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  assumptionId: number
): boolean {
  //@ ensures \result === (expectedRev === l.rev && isRoleAllowedAuthor(role) && 0 <= assumptionId && assumptionId < l.assumptions.length)
  return (
    expectedRev === l.rev &&
    isRoleAllowedAuthor(role) &&
    0 <= assumptionId &&
    assumptionId < l.assumptions.length
  );
}

//@ pure
export function canAddOption(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  decisionId: number,
  assumptionIds: number[]
): boolean {
  //@ ensures \result === (expectedRev === l.rev && isRoleAllowedAuthor(role) && 0 <= decisionId && decisionId < l.decisions.length && assumptionRefsValid(assumptionIds, l.assumptions.length))
  return (
    expectedRev === l.rev &&
    isRoleAllowedAuthor(role) &&
    0 <= decisionId &&
    decisionId < l.decisions.length &&
    assumptionRefsValid(assumptionIds, l.assumptions.length)
  );
}

//@ pure
export function canChooseOption(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  optionId: number
): boolean {
  //@ ensures \result === (expectedRev === l.rev && role === "agent" && 0 <= optionId && optionId < l.options.length && l.cursor.tag === "at_decision" && l.options[optionId].decisionId === l.cursor.decisionId && (l.options[optionId].status === "open" || l.options[optionId].status === "deferred") && !l.options[optionId].vetoed && optionIntact(l.assumptions, l.options[optionId]) && activePathHealthy(l.options, l.assumptions, l.activePath))
  return (
    expectedRev === l.rev &&
    role === "agent" &&
    0 <= optionId &&
    optionId < l.options.length &&
    l.cursor.tag === "at_decision" &&
    l.options[optionId].decisionId === l.cursor.decisionId &&
    (l.options[optionId].status === "open" ||
      l.options[optionId].status === "deferred") &&
    !l.options[optionId].vetoed &&
    optionIntact(l.assumptions, l.options[optionId]) &&
    activePathHealthy(l.options, l.assumptions, l.activePath)
  );
}

//@ pure
export function canOpenSubDecision(
  l: Landscape,
  role: ActorRole,
  expectedRev: number
): boolean {
  //@ ensures \result === (expectedRev === l.rev && role === "agent" && l.cursor.tag === "at_option" && l.activePath.length > 0 && activePathHealthy(l.options, l.assumptions, l.activePath))
  return (
    expectedRev === l.rev &&
    role === "agent" &&
    l.cursor.tag === "at_option" &&
    l.activePath.length > 0 &&
    activePathHealthy(l.options, l.assumptions, l.activePath)
  );
}

//@ pure
export function canBacktrack(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  targetDepth: number,
  disposition: BacktrackDisposition,
  hasReason: boolean
): boolean {
  //@ ensures \result === (expectedRev === l.rev && isRoleAllowedAuthor(role) && 0 <= targetDepth && targetDepth < l.activePath.length && noPinnedFrom(l.options, l.activePath, targetDepth) && (disposition !== "pruned" || hasReason))
  return (
    expectedRev === l.rev &&
    isRoleAllowedAuthor(role) &&
    0 <= targetDepth &&
    targetDepth < l.activePath.length &&
    noPinnedFrom(l.options, l.activePath, targetDepth) &&
    (disposition !== "pruned" || hasReason)
  );
}

//@ pure
export function canReopenOption(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  optionId: number,
  hasNewEvidence: boolean
): boolean {
  //@ ensures \result === (expectedRev === l.rev && isRoleAllowedAuthor(role) && 0 <= optionId && optionId < l.options.length && (l.options[optionId].status === "pruned" || (l.options[optionId].status === "invalidated" && !containsId(l.activePath, optionId))) && hasNewEvidence && !l.options[optionId].vetoed && optionIntact(l.assumptions, l.options[optionId]))
  return (
    expectedRev === l.rev &&
    isRoleAllowedAuthor(role) &&
    0 <= optionId &&
    optionId < l.options.length &&
    (l.options[optionId].status === "pruned" ||
      (l.options[optionId].status === "invalidated" &&
        !containsId(l.activePath, optionId))) &&
    hasNewEvidence &&
    !l.options[optionId].vetoed &&
    optionIntact(l.assumptions, l.options[optionId])
  );
}

//@ pure
export function canConclude(
  l: Landscape,
  role: ActorRole,
  expectedRev: number
): boolean {
  //@ ensures \result === (expectedRev === l.rev && role === "agent" && l.cursor.tag === "at_option" && l.activePath.length > 0 && activePathHealthy(l.options, l.assumptions, l.activePath) && !hasOpenBlockingSteer(l.steers))
  return (
    expectedRev === l.rev &&
    role === "agent" &&
    l.cursor.tag === "at_option" &&
    l.activePath.length > 0 &&
    activePathHealthy(l.options, l.assumptions, l.activePath) &&
    !hasOpenBlockingSteer(l.steers)
  );
}

//@ pure
export function canSetPin(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  optionId: number
): boolean {
  //@ ensures \result === (expectedRev === l.rev && role === "human" && 0 <= optionId && optionId < l.options.length)
  return (
    expectedRev === l.rev &&
    role === "human" &&
    0 <= optionId &&
    optionId < l.options.length
  );
}

//@ pure
export function canSetVeto(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  optionId: number
): boolean {
  //@ ensures \result === (expectedRev === l.rev && role === "human" && 0 <= optionId && optionId < l.options.length)
  return (
    expectedRev === l.rev &&
    role === "human" &&
    0 <= optionId &&
    optionId < l.options.length
  );
}

//@ pure
export function canAddSteer(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  kind: SteerKind,
  targetId: number
): boolean {
  //@ ensures \result === (expectedRev === l.rev && role === "human" && (kind === "direct" ? (0 <= targetId && targetId < l.options.length) : (0 <= targetId && targetId < l.decisions.length)))
  return (
    expectedRev === l.rev &&
    role === "human" &&
    (kind === "direct"
      ? 0 <= targetId && targetId < l.options.length
      : 0 <= targetId && targetId < l.decisions.length)
  );
}

//@ pure
export function canResolveSteer(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  steerId: number
): boolean {
  //@ ensures \result === (expectedRev === l.rev && isRoleAllowedAuthor(role) && 0 <= steerId && steerId < l.steers.length && l.steers[steerId].status === "open")
  return (
    expectedRev === l.rev &&
    isRoleAllowedAuthor(role) &&
    0 <= steerId &&
    steerId < l.steers.length &&
    l.steers[steerId].status === "open"
  );
}

// ---------------------------------------------------------------------------
// Structural List-Map Helpers (Path B.4 -> emitted directly to Quint pure defs)
// ---------------------------------------------------------------------------

//@ pure
export function updateAssumptionAt(
  assumptions: AssumptionRecord[],
  targetId: number,
  status: AssumptionStatus
): AssumptionRecord[] {
  //@ ensures \result.length === assumptions.length
  //@ ensures forall(i, 0 <= i && i < assumptions.length ==> \result[i].id === assumptions[i].id)
  //@ ensures forall(i, 0 <= i && i < assumptions.length ==> (assumptions[i].id === targetId ? \result[i].status === status : \result[i].status === assumptions[i].status))
  //@ decreases assumptions.length
  if (assumptions.length === 0) return [];
  const h = assumptions[0];
  const rest = updateAssumptionAt(assumptions.slice(1), targetId, status);
  if (h.id === targetId) {
    return [{ ...h, status }, ...rest];
  }
  return [h, ...rest];
}

//@ pure
export function invalidateOptionsByAssumption(
  options: OptionRecord[],
  assumptionId: number
): OptionRecord[] {
  //@ ensures \result.length === options.length
  //@ ensures forall(i, 0 <= i && i < options.length ==> (\result[i].id === options[i].id && \result[i].decisionId === options[i].decisionId && \result[i].createdSeq === options[i].createdSeq && \result[i].assumptionIds === options[i].assumptionIds && \result[i].pinned === options[i].pinned && \result[i].vetoed === options[i].vetoed && \result[i].pruneCount === options[i].pruneCount && \result[i].hasPruneReason === options[i].hasPruneReason && \result[i].injectedBy === options[i].injectedBy))
  //@ ensures forall(i, 0 <= i && i < options.length ==> ((options[i].status !== "pruned" && containsId(options[i].assumptionIds, assumptionId)) ? \result[i].status === "invalidated" : \result[i].status === options[i].status))
  //@ decreases options.length
  if (options.length === 0) return [];
  const h = options[0];
  const rest = invalidateOptionsByAssumption(options.slice(1), assumptionId);
  if (h.status !== "pruned" && containsId(h.assumptionIds, assumptionId)) {
    return [{ ...h, status: "invalidated" }, ...rest];
  }
  return [h, ...rest];
}

//@ pure
export function setOptionStatusAt(
  options: OptionRecord[],
  targetId: number,
  status: OptionStatus
): OptionRecord[] {
  //@ ensures \result.length === options.length
  //@ ensures forall(i, 0 <= i && i < options.length ==> (\result[i].id === options[i].id && \result[i].decisionId === options[i].decisionId && \result[i].createdSeq === options[i].createdSeq && \result[i].assumptionIds === options[i].assumptionIds && \result[i].pinned === options[i].pinned && \result[i].vetoed === options[i].vetoed && \result[i].pruneCount === options[i].pruneCount && \result[i].hasPruneReason === options[i].hasPruneReason && \result[i].injectedBy === options[i].injectedBy))
  //@ ensures forall(i, 0 <= i && i < options.length ==> (options[i].id === targetId ? \result[i].status === status : \result[i].status === options[i].status))
  //@ decreases options.length
  if (options.length === 0) return [];
  const h = options[0];
  const rest = setOptionStatusAt(options.slice(1), targetId, status);
  if (h.id === targetId) {
    return [{ ...h, status }, ...rest];
  }
  return [h, ...rest];
}

//@ pure
export function setOptionPinnedAt(
  options: OptionRecord[],
  targetId: number,
  pinned: boolean
): OptionRecord[] {
  //@ ensures \result.length === options.length
  //@ ensures forall(i, 0 <= i && i < options.length ==> (\result[i].id === options[i].id && \result[i].decisionId === options[i].decisionId && \result[i].createdSeq === options[i].createdSeq && \result[i].status === options[i].status && \result[i].assumptionIds === options[i].assumptionIds && \result[i].vetoed === options[i].vetoed && \result[i].pruneCount === options[i].pruneCount && \result[i].hasPruneReason === options[i].hasPruneReason && \result[i].injectedBy === options[i].injectedBy))
  //@ ensures forall(i, 0 <= i && i < options.length ==> (options[i].id === targetId ? \result[i].pinned === pinned : \result[i].pinned === options[i].pinned))
  //@ decreases options.length
  if (options.length === 0) return [];
  const h = options[0];
  const rest = setOptionPinnedAt(options.slice(1), targetId, pinned);
  if (h.id === targetId) {
    return [{ ...h, pinned }, ...rest];
  }
  return [h, ...rest];
}

//@ pure
export function setOptionVetoedAt(
  options: OptionRecord[],
  targetId: number,
  vetoed: boolean
): OptionRecord[] {
  //@ ensures \result.length === options.length
  //@ ensures forall(i, 0 <= i && i < options.length ==> (\result[i].id === options[i].id && \result[i].decisionId === options[i].decisionId && \result[i].createdSeq === options[i].createdSeq && \result[i].status === options[i].status && \result[i].assumptionIds === options[i].assumptionIds && \result[i].pinned === options[i].pinned && \result[i].pruneCount === options[i].pruneCount && \result[i].hasPruneReason === options[i].hasPruneReason && \result[i].injectedBy === options[i].injectedBy))
  //@ ensures forall(i, 0 <= i && i < options.length ==> (options[i].id === targetId ? \result[i].vetoed === vetoed : \result[i].vetoed === options[i].vetoed))
  //@ decreases options.length
  if (options.length === 0) return [];
  const h = options[0];
  const rest = setOptionVetoedAt(options.slice(1), targetId, vetoed);
  if (h.id === targetId) {
    return [{ ...h, vetoed }, ...rest];
  }
  return [h, ...rest];
}

//@ pure
export function applyBacktrackOptions(
  options: OptionRecord[],
  poppedRootId: number,
  poppedIds: number[],
  disposition: BacktrackDisposition,
  hasReason: boolean
): OptionRecord[] {
  //@ ensures \result.length === options.length
  //@ ensures forall(i, 0 <= i && i < options.length ==> (\result[i].id === options[i].id && \result[i].decisionId === options[i].decisionId && \result[i].createdSeq === options[i].createdSeq && \result[i].assumptionIds === options[i].assumptionIds && \result[i].pinned === options[i].pinned && \result[i].vetoed === options[i].vetoed && \result[i].injectedBy === options[i].injectedBy))
  //@ ensures forall(i, 0 <= i && i < options.length ==> (options[i].id === poppedRootId ? (disposition === "pruned" ? (\result[i].status === "pruned" && \result[i].pruneCount === options[i].pruneCount + 1 && \result[i].hasPruneReason === hasReason) : (\result[i].status === (options[i].status === "invalidated" ? "invalidated" : "deferred") && \result[i].pruneCount === options[i].pruneCount && \result[i].hasPruneReason === options[i].hasPruneReason)) : (containsId(poppedIds, options[i].id) ? (\result[i].status === (options[i].status === "invalidated" ? "invalidated" : "deferred") && \result[i].pruneCount === options[i].pruneCount && \result[i].hasPruneReason === options[i].hasPruneReason) : (\result[i].status === options[i].status && \result[i].pruneCount === options[i].pruneCount && \result[i].hasPruneReason === options[i].hasPruneReason))))
  //@ decreases options.length
  if (options.length === 0) return [];
  const h = options[0];
  const rest = applyBacktrackOptions(
    options.slice(1),
    poppedRootId,
    poppedIds,
    disposition,
    hasReason
  );
  if (h.id === poppedRootId) {
    if (disposition === "pruned") {
      return [
        {
          ...h,
          status: "pruned",
          pruneCount: h.pruneCount + 1,
          hasPruneReason: hasReason,
        },
        ...rest,
      ];
    }
    if (h.status === "invalidated") {
      return [h, ...rest];
    }
    return [{ ...h, status: "deferred" }, ...rest];
  }
  if (containsId(poppedIds, h.id)) {
    if (h.status === "invalidated") {
      return [h, ...rest];
    }
    return [{ ...h, status: "deferred" }, ...rest];
  }
  return [h, ...rest];
}

//@ pure
export function resolveSteerAt(
  steers: SteerRecord[],
  steerId: number
): SteerRecord[] {
  //@ ensures \result.length === steers.length
  //@ ensures forall(i, 0 <= i && i < steers.length ==> (\result[i].id === steers[i].id && \result[i].kind === steers[i].kind && \result[i].targetId === steers[i].targetId))
  //@ ensures forall(i, 0 <= i && i < steers.length ==> (steers[i].id === steerId ? \result[i].status === "resolved" : \result[i].status === steers[i].status))
  //@ decreases steers.length
  if (steers.length === 0) return [];
  const h = steers[0];
  const rest = resolveSteerAt(steers.slice(1), steerId);
  if (h.id === steerId) {
    return [{ ...h, status: "resolved" }, ...rest];
  }
  return [h, ...rest];
}

// ---------------------------------------------------------------------------
// Summary Folds (Path B.1 List-Sum Folds -> emitted directly to Quint pure defs)
// ---------------------------------------------------------------------------

//@ pure
export function countOpenFrontier(options: OptionRecord[]): number {
  //@ ensures \result >= 0 && \result <= options.length
  //@ decreases options.length
  if (options.length === 0) return 0;
  const add = options[0].status === "open" && !options[0].vetoed ? 1 : 0;
  return add + countOpenFrontier(options.slice(1));
}

//@ pure
export function countOptionsByStatus(
  options: OptionRecord[],
  target: OptionStatus
): number {
  //@ ensures \result >= 0 && \result <= options.length
  //@ decreases options.length
  if (options.length === 0) return 0;
  const add = options[0].status === target ? 1 : 0;
  return add + countOptionsByStatus(options.slice(1), target);
}

//@ pure
export function countOpenBlockingSteers(steers: SteerRecord[]): number {
  //@ ensures \result >= 0 && \result <= steers.length
  //@ decreases steers.length
  if (steers.length === 0) return 0;
  const add =
    steers[0].status === "open" && steers[0].kind !== "note" ? 1 : 0;
  return add + countOpenBlockingSteers(steers.slice(1));
}

//@ pure
export function summarizeLandscape(l: Landscape): LandscapeSummary {
  //@ ensures \result.openFrontierCount === countOpenFrontier(l.options)
  //@ ensures \result.chosenCount === countOptionsByStatus(l.options, "chosen")
  //@ ensures \result.deferredCount === countOptionsByStatus(l.options, "deferred")
  //@ ensures \result.prunedCount === countOptionsByStatus(l.options, "pruned")
  //@ ensures \result.invalidatedCount === countOptionsByStatus(l.options, "invalidated")
  //@ ensures \result.openBlockingSteers === countOpenBlockingSteers(l.steers)
  //@ ensures \result.activePathHealthy === activePathHealthy(l.options, l.assumptions, l.activePath)
  return {
    openFrontierCount: countOpenFrontier(l.options),
    chosenCount: countOptionsByStatus(l.options, "chosen"),
    deferredCount: countOptionsByStatus(l.options, "deferred"),
    prunedCount: countOptionsByStatus(l.options, "pruned"),
    invalidatedCount: countOptionsByStatus(l.options, "invalidated"),
    openBlockingSteers: countOpenBlockingSteers(l.steers),
    activePathHealthy: activePathHealthy(l.options, l.assumptions, l.activePath),
  };
}

// ---------------------------------------------------------------------------
// Verified State Machine Transitions (total: invalid transitions return `l`)
// ---------------------------------------------------------------------------

export function initialLandscape(): Landscape {
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === 1
  //@ ensures \result.options.length === 0
  //@ ensures \result.assumptions.length === 0
  //@ ensures \result.steers.length === 0
  //@ ensures \result.activePath.length === 0
  //@ ensures \result.rev === 0
  //@ ensures \result.concludedOptionId.tag === "absent"
  return {
    decisions: [{ id: 0, parentOptionId: { tag: "absent" }, createdSeq: 0 }],
    options: [],
    assumptions: [],
    steers: [],
    activePath: [],
    cursor: { tag: "at_decision", decisionId: 0 },
    nextSeq: 1,
    rev: 0,
    concludedOptionId: { tag: "absent" },
  };
}

export function addAssumption(
  l: Landscape,
  role: ActorRole,
  expectedRev: number
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === l.decisions.length
  //@ ensures \result.options.length === l.options.length
  //@ ensures canAddAssumption(l, role, expectedRev) ? (\result.assumptions.length === l.assumptions.length + 1 && \result.rev === l.rev + 1) : \result === l
  if (!canAddAssumption(l, role, expectedRev)) return l;
  const newAssumption: AssumptionRecord = {
    id: l.assumptions.length,
    status: "tentative",
  };
  return {
    ...l,
    assumptions: [...l.assumptions, newAssumption],
    rev: l.rev + 1,
  };
}

export function setAssumptionStatus(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  assumptionId: number,
  status: AssumptionStatus
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === l.decisions.length
  //@ ensures \result.options.length === l.options.length
  //@ ensures \result.assumptions.length === l.assumptions.length
  //@ ensures canSetAssumptionStatus(l, role, expectedRev, assumptionId) ? (\result.assumptions[assumptionId].status === status && \result.rev === l.rev + 1) : \result === l
  if (!canSetAssumptionStatus(l, role, expectedRev, assumptionId)) return l;
  const nextAssumptions = updateAssumptionAt(
    l.assumptions,
    assumptionId,
    status
  );
  const nextOptions =
    status === "falsified"
      ? invalidateOptionsByAssumption(l.options, assumptionId)
      : l.options;
  const nextConcluded: OptId =
    l.concludedOptionId.tag === "present" &&
    activePathHealthy(nextOptions, nextAssumptions, l.activePath)
      ? l.concludedOptionId
      : { tag: "absent" };
  return {
    ...l,
    assumptions: nextAssumptions,
    options: nextOptions,
    concludedOptionId: nextConcluded,
    rev: l.rev + 1,
  };
}

export function addOption(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  decisionId: number,
  assumptionIds: number[]
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === l.decisions.length
  //@ ensures canAddOption(l, role, expectedRev, decisionId, assumptionIds) ? (\result.options.length === l.options.length + 1 && \result.rev === l.rev + 1) : \result === l
  if (!canAddOption(l, role, expectedRev, decisionId, assumptionIds)) return l;
  const injectedBy: AuthorRole = role === "human" ? "human" : "agent";
  const initialStatus: OptionStatus = assumptionsIntact(
    l.assumptions,
    assumptionIds
  )
    ? "open"
    : "invalidated";
  const newOpt: OptionRecord = {
    id: l.options.length,
    decisionId,
    createdSeq: l.nextSeq,
    status: initialStatus,
    assumptionIds,
    pinned: false,
    vetoed: false,
    pruneCount: 0,
    hasPruneReason: false,
    injectedBy,
  };
  return {
    ...l,
    options: [...l.options, newOpt],
    nextSeq: l.nextSeq + 1,
    rev: l.rev + 1,
  };
}

export function chooseOption(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  optionId: number
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === l.decisions.length
  //@ ensures \result.options.length === l.options.length
  //@ ensures canChooseOption(l, role, expectedRev, optionId) ? (\result.activePath.length === l.activePath.length + 1 && \result.options[optionId].status === "chosen" && \result.cursor.tag === "at_option" && \result.cursor.optionId === optionId && \result.rev === l.rev + 1) : \result === l
  if (!canChooseOption(l, role, expectedRev, optionId)) return l;
  const nextOptions = setOptionStatusAt(l.options, optionId, "chosen");
  return {
    ...l,
    options: nextOptions,
    activePath: [...l.activePath, optionId],
    cursor: { tag: "at_option", optionId },
    concludedOptionId: { tag: "absent" },
    rev: l.rev + 1,
  };
}

export function openSubDecision(
  l: Landscape,
  role: ActorRole,
  expectedRev: number
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.options.length === l.options.length
  //@ ensures canOpenSubDecision(l, role, expectedRev) ? (\result.decisions.length === l.decisions.length + 1 && \result.cursor.tag === "at_decision" && \result.cursor.decisionId === l.decisions.length && \result.rev === l.rev + 1) : \result === l
  if (!canOpenSubDecision(l, role, expectedRev)) return l;
  const tip = l.activePath[l.activePath.length - 1];
  const newId = l.decisions.length;
  const newDec: DecisionRecord = {
    id: newId,
    parentOptionId: { tag: "present", id: tip },
    createdSeq: l.nextSeq,
  };
  return {
    ...l,
    decisions: [...l.decisions, newDec],
    cursor: { tag: "at_decision", decisionId: newId },
    nextSeq: l.nextSeq + 1,
    concludedOptionId: { tag: "absent" },
    rev: l.rev + 1,
  };
}

export function backtrack(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  targetDepth: number,
  disposition: BacktrackDisposition,
  hasReason: boolean
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === l.decisions.length
  //@ ensures \result.options.length === l.options.length
  //@ ensures canBacktrack(l, role, expectedRev, targetDepth, disposition, hasReason) ? (\result.activePath.length === targetDepth && \result.cursor.tag === "at_decision" && \result.cursor.decisionId === l.options[l.activePath[targetDepth]].decisionId && \result.rev === l.rev + 1) : \result === l
  if (
    !canBacktrack(l, role, expectedRev, targetDepth, disposition, hasReason)
  ) {
    return l;
  }
  const poppedRootId = l.activePath[targetDepth];
  const poppedIds = l.activePath.slice(targetDepth);
  const nextActivePath = l.activePath.slice(0, targetDepth);
  const targetDecisionId = l.options[poppedRootId].decisionId;
  const nextOptions = applyBacktrackOptions(
    l.options,
    poppedRootId,
    poppedIds,
    disposition,
    hasReason
  );
  return {
    ...l,
    options: nextOptions,
    activePath: nextActivePath,
    cursor: { tag: "at_decision", decisionId: targetDecisionId },
    concludedOptionId: { tag: "absent" },
    rev: l.rev + 1,
  };
}

export function reopenOption(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  optionId: number,
  hasNewEvidence: boolean
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === l.decisions.length
  //@ ensures \result.options.length === l.options.length
  //@ ensures canReopenOption(l, role, expectedRev, optionId, hasNewEvidence) ? (\result.options[optionId].status === "open" && \result.rev === l.rev + 1) : \result === l
  if (!canReopenOption(l, role, expectedRev, optionId, hasNewEvidence)) {
    return l;
  }
  const nextOptions = setOptionStatusAt(l.options, optionId, "open");
  return {
    ...l,
    options: nextOptions,
    rev: l.rev + 1,
  };
}

export function conclude(
  l: Landscape,
  role: ActorRole,
  expectedRev: number
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === l.decisions.length
  //@ ensures \result.options.length === l.options.length
  //@ ensures canConclude(l, role, expectedRev) ? (\result.concludedOptionId.tag === "present" && \result.concludedOptionId.id === l.activePath[l.activePath.length - 1] && \result.rev === l.rev + 1) : \result === l
  if (!canConclude(l, role, expectedRev)) return l;
  const tip = l.activePath[l.activePath.length - 1];
  return {
    ...l,
    concludedOptionId: { tag: "present", id: tip },
    rev: l.rev + 1,
  };
}

export function setPin(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  optionId: number,
  pinned: boolean
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === l.decisions.length
  //@ ensures \result.options.length === l.options.length
  //@ ensures canSetPin(l, role, expectedRev, optionId) ? (\result.options[optionId].pinned === pinned && \result.rev === l.rev + 1) : \result === l
  if (!canSetPin(l, role, expectedRev, optionId)) return l;
  return {
    ...l,
    options: setOptionPinnedAt(l.options, optionId, pinned),
    rev: l.rev + 1,
  };
}

export function setVeto(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  optionId: number,
  vetoed: boolean
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === l.decisions.length
  //@ ensures \result.options.length === l.options.length
  //@ ensures canSetVeto(l, role, expectedRev, optionId) ? (\result.options[optionId].vetoed === vetoed && \result.rev === l.rev + 1) : \result === l
  if (!canSetVeto(l, role, expectedRev, optionId)) return l;
  const nextOptions = setOptionVetoedAt(l.options, optionId, vetoed);
  const nextConcluded: OptId =
    l.concludedOptionId.tag === "present" &&
    activePathHealthy(nextOptions, l.assumptions, l.activePath)
      ? l.concludedOptionId
      : { tag: "absent" };
  return {
    ...l,
    options: nextOptions,
    concludedOptionId: nextConcluded,
    rev: l.rev + 1,
  };
}

export function addSteer(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  kind: SteerKind,
  targetId: number
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === l.decisions.length
  //@ ensures \result.options.length === l.options.length
  //@ ensures canAddSteer(l, role, expectedRev, kind, targetId) ? (\result.steers.length === l.steers.length + 1 && \result.rev === l.rev + 1) : \result === l
  if (!canAddSteer(l, role, expectedRev, kind, targetId)) return l;
  const newSteer: SteerRecord = {
    id: l.steers.length,
    kind,
    targetId,
    status: "open",
  };
  const nextConcluded: OptId =
    kind === "note" ? l.concludedOptionId : { tag: "absent" };
  return {
    ...l,
    steers: [...l.steers, newSteer],
    concludedOptionId: nextConcluded,
    rev: l.rev + 1,
  };
}

export function resolveSteer(
  l: Landscape,
  role: ActorRole,
  expectedRev: number,
  steerId: number
): Landscape {
  //@ requires wellFormed(l)
  //@ ensures wellFormed(\result)
  //@ ensures \result.decisions.length === l.decisions.length
  //@ ensures \result.options.length === l.options.length
  //@ ensures \result.steers.length === l.steers.length
  //@ ensures canResolveSteer(l, role, expectedRev, steerId) ? (\result.steers[steerId].status === "resolved" && \result.rev === l.rev + 1) : \result === l
  if (!canResolveSteer(l, role, expectedRev, steerId)) return l;
  return {
    ...l,
    steers: resolveSteerAt(l.steers, steerId),
    rev: l.rev + 1,
  };
}
