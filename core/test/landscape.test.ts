import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initialLandscape,
  previewFalsifyAssumption,
  replayEvents,
  summarizeLandscape,
  tryApply,
  wellFormed,
  type EventEnvelope,
} from "../src/ops.js";

test("full agent exploration, nogood invalidation, pin conflict, backtrack, reopen, and conclusion", () => {
  let s = initialLandscape();
  const events: EventEnvelope[] = [];
  const step = (role: "human" | "agent" | "viewer", op: EventEnvelope["op"], expectedRev = s.rev) => {
    const res = tryApply(s, role, expectedRev, op);
    if (res.applied) {
      events.push({ role, expectedRev, op });
      s = res.state;
    }
    return res;
  };

  assert.equal(wellFormed(s), true);
  assert.equal(s.rev, 0);

  // Viewer cannot mutate
  assert.equal(step("viewer", { tag: "add_assumption" }).applied, false);

  // Add assumption A0: "SQLite DO supports FTS5"
  assert.equal(step("agent", { tag: "add_assumption" }).applied, true);
  assert.equal(s.assumptions.length, 1);

  // Fork two options under D0: O0 (depends on A0), O1 (independent)
  assert.equal(step("agent", { tag: "add_option", decisionId: 0, assumptionIds: [0] }).applied, true);
  assert.equal(step("agent", { tag: "add_option", decisionId: 0, assumptionIds: [] }).applied, true);
  assert.equal(summarizeLandscape(s).openFrontierCount, 2);

  // Agent cannot pin or veto
  assert.equal(step("agent", { tag: "set_pin", optionId: 0, pinned: true }).applied, false);
  assert.equal(step("agent", { tag: "set_veto", optionId: 1, vetoed: true }).applied, false);

  // Agent chooses O0
  assert.equal(step("agent", { tag: "choose_option", optionId: 0 }).applied, true);
  assert.deepEqual(s.activePath, [0]);
  assert.deepEqual(s.cursor, { tag: "at_option", optionId: 0 });

  // Stale revision rejected
  assert.equal(step("agent", { tag: "open_sub_decision" }, s.rev - 1).applied, false);

  // Human pins O0
  assert.equal(step("human", { tag: "set_pin", optionId: 0, pinned: true }).applied, true);

  // Agent cannot backtrack past pinned O0
  assert.equal(
    step("agent", {
      tag: "backtrack",
      targetDepth: 0,
      disposition: "pruned",
      hasReason: true,
    }).applied,
    false
  );

  // Client-side what-if preview: falsifying A0 invalidates O0 and flags pin conflict
  const preview = previewFalsifyAssumption(s, 0);
  assert.deepEqual(preview.newlyInvalidatedOptionIds, [0]);
  assert.equal(preview.breaksActivePath, true);
  assert.deepEqual(preview.blockedByPinOptionIds, [0]);

  // Actually falsify A0 -> O0 becomes invalidated, stays pinned, blocks forward progress
  assert.equal(
    step("agent", { tag: "set_assumption_status", assumptionId: 0, status: "falsified" }).applied,
    true
  );
  assert.equal(s.options[0].status, "invalidated");
  assert.equal(s.options[0].pinned, true);
  assert.equal(step("agent", { tag: "open_sub_decision" }).applied, false);
  assert.equal(step("agent", { tag: "conclude" }).applied, false);

  // Human unpins O0 so agent can backtrack and prune O0 (must have reason!)
  assert.equal(step("human", { tag: "set_pin", optionId: 0, pinned: false }).applied, true);
  assert.equal(
    step("agent", {
      tag: "backtrack",
      targetDepth: 0,
      disposition: "pruned",
      hasReason: false,
    }).applied,
    false
  );
  assert.equal(
    step("agent", {
      tag: "backtrack",
      targetDepth: 0,
      disposition: "pruned",
      hasReason: true,
    }).applied,
    true
  );
  assert.equal(s.options[0].status, "pruned");
  assert.equal(s.options[0].pruneCount, 1);
  assert.deepEqual(s.activePath, []);
  assert.deepEqual(s.cursor, { tag: "at_decision", decisionId: 0 });

  // Anti-thrashing: cannot re-choose pruned O0 directly
  assert.equal(step("agent", { tag: "choose_option", optionId: 0 }).applied, false);

  // Human adds a blocking steer directing agent to O1
  assert.equal(step("human", { tag: "add_steer", kind: "direct", targetId: 1 }).applied, true);

  // Agent chooses O1
  assert.equal(step("agent", { tag: "choose_option", optionId: 1 }).applied, true);

  // Cannot conclude while blocking steer is still open
  assert.equal(step("agent", { tag: "conclude" }).applied, false);

  // Resolve steer -> conclude succeeds
  assert.equal(step("agent", { tag: "resolve_steer", steerId: 0 }).applied, true);
  assert.equal(step("agent", { tag: "conclude" }).applied, true);
  assert.deepEqual(s.concludedOptionId, { tag: "present", id: 1 });

  // Replaying the exact event log reproduces identical state
  assert.deepEqual(replayEvents(events), s);
  assert.equal(wellFormed(s), true);
});
