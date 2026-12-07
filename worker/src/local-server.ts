import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NodeSqliteBackend } from "./node-backend.js";
import { handleApiRequest } from "./router.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3004);
const HOST = process.env.HOST ?? "127.0.0.1";
const DATA_DIR =
  process.env.WAYMARK_DATA_DIR ?? path.resolve(__dirname, "../../data");
const WEB_DIST = path.resolve(__dirname, "../../web/dist");

const backend = new NodeSqliteBackend(DATA_DIR);

const sseClients = new Map<string, Set<http.ServerResponse>>();

backend.onWorkspaceChange(wsId => {
  const clients = sseClients.get(wsId);
  if (!clients) return;
  for (const res of clients) {
    try {
      res.write(`event: update\ndata: ${JSON.stringify({ workspaceId: wsId })}\n\n`);
    } catch {
      clients.delete(res);
    }
  }
});

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`);

  // Local SSE stream fallback for `dev:local` (Cloudflare uses Hibernatable WebSockets)
  const sseMatch = url.pathname.match(/^\/api\/events\/([A-Za-z0-9_-]+)$/);
  if (sseMatch && req.method === "GET") {
    const wsId = sseMatch[1];
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "access-control-allow-origin": req.headers.origin ?? "*",
    });
    res.write(": connected\n\n");
    if (!sseClients.has(wsId)) sseClients.set(wsId, new Set());
    sseClients.get(wsId)!.add(res);
    req.on("close", () => sseClients.get(wsId)?.delete(res));
    return;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === "string") headers.set(k, v);
    else if (Array.isArray(v)) headers.set(k, v.join(", "));
  }
  const webReq = new Request(url.toString(), {
    method: req.method ?? "GET",
    headers,
    body:
      req.method === "GET" || req.method === "HEAD" ? undefined : body,
  });

  const apiRes = await handleApiRequest(webReq, backend);
  if (apiRes) {
    const outHeaders: Record<string, string> = {};
    apiRes.headers.forEach((v, k) => {
      outHeaders[k] = v;
    });
    res.writeHead(apiRes.status, outHeaders);
    const buf = Buffer.from(await apiRes.arrayBuffer());
    res.end(buf);
    return;
  }

  // Static web/dist fallback
  if (existsSync(WEB_DIST)) {
    const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
    const candidate = path.resolve(WEB_DIST, rel);
    const filePath =
      candidate.startsWith(WEB_DIST) && existsSync(candidate)
        ? candidate
        : path.join(WEB_DIST, "index.html");
    if (existsSync(filePath)) {
      const ext = path.extname(filePath);
      res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream" });
      res.end(readFileSync(filePath));
      return;
    }
  }

  res.writeHead(404, { "content-type": "text/plain" });
  res.end("Not Found");
});

server.listen(PORT, HOST, () => {
  console.log(`Waymark local server running on http://${HOST}:${PORT}`);
  console.log(`  MCP endpoint: http://${HOST}:${PORT}/mcp`);
  console.log(`  Data dir:     ${DATA_DIR}`);
});
