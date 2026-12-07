import type {
  ActorRole,
  AssumptionStatus,
  BacktrackDisposition,
  Landscape,
  LandscapeOp,
  LandscapeSummary,
  SteerKind,
} from "../../core/src/ops.js";

export type ShareRedactionMode = "full" | "structural_only";

export type ObservationType = "note" | "file_span" | "command_result" | "url";

export type ObservationVisibility = "structural" | "private";

export interface NodeMeta {
  kind: "decision" | "option" | "assumption" | "steer";
  id: number;
  title: string;
  rationale: string;
  extra: Record<string, unknown>;
  createdAt: number;
}

export interface ObservationEntry {
  id: number;
  nodeKind: "decision" | "option" | "assumption";
  nodeId: number;
  obsType: ObservationType;
  summary: string;
  payload: Record<string, unknown>;
  visibility: ObservationVisibility;
  author: "human" | "agent";
  createdAt: number;
}

export interface EventLogEntry {
  seq: number;
  rev: number;
  role: ActorRole;
  expectedRev: number;
  op: LandscapeOp;
  note?: string;
  createdAt: number;
}

export interface ShareInfo {
  enabled: boolean;
  mode: ShareRedactionMode;
  viewSecret?: string;
}

export interface WorkspaceSnapshot {
  workspaceId: string;
  title: string;
  rootQuestion: string;
  role: ActorRole;
  redaction: ShareRedactionMode;
  createdAt: number;
  updatedAt: number;
  state: Landscape;
  summary: LandscapeSummary;
  decisionsMeta: Record<number, NodeMeta>;
  optionsMeta: Record<number, NodeMeta>;
  assumptionsMeta: Record<number, NodeMeta>;
  steersMeta: Record<number, NodeMeta>;
  observations: ObservationEntry[];
  events: EventLogEntry[];
  share: ShareInfo;
}

export interface WorkspaceListItem {
  workspaceId: string;
  title: string;
  rootQuestion: string;
  rev: number;
  openFrontierCount: number;
  prunedCount: number;
  concluded: boolean;
  openBlockingSteers: number;
  createdAt: number;
  updatedAt: number;
}

export interface ForkOptionInput {
  title: string;
  rationale?: string;
  assumptionIds?: number[];
}

export interface ObserveInput {
  nodeKind?: "decision" | "option" | "assumption";
  nodeId?: number;
  obsType?: ObservationType;
  summary?: string;
  payload?: Record<string, unknown>;
  visibility?: ObservationVisibility;
  addAssumptions?: Array<{ title: string; rationale?: string }>;
  updateAssumptions?: Array<{
    assumptionId: number;
    status: AssumptionStatus;
    rationale?: string;
  }>;
}

export interface BacktrackInput {
  targetDepth: number;
  disposition: BacktrackDisposition;
  reason?: string;
  learnedConstraint?: string;
  pivotToOptionId?: number;
  pivotRationale?: string;
}

export interface SteerInput {
  kind: SteerKind;
  targetId: number;
  message: string;
}
