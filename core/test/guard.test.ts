import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PreconditionError,
  addAssumption,
  backtrack,
  can,
  chooseOption,
  initialLandscape,
  previewFalsifyAssumption,
  setAssumptionStatus,
  tryApply,
  type Landscape,
} from "../src/ops.js";
import { decisionWellFormedAt, noPinnedFrom } from "../src/landscape.guarded.js";

function validLandscapeWithOption(): Landscape {
  let s = initialLandscape();
  s = tryApply(s, "agent", s.rev, { tag: "add_assumption" }).state;
  s = tryApply(s, "agent", s.rev, {
    tag: "add_option",
    decisionId: 0,
    assumptionIds: [0],
  }).state;
  return s;
}

test("lsc guard fails closed on broken tree acyclicity / dangling parentOptionId", () => {
  const base = validLandscapeWithOption();
  // Corrupt: add a decision D1 whose parentOptionId points to nonexistent option 99
  const corrupted: Landscape = {
    ...base,
    decisions: [
      ...base.decisions,
      { id: 1, parentOptionId: { tag: "present", id: 99 }, createdSeq: 99 },
    ],
  };

  assert.equal(can.chooseOption(corrupted, "agent", corrupted.rev, 0), false);
  assert.throws(
    () => tryApply(corrupted, "agent", corrupted.rev, { tag: "choose_option", optionId: 0 }),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "chooseOption" &&
      err.clauseId === "chooseOption#0",
  );
});

test("lsc guard fails closed on desynced cursor / broken activePath chain", () => {
  const base = validLandscapeWithOption();
  // Corrupt: cursor claims to be at_option(0) while activePath is empty
  const desynced: Landscape = {
    ...base,
    activePath: [],
    cursor: { tag: "at_option", optionId: 0 },
  };

  assert.equal(can.backtrack(desynced, "agent", desynced.rev, 0, "pruned", true), false);
  assert.throws(
    () => backtrack(desynced, "agent", desynced.rev, 0, "pruned", true),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "backtrack" &&
      err.clauseId === "backtrack#0",
  );
});

test("lsc guard fails closed on dangling assumption foreign keys in What-If Falsify & setAssumptionStatus", () => {
  const base = validLandscapeWithOption();
  // Corrupt: option O0 references nonexistent assumption A42
  const dangling: Landscape = {
    ...base,
    options: [{ ...base.options[0], assumptionIds: [42] }],
  };

  assert.equal(can.setAssumptionStatus(dangling, "human", dangling.rev, 0, "falsified"), false);
  assert.throws(
    () => previewFalsifyAssumption(dangling, 0),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "setAssumptionStatus" &&
      err.clauseId === "setAssumptionStatus#0",
  );
  assert.throws(
    () => setAssumptionStatus(dangling, "human", dangling.rev, 0, "falsified"),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "setAssumptionStatus" &&
      err.clauseId === "setAssumptionStatus#0",
  );
});

test("lsc guard fails closed on negative revision and out-of-bounds helper indices", () => {
  const negRev: Landscape = { ...initialLandscape(), rev: -1 };
  assert.throws(
    () => addAssumption(negRev, "agent", -1),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "addAssumption" &&
      err.clauseId === "addAssumption#0",
  );

  // Valid state passes can.* preflight and transition cleanly
  const ok = validLandscapeWithOption();
  assert.equal(can.chooseOption(ok, "agent", ok.rev, 0), true);
  const chosen = chooseOption(ok, "agent", ok.rev, 0);
  assert.deepEqual(chosen.activePath, [0]);

  // Direct guarded index helpers reject out-of-bounds callers
  assert.throws(
    () => noPinnedFrom(chosen.options, chosen.activePath, -1),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "noPinnedFrom" &&
      err.clauseId === "noPinnedFrom#0",
  );
  assert.throws(
    () => decisionWellFormedAt(chosen.decisions, chosen.options, chosen.nextSeq, 0),
    (err: unknown) =>
      err instanceof PreconditionError &&
      err.fn === "decisionWellFormedAt" &&
      err.clauseId === "decisionWellFormedAt#0",
  );
});
