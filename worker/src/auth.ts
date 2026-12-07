/**
 * Split capability token utilities using standard Web Crypto API
 * (works identically in Cloudflare Workers and Node.js 20+).
 *
 * Token format: `<id>.<base64url-256bit-secret>`
 */

export interface SplitToken {
  id: string;
  secret: string;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function randomId(prefix: string, byteLen = 8): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return `${prefix}_${bytesToBase64Url(bytes)}`;
}

export function randomSecret(byteLen = 32): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function formatToken(id: string, secret: string): string {
  return `${id}.${secret}`;
}

export function parseSplitToken(raw: string | null | undefined): SplitToken | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const dot = trimmed.indexOf(".");
  if (dot <= 0 || dot === trimmed.length - 1) return null;
  const id = trimmed.slice(0, dot);
  const secret = trimmed.slice(dot + 1);
  if (id.length < 4 || id.length > 64 || secret.length < 16 || secret.length > 128) {
    return null;
  }
  if (!/^[A-Za-z0-9_-]+$/.test(id) || !/^[A-Za-z0-9_-]+$/.test(secret)) {
    return null;
  }
  return { id, secret };
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifySecretHash(
  secret: string,
  expectedHexHash: string
): Promise<boolean> {
  if (!secret || !expectedHexHash) return false;
  const actual = await sha256Hex(secret);
  return constantTimeEqual(actual, expectedHexHash);
}
