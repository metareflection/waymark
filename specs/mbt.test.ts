import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runQuintMBT } from "lemmascript-quint/connect";
import {
  applyOp,
  initialLandscape,
  replayEvents,
  type ActorRole,
  type AssumptionStatus,
  type BacktrackDisposition,
  type Cursor,
  type EventEnvelope,
  type Landscape,
  type LandscapeOp,
  type OptId,
  type SteerKind,
} from "../core/src/ops.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function decodeOptId(raw: unknown): OptId {
  const obj = raw as { tag?: string; value?: { id?: number } };
  if (obj && obj.tag === "Present" && obj.value && typeof obj.value.id === "number") {
    return { tag: "present", id: obj.value.id };
  }
  return { tag: "absent" };
}

function decodeCursor(raw: unknown): Cursor {
  const obj = raw as { tag?: string; value?: { decisionId?: number; optionId?: number } };
  if (obj && obj.tag === "At_option" && obj.value && typeof obj.value.optionId === "number") {
    return { tag: "at_option", optionId: obj.value.optionId };
  }
  return {
    tag: "at_decision",
    decisionId: obj?.value?.decisionId ?? 0,
  };
}

function normalizeSpecLandscape(raw: unknown): Landscape {
  const s = raw as {
    decisions: Array<{ id: number; parentOptionId: unknown; createdSeq: number }>;
    options: Landscape["options"];
    assumptions: Landscape["assumptions"];
    steers: Landscape["steers"];
    activePath: number[];
    cursor: unknown;
    nextSeq: number;
    rev: number;
    concludedOptionId: unknown;
  };
  return {
    decisions: s.decisions.map(d => ({
      id: d.id,
      parentOptionId: decodeOptId(d.parentOptionId),
      createdSeq: d.createdSeq,
    })),
    options: s.options.map(o => ({ ...o, assumptionIds: [...o.assumptionIds] })),
    assumptions: s.assumptions.map(a => ({ ...a })),
    steers: s.steers.map(st => ({ ...st })),
    activePath: [...s.activePath],
    cursor: decodeCursor(s.cursor),
    nextSeq: s.nextSeq,
    rev: s.rev,
    concludedOptionId: decodeOptId(s.concludedOptionId),
  };
}

class EventSourcedLandscapeStore {
  private events: EventEnvelope[] = [];
  private state: Landscape = initialLandscape();

  dispatch(role: ActorRole, expectedRev: number, op: LandscapeOp): void {
    const next = applyOp(this.state, role, expectedRev, op);
    if (next.rev !== this.state.rev) {
      this.events.push({ role, expectedRev, op });
      this.state = next;
    }
  }

  getSnapshot(): Landscape {
    return this.state;
  }

  replayFromLog(): Landscape {
    return replayEvents(this.events);
  }
}

test("quint-connect MBT: real TypeScript LandscapeStore matches Quint protocol across all 12 actions", async () => {
  const report = await runQuintMBT<Landscape>({
    spec: path.join(REPO_ROOT, "specs/landscape.qnt"),
    main: "landscape_sim",
    nTraces: 60,
    maxSteps: 30,
    seed: "0x7a1a0",
    invariant: "Safety",
    backend: "typescript",
    decode: { bigint: "number", sets: "set", maps: "map" },
    requiredActions: [
      "addAssumptionAction",
      "setAssumptionStatusAction",
      "addOptionAction",
      "chooseOptionAction",
      "openSubDecisionAction",
      "backtrackAction",
      "reopenOptionAction",
      "concludeAction",
      "setPinAction",
      "setVetoAction",
      "addSteerAction",
      "resolveSteerAction",
    ],
    createDriver: () => {
      const store = new EventSourcedLandscapeStore();
      return {
        getState: () => store.getSnapshot(),
        step: (actionName, picks) => {
          if (actionName === "init") return;
          const v = picks as Record<string, unknown>;
          const role = v.role as ActorRole;
          const expectedRev = v.expectedRev as number;

          switch (actionName) {
            case "addAssumptionAction":
              store.dispatch(role, expectedRev, { tag: "add_assumption" });
              break;
            case "setAssumptionStatusAction":
              store.dispatch(role, expectedRev, {
                tag: "set_assumption_status",
                assumptionId: v.aId as number,
                status: v.st as AssumptionStatus,
              });
              break;
            case "addOptionAction": {
              const depChoice = v.depChoice as number;
              store.dispatch(role, expectedRev, {
                tag: "add_option",
                decisionId: v.dId as number,
                assumptionIds: depChoice < 0 ? [] : [depChoice],
              });
              break;
            }
            case "chooseOptionAction":
              store.dispatch(role, expectedRev, {
                tag: "choose_option",
                optionId: v.oId as number,
              });
              break;
            case "openSubDecisionAction":
              store.dispatch(role, expectedRev, { tag: "open_sub_decision" });
              break;
            case "backtrackAction":
              store.dispatch(role, expectedRev, {
                tag: "backtrack",
                targetDepth: v.targetDepth as number,
                disposition: v.disposition as BacktrackDisposition,
                hasReason: v.hasReason as boolean,
              });
              break;
            case "reopenOptionAction":
              store.dispatch(role, expectedRev, {
                tag: "reopen_option",
                optionId: v.oId as number,
                hasNewEvidence: v.hasNewEvidence as boolean,
              });
              break;
            case "concludeAction":
              store.dispatch(role, expectedRev, { tag: "conclude" });
              break;
            case "setPinAction":
              store.dispatch(role, expectedRev, {
                tag: "set_pin",
                optionId: v.oId as number,
                pinned: v.pinned as boolean,
              });
              break;
            case "setVetoAction":
              store.dispatch(role, expectedRev, {
                tag: "set_veto",
                optionId: v.oId as number,
                vetoed: v.vetoed as boolean,
              });
              break;
            case "addSteerAction":
              store.dispatch(role, expectedRev, {
                tag: "add_steer",
                kind: v.kind as SteerKind,
                targetId: v.targetId as number,
              });
              break;
            case "resolveSteerAction":
              store.dispatch(role, expectedRev, {
                tag: "resolve_steer",
                steerId: v.sId as number,
              });
              break;
            default:
              throw new Error(`Unhandled Quint action: ${actionName}`);
          }
          assert.deepEqual(store.replayFromLog(), store.getSnapshot());
        },
      };
    },
    extractSpecState: rawState =>
      normalizeSpecLandscape(rawState["landscape_sim::landscape_protocol::state"]),
  });

  assert.equal(report.tracesReplayed, 60);
  assert.equal(report.totalSteps, 1860);
});
