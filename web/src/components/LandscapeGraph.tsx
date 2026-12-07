import React, { useMemo } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Compass,
  GitBranch,
  Lock,
  PauseCircle,
  Sparkles,
  User,
  XCircle,
} from "lucide-react";
import type { Landscape } from "../../../core/src/ops.js";
import type { NodeMeta } from "../api.js";

export type SelectedNode =
  | { kind: "decision"; id: number }
  | { kind: "option"; id: number };

interface LayoutNode {
  key: string;
  kind: "decision" | "option";
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface LayoutEdge {
  fromKey: string;
  toKey: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isActive: boolean;
  isPruned: boolean;
  isInvalidated: boolean;
}

interface Props {
  state: Landscape;
  decisionsMeta: Record<number, NodeMeta>;
  optionsMeta: Record<number, NodeMeta>;
  selected: SelectedNode | null;
  onSelect: (node: SelectedNode) => void;
  whatIfInvalidatedIds: Set<number>;
  whatIfPinConflictIds: Set<number>;
}

const NODE_W = 248;
const DEC_H = 74;
const OPT_H = 96;
const COL_GAP = 72;
const ROW_GAP = 28;
const PAD = 36;

export const LandscapeGraph: React.FC<Props> = ({
  state,
  decisionsMeta,
  optionsMeta,
  selected,
  onSelect,
  whatIfInvalidatedIds,
  whatIfPinConflictIds,
}) => {
  const activeOptionSet = useMemo(() => new Set(state.activePath), [state.activePath]);

  const { nodes, edges, width, height } = useMemo(() => {
    // Build adjacency: decision -> options, option -> child decisions
    const optsByDec = new Map<number, number[]>();
    for (const o of state.options) {
      const list = optsByDec.get(o.decisionId) ?? [];
      list.push(o.id);
      optsByDec.set(o.decisionId, list);
    }
    const decsByOpt = new Map<number, number[]>();
    for (const d of state.decisions) {
      if (d.parentOptionId.tag === "present") {
        const list = decsByOpt.get(d.parentOptionId.id) ?? [];
        list.push(d.id);
        decsByOpt.set(d.parentOptionId.id, list);
      }
    }

    interface TreeItem {
      kind: "decision" | "option";
      id: number;
      depth: number;
      children: TreeItem[];
      leafUnits: number;
    }

    const buildTree = (kind: "decision" | "option", id: number, depth: number): TreeItem => {
      const childIds =
        kind === "decision" ? (optsByDec.get(id) ?? []) : (decsByOpt.get(id) ?? []);
      const childKind = kind === "decision" ? "option" : "decision";
      const children = childIds.map(cid => buildTree(childKind, cid, depth + 1));
      const leafUnits =
        children.length === 0
          ? 1
          : children.reduce((acc, c) => acc + c.leafUnits, 0);
      return { kind, id, depth, children, leafUnits };
    };

    const root = buildTree("decision", 0, 0);
    const outNodes: LayoutNode[] = [];
    const outEdges: LayoutEdge[] = [];
    let maxX = 0;
    let maxY = 0;

    const unitHeight = OPT_H + ROW_GAP;

    const place = (item: TreeItem, topY: number): LayoutNode => {
      const spanH = item.leafUnits * unitHeight;
      const h = item.kind === "decision" ? DEC_H : OPT_H;
      const x = PAD + item.depth * (NODE_W + COL_GAP);
      const y = topY + (spanH - h) / 2;
      const node: LayoutNode = {
        key: `${item.kind}:${item.id}`,
        kind: item.kind,
        id: item.id,
        x,
        y,
        width: NODE_W,
        height: h,
      };
      outNodes.push(node);
      maxX = Math.max(maxX, x + NODE_W + PAD);
      maxY = Math.max(maxY, y + h + PAD);

      let curY = topY;
      for (const child of item.children) {
        const childSpan = child.leafUnits * unitHeight;
        const childNode = place(child, curY);
        curY += childSpan;

        const isOptionChild = child.kind === "option";
        const opt = isOptionChild ? state.options[child.id] : state.options[item.id];
        const isActive = isOptionChild
          ? activeOptionSet.has(child.id)
          : activeOptionSet.has(item.id) &&
            ((state.cursor.tag === "at_decision" && state.cursor.decisionId === child.id) ||
              state.activePath.some(oId => state.options[oId].decisionId === child.id));

        outEdges.push({
          fromKey: node.key,
          toKey: childNode.key,
          x1: node.x + node.width,
          y1: node.y + node.height / 2,
          x2: childNode.x,
          y2: childNode.y + childNode.height / 2,
          isActive,
          isPruned: Boolean(opt && opt.status === "pruned"),
          isInvalidated: Boolean(
            opt && (opt.status === "invalidated" || whatIfInvalidatedIds.has(opt.id))
          ),
        });
      }
      return node;
    };

    place(root, PAD);
    return {
      nodes: outNodes,
      edges: outEdges,
      width: Math.max(760, maxX),
      height: Math.max(460, maxY),
    };
  }, [state, activeOptionSet, whatIfInvalidatedIds]);

  return (
    <div className="relative w-full h-full overflow-auto topo-bg">
      <div
        className="relative"
        style={{ width: `${width}px`, height: `${height}px`, minWidth: "100%", minHeight: "100%" }}
      >
        <svg
          className="absolute inset-0 pointer-events-none"
          width={width}
          height={height}
        >
          {edges.map(e => {
            const dx = (e.x2 - e.x1) * 0.52;
            const d = `M ${e.x1} ${e.y1} C ${e.x1 + dx} ${e.y1}, ${e.x2 - dx} ${e.y2}, ${e.x2} ${e.y2}`;
            const stroke = e.isInvalidated
              ? "#dc2626"
              : e.isActive
                ? "#d97706"
                : e.isPruned
                  ? "#d6d3d1"
                  : "#a8a29e";
            return (
              <path
                key={`${e.fromKey}->${e.toKey}`}
                d={d}
                fill="none"
                stroke={stroke}
                strokeWidth={e.isActive ? 3 : 1.75}
                strokeDasharray={e.isPruned || e.isInvalidated ? "5 4" : undefined}
              />
            );
          })}
        </svg>

        {nodes.map(n => {
          const isSelected =
            selected?.kind === n.kind && selected?.id === n.id;

          if (n.kind === "decision") {
            const meta = decisionsMeta[n.id];
            const isCursor =
              state.cursor.tag === "at_decision" && state.cursor.decisionId === n.id;
            const openSteerCount = state.steers.filter(
              s => s.status === "open" && s.kind !== "direct" && s.targetId === n.id
            ).length;

            return (
              <button
                key={n.key}
                type="button"
                onClick={() => onSelect({ kind: "decision", id: n.id })}
                style={{
                  left: `${n.x}px`,
                  top: `${n.y}px`,
                  width: `${n.width}px`,
                  height: `${n.height}px`,
                }}
                className={`absolute text-left rounded-xl px-3.5 py-2.5 border transition-all shadow-sm bg-white ${
                  isSelected
                    ? "ring-2 ring-amber-500 border-amber-500"
                    : isCursor
                      ? "border-amber-500 shadow-amber-100 shadow-md"
                      : "border-stone-300 hover:border-stone-400"
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 mb-1">
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-stone-500">
                    <GitBranch className="w-3.5 h-3.5 text-stone-400" />
                    D{n.id}
                  </span>
                  <div className="flex items-center gap-1">
                    {openSteerCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-100 text-indigo-700">
                        {openSteerCount} steer
                      </span>
                    )}
                    {isCursor && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800">
                        <Compass className="w-3 h-3" /> Cursor
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-xs font-semibold text-stone-800 line-clamp-2 leading-snug">
                  {meta?.title || `Decision D${n.id}`}
                </div>
              </button>
            );
          }

          const opt = state.options[n.id];
          const meta = optionsMeta[n.id];
          const isCursor =
            state.cursor.tag === "at_option" && state.cursor.optionId === n.id;
          const isConcluded =
            state.concludedOptionId.tag === "present" &&
            state.concludedOptionId.id === n.id;
          const isWhatIfHit = whatIfInvalidatedIds.has(n.id);
          const isPinConflict =
            (opt.pinned && (opt.status === "invalidated" || opt.vetoed)) ||
            whatIfPinConflictIds.has(n.id);
          const hasDirectSteer = state.steers.some(
            s => s.status === "open" && s.kind === "direct" && s.targetId === n.id
          );

          const statusStyles: Record<string, string> = {
            open: "bg-sky-50/90 border-sky-300 hover:border-sky-400",
            chosen: isConcluded
              ? "bg-emerald-50 border-emerald-500 shadow-emerald-100 shadow-md"
              : "bg-amber-50 border-amber-500 shadow-amber-100 shadow-md",
            deferred: "bg-stone-100 border-stone-300 text-stone-600",
            pruned: "bg-rose-50/60 border-rose-200 opacity-75",
            invalidated: "bg-red-50 border-red-400",
          };

          const baseStyle = isWhatIfHit
            ? "bg-red-50 border-red-500 border-dashed"
            : statusStyles[opt.status] ?? "bg-white border-stone-300";

          return (
            <button
              key={n.key}
              type="button"
              onClick={() => onSelect({ kind: "option", id: n.id })}
              style={{
                left: `${n.x}px`,
                top: `${n.y}px`,
                width: `${n.width}px`,
                height: `${n.height}px`,
              }}
              className={`absolute text-left rounded-xl px-3.5 py-2.5 border transition-all shadow-sm ${baseStyle} ${
                isSelected ? "ring-2 ring-stone-900" : ""
              }`}
            >
              <div className="flex items-center justify-between gap-1 mb-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono font-bold text-stone-600">
                    O{n.id}
                  </span>
                  <span className="text-[10px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded bg-white/80 border border-stone-200 text-stone-700">
                    {isConcluded
                      ? "concluded"
                      : isWhatIfHit
                        ? "what-if broken"
                        : opt.status}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {opt.injectedBy === "human" && (
                    <span title="Injected by human">
                      <User className="w-3.5 h-3.5 text-indigo-600" />
                    </span>
                  )}
                  {opt.pinned && (
                    <span
                      title="Human Pinned"
                      className={isPinConflict ? "text-red-600" : "text-violet-600"}
                    >
                      <Lock className="w-3.5 h-3.5" />
                    </span>
                  )}
                  {opt.vetoed && (
                    <span title="Human Vetoed" className="text-rose-600">
                      <Ban className="w-3.5 h-3.5" />
                    </span>
                  )}
                  {isConcluded && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  )}
                  {opt.status === "pruned" && (
                    <XCircle className="w-3.5 h-3.5 text-rose-500" />
                  )}
                  {opt.status === "deferred" && (
                    <PauseCircle className="w-3.5 h-3.5 text-stone-500" />
                  )}
                  {isCursor && !isConcluded && (
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                  )}
                </div>
              </div>

              <div
                className={`text-xs font-semibold leading-snug line-clamp-2 ${
                  opt.vetoed || opt.status === "pruned"
                    ? "line-through text-stone-500"
                    : "text-stone-900"
                }`}
              >
                {meta?.title || `Option O${n.id}`}
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px] text-stone-500">
                <div className="flex items-center gap-1 truncate">
                  {opt.assumptionIds.map(aId => {
                    const st = state.assumptions[aId]?.status;
                    return (
                      <span
                        key={aId}
                        className={`px-1 rounded font-mono ${
                          st === "falsified"
                            ? "bg-red-200 text-red-900 font-bold"
                            : st === "confirmed"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-stone-200 text-stone-700"
                        }`}
                      >
                        A{aId}
                      </span>
                    );
                  })}
                </div>
                {isPinConflict ? (
                  <span className="inline-flex items-center gap-0.5 font-semibold text-red-700">
                    <AlertTriangle className="w-3 h-3" /> Pin Conflict
                  </span>
                ) : hasDirectSteer ? (
                  <span className="px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700 font-semibold">
                    Explore Next
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
