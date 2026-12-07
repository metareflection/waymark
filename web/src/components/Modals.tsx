import React, { useState } from "react";
import { Check, Copy, Download, Link2, Shield, Terminal, X } from "lucide-react";
import type { ShareRedactionMode, WorkspaceSnapshot } from "../api.js";

export const ConnectMcpModal: React.FC<{
  token: string;
  onClose: () => void;
}> = ({ token, onClose }) => {
  const [copied, setCopied] = useState<string | null>(null);
  const mcpUrl = `${window.location.origin}/mcp`;

  const jsonSnippet = JSON.stringify(
    {
      mcpServers: {
        waymark: {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      },
    },
    null,
    2
  );

  const claudeCmd = `claude mcp add --transport http waymark ${mcpUrl} --header "Authorization: Bearer ${token}"`;
  const codexToml = `[mcp_servers.waymark]\nurl = "${mcpUrl}"\nhttp_headers = { Authorization = "Bearer ${token}" }`;
  const codexCmd = `export WAYMARK_TOKEN="${token}" && codex mcp add waymark --url ${mcpUrl} --bearer-token-env-var WAYMARK_TOKEN`;
  const bookmarkUrl = `${window.location.origin}/#ns=${token}`;
  const starterPrompt =
    "Create a Waymark exploration for this task. Frame your first decision with 2-3 options, record key assumptions, choose one to investigate, backtrack explicitly with reasons if an approach fails, and check orient() for any human pins, vetoes, or steers.";

  const copy = async (label: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(label);
    setTimeout(() => setCopied(null), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-stone-900/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl border border-stone-200 max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="w-5 h-5 text-amber-600" />
            <h2 className="text-base font-semibold text-stone-900">
              Connect Your Agent via MCP
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-stone-100 text-stone-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-stone-600 leading-relaxed">
          Configure Waymark once using your private namespace token. Every exploration
          stays isolated in your own private space — no login required.
        </p>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-stone-700">
            <span>Antigravity / Cursor / Windsurf (`mcp_config.json`)</span>
            <button
              type="button"
              onClick={() => copy("json", jsonSnippet)}
              className="inline-flex items-center gap-1 text-amber-700 hover:underline"
            >
              {copied === "json" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied === "json" ? "Copied" : "Copy"}
            </button>
          </div>
          <pre className="p-3 rounded-xl bg-stone-900 text-stone-100 text-[11px] font-mono overflow-x-auto">
            {jsonSnippet}
          </pre>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-stone-700">
            <span>Claude Code CLI</span>
            <button
              type="button"
              onClick={() => copy("claude", claudeCmd)}
              className="inline-flex items-center gap-1 text-amber-700 hover:underline"
            >
              {copied === "claude" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied === "claude" ? "Copied" : "Copy"}
            </button>
          </div>
          <pre className="p-2.5 rounded-xl bg-stone-100 text-stone-800 text-[11px] font-mono overflow-x-auto">
            {claudeCmd}
          </pre>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-stone-700">
            <span>Codex CLI (`~/.codex/config.toml` or `codex mcp add`)</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => copy("codex-toml", codexToml)}
                className="inline-flex items-center gap-1 text-amber-700 hover:underline"
              >
                {copied === "codex-toml" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied === "codex-toml" ? "Copied" : "Copy TOML"}
              </button>
              <button
                type="button"
                onClick={() => copy("codex-cli", codexCmd)}
                className="inline-flex items-center gap-1 text-amber-700 hover:underline"
              >
                {copied === "codex-cli" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied === "codex-cli" ? "Copied" : "Copy CLI"}
              </button>
            </div>
          </div>
          <pre className="p-2.5 rounded-xl bg-stone-100 text-stone-800 text-[11px] font-mono overflow-x-auto">
            {codexToml}
          </pre>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-stone-700">
            <span>Starter Prompt (paste into your agent)</span>
            <button
              type="button"
              onClick={() => copy("prompt", starterPrompt)}
              className="inline-flex items-center gap-1 text-amber-700 hover:underline"
            >
              {copied === "prompt" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied === "prompt" ? "Copied" : "Copy"}
            </button>
          </div>
          <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-200 text-[11px] text-stone-700 leading-relaxed">
            {starterPrompt}
          </div>
        </div>

        <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 space-y-1.5">
          <div className="flex items-center justify-between font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5" /> Private Space Bookmark
            </span>
            <button
              type="button"
              onClick={() => copy("bookmark", bookmarkUrl)}
              className="underline text-[11px]"
            >
              {copied === "bookmark" ? "Copied!" : "Copy Bookmark"}
            </button>
          </div>
          <p className="text-[11px] text-amber-800">
            Save this URL to reopen your private space on another browser. The secret
            stays in the `#ns=` hash fragment and is never sent in server logs.
          </p>
        </div>
      </div>
    </div>
  );
};

export const ShareModal: React.FC<{
  snapshot: WorkspaceSnapshot;
  token: string;
  onUpdateShare: (body: {
    action: "enable" | "revoke";
    mode?: ShareRedactionMode;
  }) => Promise<{ shareUrl?: string; enabled: boolean; mode?: ShareRedactionMode }>;
  onClose: () => void;
}> = ({ snapshot, token, onUpdateShare, onClose }) => {
  const [mode, setMode] = useState<ShareRedactionMode>(snapshot.share.mode);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const shareUrl =
    snapshot.share.enabled
      ? snapshot.share.viewSecret
        ? `${window.location.origin}/v/${snapshot.workspaceId}#k=${snapshot.share.viewSecret}`
        : createdUrl
      : null;

  const handleEnable = async (nextMode: ShareRedactionMode = mode) => {
    setBusy(true);
    try {
      const res = await onUpdateShare({
        action: "enable",
        mode: nextMode,
      });
      setCreatedUrl(res.shareUrl ?? null);
    } finally {
      setBusy(false);
    }
  };

  const handleModeChange = async (nextMode: ShareRedactionMode) => {
    setMode(nextMode);
    if (snapshot.share.enabled && nextMode !== snapshot.share.mode) {
      await handleEnable(nextMode);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    try {
      await onUpdateShare({ action: "revoke" });
      setCreatedUrl(null);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (exportMode: ShareRedactionMode) => {
    const res = await fetch(
      `/api/workspaces/${snapshot.workspaceId}/export?mode=${exportMode}`,
      { headers: { authorization: `Bearer ${token}` } }
    );
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `waymark-${snapshot.workspaceId}-${exportMode}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-stone-900/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl border border-stone-200 max-w-lg w-full p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Link2 className="w-5 h-5 text-amber-600" />
            <h2 className="text-base font-semibold text-stone-900">
              Share & Export Trace
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-stone-100 text-stone-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-stone-700">
            Read-Only Share Redaction Mode
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleModeChange("structural_only")}
              className={`p-3 rounded-xl border text-left text-xs ${
                mode === "structural_only"
                  ? "border-amber-500 bg-amber-50"
                  : "border-stone-200 hover:bg-stone-50"
              }`}
            >
              <div className="font-semibold text-stone-900">Structural Only</div>
              <div className="text-[11px] text-stone-500 mt-0.5">
                Strips `private` observations & raw payloads; safe for grants/papers.
              </div>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleModeChange("full")}
              className={`p-3 rounded-xl border text-left text-xs ${
                mode === "full"
                  ? "border-amber-500 bg-amber-50"
                  : "border-stone-200 hover:bg-stone-50"
              }`}
            >
              <div className="font-semibold text-stone-900">Full Unredacted</div>
              <div className="text-[11px] text-stone-500 mt-0.5">
                Includes all observations and payload spans (read-only).
              </div>
            </button>
          </div>
        </div>

        {!snapshot.share.enabled ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => handleEnable(mode)}
            className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-stone-900 text-white hover:bg-stone-800 disabled:opacity-40"
          >
            Share (Generate Read-Only Link)
          </button>
        ) : (
          <div className="space-y-2.5">
            {shareUrl ? (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs space-y-1.5">
                <div className="flex items-center justify-between font-semibold text-emerald-900">
                  <span>Read-Only Link</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(shareUrl);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1800);
                    }}
                    className="underline"
                  >
                    {copied ? "Copied!" : "Copy URL"}
                  </button>
                </div>
                <div className="font-mono text-[11px] break-all text-emerald-800">
                  {shareUrl}
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                A read-only link is active, but it was created before links were
                saved. Revoke and share again if you need to copy it.
              </div>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={handleRevoke}
              className="w-full px-3 py-2 rounded-xl text-xs font-semibold border border-rose-300 text-rose-700 hover:bg-rose-50 disabled:opacity-40"
            >
              Revoke Share Link
            </button>
          </div>
        )}

        <div className="border-t border-stone-200 pt-3 flex items-center justify-between gap-2">
          <span className="text-xs text-stone-600">Export Decision Landscape JSON</span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => handleExport("structural_only")}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-stone-300 hover:bg-stone-50"
            >
              <Download className="w-3.5 h-3.5" /> Structural
            </button>
            <button
              type="button"
              onClick={() => handleExport("full")}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-stone-300 hover:bg-stone-50"
            >
              <Download className="w-3.5 h-3.5" /> Full
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
