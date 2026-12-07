import React, { useState } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  Compass,
  EyeOff,
  FlaskConical,
  Lock,
  MessageSquare,
  Plus,
  RotateCcw,
  ShieldAlert,
  Unlock,
} from "lucide-react";
import type { Landscape } from "../../../core/src/ops.js";
import type { WorkspaceSnapshot } from "../api.js";
import type { SelectedNode } from "./LandscapeGraph.js";

interface Props {
  snapshot: WorkspaceSnapshot;
  displayState: Landscape;
  isReplaying: boolean;
  isOwner: boolean;
  selected: SelectedNode | null;
  onSelect: (n: SelectedNode) => void;
  whatIfAssumptionId: number | null;
  onToggleWhatIf: (aId: number | null) => void;
  whatIfSummary: {
    newlyInvalidatedOptionIds: number[];
    breaksActivePath: boolean;
    blockedByPinOptionIds: number[];
  } | null;
  onHumanAction: (action: Record<string, unknown>) => Promise<void>;
}

export const InspectorPanel: React.FC<Props> = ({
  snapshot,
  displayState,
  isReplaying,
  isOwner,
  selected,
  onSelect,
  whatIfAssumptionId,
  onToggleWhatIf,
  whatIfSummary,
  onHumanAction,
}) => {
  const [tab, setTab] = useState<"node" | "assumptions" | "steers" | "log">("node");
  const [busy, setBusy] = useState(false);
  const [injectTitle, setInjectTitle] = useState("");
  const [injectRationale, setInjectRationale] = useState("");
  const [steerMsg, setSteerMsg] = useState("");
  const [reopenEvidence, setReopenEvidence] = useState("");

  const canMutate = isOwner && !isReplaying;

  const run = async (action: Record<string, unknown>) => {
    setBusy(true);
    try {
      await onHumanAction({
        expectedRev: snapshot.state.rev,
        ...action,
      });
    } finally {
      setBusy(false);
    }
  };

  const openSteers = displayState.steers.filter(s => s.status === "open");

  return (
    <aside className="w-96 border-l border-stone-200 bg-white flex flex-col h-full shrink-0">
      {/* Tabs */}
      <div className="flex border-b border-stone-200 px-2 pt-2 gap-1 bg-stone-50/70">
        {(
          [
            ["node", "Inspector"],
            ["assumptions", `Assumptions (${displayState.assumptions.length})`],
            ["steers", `Steers (${openSteers.length})`],
            ["log", `Log (${snapshot.events.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-t-lg border-b-2 transition-colors ${
              tab === key
                ? "border-amber-600 text-stone-900 bg-white"
                : "border-transparent text-stone-500 hover:text-stone-800"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {tab === "node" && (
          <>
            {!selected ? (
              <div className="text-xs text-stone-500 py-8 text-center">
                Click any Decision (`D#`) or Option (`O#`) on the landscape to inspect
                provenance, observations, and steering controls.
              </div>
            ) : selected.kind === "option" ? (
              (() => {
                const opt = displayState.options[selected.id];
                if (!opt) return null;
                const meta = snapshot.optionsMeta[opt.id];
                const pathDepth = displayState.activePath.indexOf(opt.id);
                const obs = snapshot.observations.filter(
                  o => o.nodeKind === "option" && o.nodeId === opt.id
                );
                const isPinConflict =
                  opt.pinned && (opt.status === "invalidated" || opt.vetoed);

                return (
                  <div className="space-y-4">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-stone-100 text-stone-700">
                          O{opt.id}
                        </span>
                        <span className="text-[11px] uppercase tracking-wide font-semibold text-stone-600">
                          {opt.status}
                        </span>
                        <span className="text-[11px] text-stone-400">
                          under D{opt.decisionId}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-stone-900">
                        {meta?.title || `Option O${opt.id}`}
                      </h3>
                      {meta?.rationale && (
                        <p className="text-xs text-stone-600 mt-1 leading-relaxed">
                          {meta.rationale}
                        </p>
                      )}
                    </div>

                    {isPinConflict && (
                      <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-800 flex gap-2">
                        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-semibold">Pin Conflict</div>
                          <p className="mt-0.5 text-red-700">
                            This option is human-pinned but{" "}
                            {opt.status === "invalidated"
                              ? "an underlying assumption was falsified"
                              : "also vetoed"}
                            . The agent cannot backtrack past it until you unpin it.
                          </p>
                        </div>
                      </div>
                    )}

                    {Boolean(meta?.extra?.backtrackReason) && (
                      <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-xs">
                        <div className="font-semibold text-rose-800 mb-0.5">
                          Backtrack Reason ({opt.pruneCount}x pruned)
                        </div>
                        <div className="text-rose-700">
                          {String(meta.extra.backtrackReason)}
                        </div>
                      </div>
                    )}

                    {/* Human Steering Controls */}
                    {canMutate && (
                      <div className="space-y-2 border-t border-stone-200 pt-3">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                          Human Steering
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              run({
                                type: "set_pin",
                                optionId: opt.id,
                                pinned: !opt.pinned,
                              })
                            }
                            className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border ${
                              opt.pinned
                                ? "bg-violet-50 border-violet-300 text-violet-800"
                                : "bg-white border-stone-300 text-stone-700 hover:bg-stone-50"
                            }`}
                          >
                            {opt.pinned ? (
                              <>
                                <Unlock className="w-3.5 h-3.5" /> Unpin
                              </>
                            ) : (
                              <>
                                <Lock className="w-3.5 h-3.5" /> Pin Branch
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              run({
                                type: "set_veto",
                                optionId: opt.id,
                                vetoed: !opt.vetoed,
                              })
                            }
                            className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border ${
                              opt.vetoed
                                ? "bg-rose-50 border-rose-300 text-rose-800"
                                : "bg-white border-stone-300 text-stone-700 hover:bg-stone-50"
                            }`}
                          >
                            <Ban className="w-3.5 h-3.5" />
                            {opt.vetoed ? "Remove Veto" : "Veto"}
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            run({
                              type: "add_steer",
                              kind: "direct",
                              targetId: opt.id,
                              message: `Explore O${opt.id}: ${meta?.title ?? ""}`,
                            })
                          }
                          className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-50 border border-indigo-200 text-indigo-800 hover:bg-indigo-100"
                        >
                          <Compass className="w-3.5 h-3.5" /> Direct Agent: Explore Next
                        </button>

                        {pathDepth >= 0 && !opt.pinned && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              run({
                                type: "backtrack",
                                targetDepth: pathDepth,
                                disposition: "deferred",
                                reason: "Human deferred branch via UI",
                              })
                            }
                            className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 border border-amber-200 text-amber-900 hover:bg-amber-100"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Backtrack to D
                            {opt.decisionId} (defer)
                          </button>
                        )}

                        {(opt.status === "pruned" ||
                          (opt.status === "invalidated" && pathDepth < 0)) && (
                          <div className="flex gap-1.5 pt-1">
                            <input
                              type="text"
                              value={reopenEvidence}
                              onChange={e => setReopenEvidence(e.target.value)}
                              placeholder="New evidence to reopen..."
                              className="flex-1 text-xs px-2.5 py-1.5 rounded-lg border border-stone-300"
                            />
                            <button
                              type="button"
                              disabled={busy || !reopenEvidence.trim()}
                              onClick={async () => {
                                await run({
                                  type: "reopen",
                                  optionId: opt.id,
                                  newEvidence: reopenEvidence.trim(),
                                });
                                setReopenEvidence("");
                              }}
                              className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-stone-900 text-white disabled:opacity-40"
                            >
                              Reopen
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Dependencies */}
                    <div className="border-t border-stone-200 pt-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500 mb-2">
                        Relies on Assumptions
                      </div>
                      {opt.assumptionIds.length === 0 ? (
                        <div className="text-xs text-stone-400">
                          No declared assumption dependencies.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {opt.assumptionIds.map(aId => {
                            const a = displayState.assumptions[aId];
                            const am = snapshot.assumptionsMeta[aId];
                            return (
                              <div
                                key={aId}
                                className="text-xs p-2 rounded-lg border border-stone-200 bg-stone-50 flex items-center justify-between gap-2"
                              >
                                <span className="truncate">
                                  <span className="font-mono font-semibold mr-1.5">
                                    A{aId}
                                  </span>
                                  {am?.title ?? ""}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                    a?.status === "falsified"
                                      ? "bg-red-100 text-red-700"
                                      : a?.status === "confirmed"
                                        ? "bg-emerald-100 text-emerald-700"
                                        : "bg-stone-200 text-stone-700"
                                  }`}
                                >
                                  {a?.status}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Observations */}
                    <div className="border-t border-stone-200 pt-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500 mb-2">
                        Observations ({obs.length})
                      </div>
                      {obs.length === 0 ? (
                        <div className="text-xs text-stone-400">
                          No observations attached to O{opt.id}.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {obs.map(item => (
                            <div
                              key={item.id}
                              className="p-2.5 rounded-lg border border-stone-200 bg-stone-50/70 text-xs"
                            >
                              <div className="flex items-center justify-between gap-1 text-[10px] text-stone-500 mb-1">
                                <span className="font-mono uppercase">
                                  {item.obsType} · {item.author}
                                </span>
                                {item.visibility === "private" && (
                                  <span className="inline-flex items-center gap-0.5 text-amber-700 font-medium">
                                    <EyeOff className="w-3 h-3" /> private
                                  </span>
                                )}
                              </div>
                              <div className="text-stone-800">{item.summary}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()
            ) : (
              (() => {
                const dec = displayState.decisions[selected.id];
                if (!dec) return null;
                const meta = snapshot.decisionsMeta[dec.id];
                const childOpts = displayState.options.filter(
                  o => o.decisionId === dec.id
                );
                const obs = snapshot.observations.filter(
                  o => o.nodeKind === "decision" && o.nodeId === dec.id
                );

                return (
                  <div className="space-y-4">
                    <div>
                      <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-stone-100 text-stone-700">
                        D{dec.id}
                      </span>
                      <h3 className="text-sm font-semibold text-stone-900 mt-1.5">
                        {meta?.title || `Decision D${dec.id}`}
                      </h3>
                      <div className="text-xs text-stone-500 mt-1">
                        {childOpts.length} option{childOpts.length === 1 ? "" : "s"}
                      </div>
                    </div>

                    {childOpts.length > 0 && (
                      <div className="space-y-1.5">
                        {childOpts.map(o => (
                          <button
                            key={o.id}
                            type="button"
                            onClick={() => onSelect({ kind: "option", id: o.id })}
                            className="w-full text-left p-2 rounded-lg border border-stone-200 hover:border-stone-400 text-xs flex items-center justify-between"
                          >
                            <span className="truncate">
                              <span className="font-mono font-semibold mr-1.5">
                                O{o.id}
                              </span>
                              {snapshot.optionsMeta[o.id]?.title ?? ""}
                            </span>
                            <span className="text-[10px] uppercase text-stone-500">
                              {o.status}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {canMutate && (
                      <>
                        <div className="border-t border-stone-200 pt-3 space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                            Inject Human Option
                          </div>
                          <input
                            type="text"
                            value={injectTitle}
                            onChange={e => setInjectTitle(e.target.value)}
                            placeholder="Option title the agent missed..."
                            className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-stone-300"
                          />
                          <input
                            type="text"
                            value={injectRationale}
                            onChange={e => setInjectRationale(e.target.value)}
                            placeholder="Optional rationale..."
                            className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-stone-300"
                          />
                          <button
                            type="button"
                            disabled={busy || !injectTitle.trim()}
                            onClick={async () => {
                              await run({
                                type: "inject_option",
                                decisionId: dec.id,
                                title: injectTitle.trim(),
                                rationale: injectRationale.trim(),
                              });
                              setInjectTitle("");
                              setInjectRationale("");
                            }}
                            className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-stone-900 text-white disabled:opacity-40"
                          >
                            <Plus className="w-3.5 h-3.5" /> Add Option to D{dec.id}
                          </button>
                        </div>

                        <div className="border-t border-stone-200 pt-3 space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                            Leave Steer on D{dec.id}
                          </div>
                          <input
                            type="text"
                            value={steerMsg}
                            onChange={e => setSteerMsg(e.target.value)}
                            placeholder="Directive or note for the agent..."
                            className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-stone-300"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={busy || !steerMsg.trim()}
                              onClick={async () => {
                                await run({
                                  type: "add_steer",
                                  kind: "note",
                                  targetId: dec.id,
                                  message: steerMsg.trim(),
                                });
                                setSteerMsg("");
                              }}
                              className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-stone-300 hover:bg-stone-50 disabled:opacity-40"
                            >
                              <MessageSquare className="w-3.5 h-3.5" /> Note
                            </button>
                            <button
                              type="button"
                              disabled={busy || !steerMsg.trim()}
                              onClick={async () => {
                                await run({
                                  type: "add_steer",
                                  kind: "force_backtrack",
                                  targetId: dec.id,
                                  message: steerMsg.trim(),
                                });
                                setSteerMsg("");
                              }}
                              className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-200 disabled:opacity-40"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Backtrack Steer
                            </button>
                          </div>
                        </div>
                      </>
                    )}

                    {obs.length > 0 && (
                      <div className="border-t border-stone-200 pt-3 space-y-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                          Observations ({obs.length})
                        </div>
                        {obs.map(item => (
                          <div
                            key={item.id}
                            className="p-2.5 rounded-lg border border-stone-200 bg-stone-50/70 text-xs"
                          >
                            <div className="text-[10px] text-stone-500 font-mono uppercase mb-0.5">
                              {item.obsType} · {item.author}
                            </div>
                            <div className="text-stone-800">{item.summary}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </>
        )}

        {tab === "assumptions" && (
          <div className="space-y-3">
            <div className="rounded-lg bg-amber-50/80 border border-amber-200 p-2.5 text-xs text-amber-900 flex gap-2">
              <FlaskConical className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <div>
                <div className="font-semibold">Verified What-If Falsify</div>
                <p className="text-[11px] text-amber-800 mt-0.5">
                  Toggle any assumption below to simulate its nogood cascade using the
                  LemmaScript-verified core directly in your browser.
                </p>
              </div>
            </div>

            {whatIfAssumptionId !== null && whatIfSummary && (
              <div className="rounded-lg bg-red-50 border border-red-200 p-2.5 text-xs text-red-900 space-y-1">
                <div className="font-semibold flex items-center justify-between">
                  <span>Simulating A{whatIfAssumptionId} = falsified</span>
                  <button
                    type="button"
                    onClick={() => onToggleWhatIf(null)}
                    className="underline text-[11px]"
                  >
                    Clear
                  </button>
                </div>
                <div>
                  Newly invalidated options:{" "}
                  <span className="font-mono font-semibold">
                    {whatIfSummary.newlyInvalidatedOptionIds.length === 0
                      ? "none"
                      : whatIfSummary.newlyInvalidatedOptionIds
                          .map(id => `O${id}`)
                          .join(", ")}
                  </span>
                </div>
                {whatIfSummary.breaksActivePath && (
                  <div className="font-semibold text-red-700 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> Breaks active path
                  </div>
                )}
                {whatIfSummary.blockedByPinOptionIds.length > 0 && (
                  <div className="font-semibold text-red-700">
                    Pin conflict on{" "}
                    {whatIfSummary.blockedByPinOptionIds
                      .map(id => `O${id}`)
                      .join(", ")}
                  </div>
                )}
              </div>
            )}

            {displayState.assumptions.length === 0 ? (
              <div className="text-xs text-stone-400 text-center py-6">
                No assumptions recorded yet.
              </div>
            ) : (
              displayState.assumptions.map(a => {
                const meta = snapshot.assumptionsMeta[a.id];
                const isSimulating = whatIfAssumptionId === a.id;
                return (
                  <div
                    key={a.id}
                    className={`p-3 rounded-xl border text-xs space-y-2 ${
                      isSimulating
                        ? "border-red-400 bg-red-50/60"
                        : "border-stone-200 bg-white"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-stone-700">
                        A{a.id}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                          a.status === "falsified"
                            ? "bg-red-100 text-red-700"
                            : a.status === "confirmed"
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-stone-100 text-stone-600"
                        }`}
                      >
                        {a.status}
                      </span>
                    </div>
                    <div className="font-medium text-stone-900">
                      {meta?.title || `Assumption A${a.id}`}
                    </div>
                    {meta?.rationale && (
                      <div className="text-[11px] text-stone-500">
                        {meta.rationale}
                      </div>
                    )}
                    <div className="flex items-center gap-1.5 pt-1">
                      {a.status !== "falsified" && (
                        <button
                          type="button"
                          onClick={() =>
                            onToggleWhatIf(isSimulating ? null : a.id)
                          }
                          className={`px-2 py-1 rounded text-[11px] font-medium border ${
                            isSimulating
                              ? "bg-red-600 text-white border-red-600"
                              : "bg-stone-50 border-stone-300 text-stone-700 hover:bg-stone-100"
                          }`}
                        >
                          {isSimulating ? "Stop What-If" : "What-If Falsify"}
                        </button>
                      )}
                      {canMutate && a.status !== "falsified" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            run({
                              type: "observe",
                              input: {
                                updateAssumptions: [
                                  { assumptionId: a.id, status: "falsified" },
                                ],
                              },
                            })
                          }
                          className="px-2 py-1 rounded text-[11px] font-medium border border-red-200 text-red-700 hover:bg-red-50"
                        >
                          Falsify
                        </button>
                      )}
                      {canMutate && a.status === "falsified" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            run({
                              type: "observe",
                              input: {
                                updateAssumptions: [
                                  { assumptionId: a.id, status: "tentative" },
                                ],
                              },
                            })
                          }
                          className="px-2 py-1 rounded text-[11px] font-medium border border-stone-300 text-stone-700 hover:bg-stone-100"
                        >
                          Restore Tentative
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === "steers" && (
          <div className="space-y-2.5">
            {displayState.steers.length === 0 ? (
              <div className="text-xs text-stone-400 text-center py-6">
                No human steers yet. Select any option or decision to direct the agent.
              </div>
            ) : (
              [...displayState.steers].reverse().map(st => {
                const meta = snapshot.steersMeta[st.id];
                return (
                  <div
                    key={st.id}
                    className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                      st.status === "open"
                        ? "border-indigo-200 bg-indigo-50/40"
                        : "border-stone-200 bg-stone-50/50 opacity-75"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] font-semibold text-indigo-800">
                        S{st.id} · {st.kind} →{" "}
                        {st.kind === "direct" ? `O${st.targetId}` : `D${st.targetId}`}
                      </span>
                      <span className="text-[10px] uppercase font-semibold text-stone-500">
                        {st.status}
                      </span>
                    </div>
                    <div className="text-stone-900">{meta?.title ?? ""}</div>
                    {Boolean(meta?.extra?.resolution) && (
                      <div className="text-[11px] text-emerald-700">
                        Resolution: {String(meta.extra.resolution)}
                      </div>
                    )}
                    {canMutate && st.status === "open" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          run({
                            type: "resolve_steer",
                            steerId: st.id,
                            explanation: "Resolved by human",
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-white border border-stone-300 hover:bg-stone-100"
                      >
                        <Check className="w-3 h-3" /> Mark Resolved
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === "log" && (
          <div className="space-y-1.5">
            {[...snapshot.events].reverse().map(ev => (
              <div
                key={ev.seq}
                className="p-2 rounded-lg border border-stone-200 bg-stone-50/70 text-[11px]"
              >
                <div className="flex items-center justify-between font-mono text-stone-500">
                  <span>
                    rev {ev.rev} · {ev.role}
                  </span>
                  <span className="text-stone-700 font-semibold">{ev.op.tag}</span>
                </div>
                {ev.note && (
                  <div className="text-stone-700 mt-0.5 truncate">{ev.note}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};
