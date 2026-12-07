import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Compass,
  History,
  Link2,
  Plus,
  Radio,
  Shield,
  Terminal,
  Trash2,
} from "lucide-react";
import {
  previewFalsifyAssumption,
  replayEvents,
  summarizeLandscape,
  type EventEnvelope,
} from "../../core/src/ops.js";
import {
  clearOwnerToken,
  createPrivateNamespace,
  createWorkspace,
  deleteWorkspace,
  fetchOwnerSnapshot,
  fetchViewerSnapshot,
  listWorkspaces,
  parseInitialSession,
  saveOwnerToken,
  sendHumanAction,
  subscribeNamespace,
  subscribeWorkspace,
  updateShare,
  type SessionMode,
  type WorkspaceListItem,
  type WorkspaceSnapshot,
} from "./api.js";
import { InspectorPanel } from "./components/InspectorPanel.js";
import { LandscapeGraph, type SelectedNode } from "./components/LandscapeGraph.js";
import { ConnectMcpModal, ShareModal } from "./components/Modals.js";

export function App() {
  const [session, setSession] = useState<SessionMode>(() => parseInitialSession());
  const [workspaces, setWorkspaces] = useState<WorkspaceListItem[]>([]);
  const [activeWsId, setActiveWsId] = useState<string | null>(() =>
    session.kind === "viewer" ? session.workspaceId : null
  );
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [selected, setSelected] = useState<SelectedNode | null>({
    kind: "decision",
    id: 0,
  });
  const [replayRev, setReplayRev] = useState<number | null>(null);
  const [whatIfAssumptionId, setWhatIfAssumptionId] = useState<number | null>(null);
  const [liveStatus, setLiveStatus] = useState<"live" | "polling" | "offline">("offline");
  const [showMcpModal, setShowMcpModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [newQuestion, setNewQuestion] = useState("");
  const [showNewForm, setShowNewForm] = useState(false);
  const [pasteToken, setPasteToken] = useState("");

  const applyWorkspaces = useCallback((list: WorkspaceListItem[]) => {
    setWorkspaces(list);
    setActiveWsId(prev => prev ?? (list.length > 0 ? list[0].workspaceId : null));
  }, []);

  const refreshList = useCallback(async () => {
    if (session.kind !== "owner") return;
    try {
      const res = await listWorkspaces(session.token);
      applyWorkspaces(res.workspaces);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }, [session, applyWorkspaces]);

  const refreshActive = useCallback(async () => {
    if (!activeWsId) {
      setSnapshot(null);
      return;
    }
    try {
      if (session.kind === "owner") {
        const snap = await fetchOwnerSnapshot(session.token, activeWsId);
        setSnapshot(snap);
        setErrorMsg(null);
      } else if (session.kind === "viewer") {
        const snap = await fetchViewerSnapshot(session.workspaceId, session.viewSecret);
        setSnapshot(snap);
        setErrorMsg(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }, [session, activeWsId]);

  useEffect(() => {
    refreshList();
  }, [refreshList]);

  useEffect(() => {
    if (session.kind !== "owner") return;
    return subscribeNamespace(session.token, applyWorkspaces, refreshList);
  }, [session, applyWorkspaces, refreshList]);

  useEffect(() => {
    setReplayRev(null);
    setWhatIfAssumptionId(null);
    setSelected({ kind: "decision", id: 0 });
    refreshActive();
  }, [activeWsId, refreshActive]);

  useEffect(() => {
    if (!activeWsId || session.kind === "empty") return;
    const unsub = subscribeWorkspace(
      activeWsId,
      session.kind === "owner"
        ? { nsToken: session.token }
        : { viewSecret: session.viewSecret },
      snap => {
        setSnapshot(snap);
        refreshList();
      },
      () => {
        refreshActive();
        refreshList();
      },
      setLiveStatus
    );
    return unsub;
  }, [activeWsId, session, refreshActive, refreshList]);

  // Verified client-side time-travel replay using `core/src/ops.ts`
  const displayState = useMemo(() => {
    if (!snapshot) return null;
    if (replayRev === null || replayRev >= snapshot.events.length) {
      return snapshot.state;
    }
    const prefix: EventEnvelope[] = snapshot.events
      .slice(0, replayRev)
      .map(e => ({ role: e.role, expectedRev: e.expectedRev, op: e.op }));
    return replayEvents(prefix);
  }, [snapshot, replayRev]);

  // Verified client-side "What-If Falsify Assumption" preview
  const whatIfPreview = useMemo(() => {
    if (!displayState || whatIfAssumptionId === null) return null;
    if (whatIfAssumptionId >= displayState.assumptions.length) return null;
    return previewFalsifyAssumption(displayState, whatIfAssumptionId);
  }, [displayState, whatIfAssumptionId]);

  const whatIfInvalidatedSet = useMemo(
    () => new Set(whatIfPreview?.newlyInvalidatedOptionIds ?? []),
    [whatIfPreview]
  );

  const whatIfPinConflictSet = useMemo(
    () => new Set(whatIfPreview?.blockedByPinOptionIds ?? []),
    [whatIfPreview]
  );

  const displaySummary = useMemo(
    () => (displayState ? summarizeLandscape(displayState) : null),
    [displayState]
  );

  const handleCreateNamespace = async () => {
    try {
      const created = await createPrivateNamespace();
      saveOwnerToken(created.token);
      setSession({
        kind: "owner",
        token: created.token,
        namespaceId: created.namespaceId,
      });
      setShowMcpModal(true);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (session.kind !== "owner" || !newTitle.trim()) return;
    try {
      const created = await createWorkspace(
        session.token,
        newTitle.trim(),
        newQuestion.trim() || newTitle.trim()
      );
      setNewTitle("");
      setNewQuestion("");
      setShowNewForm(false);
      await refreshList();
      setActiveWsId(created.workspaceId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteWorkspace = async (wsId: string) => {
    if (session.kind !== "owner") return;
    if (!window.confirm("Permanently delete this exploration and its event log?")) return;
    await deleteWorkspace(session.token, wsId);
    if (activeWsId === wsId) {
      setActiveWsId(null);
      setSnapshot(null);
    }
    await refreshList();
  };

  const handleHumanAction = async (action: Record<string, unknown>) => {
    if (session.kind !== "owner" || !activeWsId) return;
    try {
      const res = await sendHumanAction(session.token, activeWsId, action);
      if (res.snapshot) setSnapshot(res.snapshot);
      await refreshList();
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  if (session.kind === "empty") {
    return (
      <div className="min-h-screen topo-bg flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl shadow-lg border border-stone-200 max-w-md w-full p-8 space-y-6">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-sm">
              <Compass className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-stone-900 flex items-baseline gap-1.5">
                <span>Waymark</span>
                <a
                  href="https://github.com/metareflection/waymark"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-normal text-stone-400 hover:text-stone-700 hover:underline"
                >
                  (source)
                </a>
              </h1>
              <p className="text-xs text-stone-500">
                Explicit Decision Landscapes
              </p>
            </div>
          </div>

          <p className="text-sm text-stone-600 leading-relaxed">
            Let your AI agent reflectively map its forks, options, assumptions, and
            backtracks over MCP.
          </p>

          <button
            type="button"
            onClick={handleCreateNamespace}
            className="w-full py-2.5 px-4 rounded-xl bg-stone-900 text-white text-sm font-semibold hover:bg-stone-800 transition-colors flex items-center justify-center gap-2"
          >
            <Shield className="w-4 h-4" /> Create Private Space (Zero Login)
          </button>

          <div className="border-t border-stone-200 pt-4 space-y-2">
            <label className="text-xs font-medium text-stone-500 block">
              Or paste an existing namespace token (`ns_...`)
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                value={pasteToken}
                onChange={e => setPasteToken(e.target.value)}
                placeholder="ns_xxxx.secret..."
                className="flex-1 text-xs px-3 py-2 rounded-lg border border-stone-300 font-mono"
              />
              <button
                type="button"
                disabled={!pasteToken.includes(".")}
                onClick={() => {
                  const trimmed = pasteToken.trim();
                  saveOwnerToken(trimmed);
                  setSession({
                    kind: "owner",
                    token: trimmed,
                    namespaceId: trimmed.split(".")[0],
                  });
                }}
                className="px-3 py-2 rounded-lg text-xs font-semibold border border-stone-300 hover:bg-stone-50 disabled:opacity-40"
              >
                Open
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    );
  }

  const isReplaying =
    snapshot !== null && replayRev !== null && replayRev < snapshot.events.length;

  return (
    <div className="h-screen flex flex-col bg-stone-50 overflow-hidden">
      {/* Header */}
      <header className="h-13 border-b border-stone-200 bg-white px-4 py-2 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-amber-500 text-white flex items-center justify-center">
              <Compass className="w-4 h-4" />
            </div>
            <span className="font-bold text-sm text-stone-900">Waymark</span>
            <a
              href="https://github.com/metareflection/waymark"
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-stone-400 hover:text-stone-700 hover:underline"
            >
              (source)
            </a>
          </div>

          {snapshot && (
            <>
              <span className="text-stone-300">/</span>
              <div className="truncate">
                <span className="text-sm font-semibold text-stone-800">
                  {snapshot.title}
                </span>
                <span className="ml-2 font-mono text-[11px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">
                  rev {displayState?.rev ?? snapshot.state.rev}
                </span>
              </div>
            </>
          )}

          {session.kind === "viewer" && (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-900">
              Read-Only Share ({snapshot?.redaction ?? "structural_only"})
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {displaySummary && (
            <div className="hidden md:flex items-center gap-2 text-[11px] text-stone-600 mr-2">
              <span className="px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-800 font-medium">
                {displaySummary.openFrontierCount} frontier
              </span>
              <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                {displaySummary.prunedCount} pruned
              </span>
              {displaySummary.openBlockingSteers > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 font-medium">
                  {displaySummary.openBlockingSteers} open steer
                </span>
              )}
            </div>
          )}

          <span
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium ${
              liveStatus === "live"
                ? "bg-emerald-50 text-emerald-700"
                : "bg-stone-100 text-stone-500"
            }`}
          >
            <Radio className="w-3 h-3" /> {liveStatus}
          </span>

          {session.kind === "owner" && snapshot && (
            <button
              type="button"
              onClick={() => setShowShareModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-stone-300 hover:bg-stone-50"
            >
              <Link2 className="w-3.5 h-3.5" /> Share / Export
            </button>
          )}

          {session.kind === "owner" && (
            <button
              type="button"
              onClick={() => setShowMcpModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-stone-900 text-white hover:bg-stone-800"
            >
              <Terminal className="w-3.5 h-3.5" /> Connect Agent (MCP)
            </button>
          )}
        </div>
      </header>

      {errorMsg && (
        <div className="bg-red-50 border-b border-red-200 px-4 py-1.5 text-xs text-red-800 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="underline font-medium"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main 3-Pane Body */}
      <div className="flex-1 flex min-h-0">
        {/* Left Workspace Sidebar (Owner Only) */}
        {session.kind === "owner" && (
          <aside className="w-64 border-r border-stone-200 bg-white flex flex-col shrink-0">
            <div className="p-3 border-b border-stone-200 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                Explorations ({workspaces.length})
              </span>
              <button
                type="button"
                onClick={() => setShowNewForm(v => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-stone-100 hover:bg-stone-200 text-stone-800"
              >
                <Plus className="w-3.5 h-3.5" /> New
              </button>
            </div>

            {showNewForm && (
              <form
                onSubmit={handleCreateWorkspace}
                className="p-3 border-b border-stone-200 bg-stone-50 space-y-2"
              >
                <input
                  type="text"
                  value={newTitle}
                  onChange={e => setNewTitle(e.target.value)}
                  placeholder="Exploration title..."
                  className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white"
                  required
                />
                <input
                  type="text"
                  value={newQuestion}
                  onChange={e => setNewQuestion(e.target.value)}
                  placeholder="Root decision question (D0)..."
                  className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white"
                />
                <button
                  type="submit"
                  className="w-full py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700"
                >
                  Create Landscape
                </button>
              </form>
            )}

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {workspaces.length === 0 ? (
                <div className="text-xs text-stone-400 p-4 text-center leading-relaxed">
                  No explorations yet. Create one here or let your connected MCP
                  agent call `create_workspace`.
                </div>
              ) : (
                workspaces.map(w => {
                  const active = w.workspaceId === activeWsId;
                  return (
                    <div
                      key={w.workspaceId}
                      className={`group rounded-xl px-3 py-2.5 cursor-pointer border transition-all ${
                        active
                          ? "bg-amber-50/80 border-amber-300"
                          : "border-transparent hover:bg-stone-50"
                      }`}
                      onClick={() => setActiveWsId(w.workspaceId)}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <div className="text-xs font-semibold text-stone-900 truncate">
                          {w.title}
                        </div>
                        <button
                          type="button"
                          title="Delete workspace"
                          onClick={e => {
                            e.stopPropagation();
                            handleDeleteWorkspace(w.workspaceId);
                          }}
                          className="opacity-0 group-hover:opacity-100 text-stone-400 hover:text-rose-600 p-0.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-stone-500 font-mono">
                        <span>r{w.rev}</span>
                        <span>· {w.openFrontierCount} open</span>
                        {w.concluded && (
                          <span className="inline-flex items-center gap-0.5 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3 h-3" /> done
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-2.5 border-t border-stone-200 flex items-center justify-between text-[10px] text-stone-400">
              <span className="font-mono truncate">{session.namespaceId}</span>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm("Switch away from this private space?")) {
                    clearOwnerToken();
                    setSession({ kind: "empty" });
                    setWorkspaces([]);
                    setSnapshot(null);
                    setActiveWsId(null);
                  }
                }}
                className="hover:text-stone-700 underline"
              >
                Switch
              </button>
            </div>
          </aside>
        )}

        {/* Center Canvas + Time-Travel Bar */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          {snapshot && displayState ? (
            <>
              <div className="flex-1 min-h-0 relative">
                <LandscapeGraph
                  state={displayState}
                  decisionsMeta={snapshot.decisionsMeta}
                  optionsMeta={snapshot.optionsMeta}
                  selected={selected}
                  onSelect={setSelected}
                  whatIfInvalidatedIds={whatIfInvalidatedSet}
                  whatIfPinConflictIds={whatIfPinConflictSet}
                />
              </div>

              {/* Bottom Time-Travel Scrubber */}
              <div className="h-11 border-t border-stone-200 bg-white px-4 flex items-center gap-3 text-xs shrink-0">
                <span className="inline-flex items-center gap-1.5 font-medium text-stone-600 shrink-0">
                  <History className="w-3.5 h-3.5 text-amber-600" />
                  Replay
                </span>
                <input
                  type="range"
                  min={0}
                  max={snapshot.events.length}
                  value={replayRev ?? snapshot.events.length}
                  onChange={e => {
                    const v = Number(e.target.value);
                    setReplayRev(v >= snapshot.events.length ? null : v);
                  }}
                  className="flex-1 accent-amber-600"
                />
                <span className="font-mono text-[11px] text-stone-600 w-24 text-right shrink-0">
                  {replayRev ?? snapshot.events.length} / {snapshot.events.length}
                </span>
                {isReplaying && (
                  <button
                    type="button"
                    onClick={() => setReplayRev(null)}
                    className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold text-[11px]"
                  >
                    Live
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 topo-bg flex flex-col items-center justify-center p-8 text-center">
              <Compass className="w-10 h-10 text-stone-300 mb-3" />
              <h2 className="text-sm font-semibold text-stone-700">
                Select or create an exploration landscape
              </h2>
              <p className="text-xs text-stone-500 mt-1 max-w-sm">
                Once your agent connects via MCP, every fork, option, assumption,
                and backtrack appears here in real time.
              </p>
            </div>
          )}
        </main>

        {/* Right Contextual Inspector */}
        {snapshot && displayState && (
          <InspectorPanel
            snapshot={snapshot}
            displayState={displayState}
            isReplaying={isReplaying}
            isOwner={session.kind === "owner"}
            selected={selected}
            onSelect={setSelected}
            whatIfAssumptionId={whatIfAssumptionId}
            onToggleWhatIf={setWhatIfAssumptionId}
            whatIfSummary={whatIfPreview}
            onHumanAction={handleHumanAction}
          />
        )}
      </div>

      {showMcpModal && session.kind === "owner" && (
        <ConnectMcpModal
          token={session.token}
          onClose={() => setShowMcpModal(false)}
        />
      )}

      {showShareModal && session.kind === "owner" && snapshot && (
        <ShareModal
          snapshot={snapshot}
          token={session.token}
          onUpdateShare={async body => {
            const res = await updateShare(
              session.token,
              snapshot.workspaceId,
              body
            );
            await refreshActive();
            return res;
          }}
          onClose={() => setShowShareModal(false)}
        />
      )}
    </div>
  );
}
