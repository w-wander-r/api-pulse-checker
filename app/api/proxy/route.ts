/**
 * @swagger
 * /api/proxy:
 *   post:
 *     tags: [Proxy]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [url]
 *             properties:
 *               method: { type: string }
 *               url: { type: string }
 *               headers: { type: object }
 *               body: { type: string }
 *               bodyBase64: { type: string }
 *               isBase64: { type: boolean }
 *     responses:
 *       200: { description: Proxy response }
 *       403: { description: SSRF blocked }
 */

// ============================================================
// API ROUTE - POST /api/proxy
// ============================================================

import { NextResponse, type NextRequest } from "next/server";
import { lookup as dnsLookupRaw } from "node:dns";
import { promisify } from "node:util";
import type { ProxyRequest, ProxyResponse } from "../../lib/types";
import { parseSetCookies } from "../../lib/cookies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dnsLookup = promisify(dnsLookupRaw);

// Only http(s) targets are allowed (blocks file:, ftp:, javascript:, data:, ws:, etc.).
const ALLOWED_PROTOCOLS = ["http:", "https:"];

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);

const MAX_REDIRECTS = 10;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BODY_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_URL_LENGTH = 2048;

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

// Hop-by-hop and connection-specific headers that must never be forwarded.
const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
  "content-transfer-encoding",
]);

// Sensitive client credentials: stripped only when a redirect changes origin.
const SENSITIVE_HEADERS = new Set([
  "authorization",
  "cookie",
  "proxy-authorization",
  "x-api-key",
]);

function sanitizeHeaders(
  headers: Record<string, string> | undefined
): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
    safe[key] = value;
  }
  return safe;
}

function stripSensitiveHeaders(headers: Record<string, string>): void {
  for (const name of SENSITIVE_HEADERS) {
    delete headers[name];
  }
}

/** True when an IPv4 address is private/loopback/link-local/reserved. */
function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10));
  if (
    parts.length !== 4 ||
    parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)
  ) {
    return false;
  }
  const [a, b] = parts as [number, number];
  return (
    a === 0 || // "this network"
    a === 10 || // RFC 1918
    a === 127 || // loopback
    (a === 169 && b === 254) || // link-local (RFC 3927)
    (a === 172 && b >= 16 && b <= 31) || // RFC 1918
    (a === 192 && b === 168) || // RFC 1918
    (a === 100 && b >= 64 && b <= 127) || // RFC 6598 carrier-grade NAT
    (a >= 224 && a <= 239) || // multicast
    a >= 240 // reserved
  );
}

/** True when an IPv6 address is loopback/link-local/unique-local/etc. */
function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();

  // IPv4-mapped IPv6 (::ffff:w.x.y.z) - check the embedded IPv4.
  const mapped = lower.match(/^::ffff:([0-9a-fA-F.:]+)$/);
  if (mapped) {
    return isPrivateIpv4(mapped[1]);
  }

  return (
    lower === "::1" || // loopback
    lower.startsWith("fe80:") || // link-local
    lower.startsWith("fec0:") || // site-local (deprecated)
    lower.startsWith("fc") || // unique-local fc00::/7 (fc00::–fdff:)
    lower.startsWith("fd") || // unique-local fc00::/7
    lower.startsWith("ff") // multicast
  );
}

function isPrivateIp(ip: string): boolean {
  if (ip.startsWith("[") && ip.endsWith("]")) {
    return isPrivateIpv6(ip.slice(1, -1));
  }
  return isPrivateIpv4(ip) || isPrivateIpv6(ip);
}

/**
 * SSRF guard: reject targets that point at private/loopback/link-local
 * addresses. Resolves the hostname and checks every returned address.
 */
async function isUrlAllowed(urlString: string): Promise<{
  allowed: boolean;
  reason?: string;
}> {
  if (urlString.length > MAX_URL_LENGTH) {
    return { allowed: false, reason: "URL too long" };
  }

  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return { allowed: false, reason: "Invalid URL" };
  }

  if (!ALLOWED_PROTOCOLS.includes(url.protocol)) {
    return {
      allowed: false,
      reason: `Protocol "${url.protocol}" is not allowed`,
    };
  }

  // IP literals skip DNS; validate them directly.
  if (isPrivateIp(url.hostname)) {
    return {
      allowed: false,
      reason: "Private or local addresses are not allowed",
    };
  }

  try {
    const resolved = await dnsLookup(url.hostname, { all: true });
    const addresses = Array.isArray(resolved) ? resolved : [resolved];
    for (const { address } of addresses) {
      if (isPrivateIp(address)) {
        return {
          allowed: false,
          reason: "Hostname resolves to a private or local address",
        };
      }
    }
  } catch {
    // DNS resolution failure - let the upstream fetch surface its own error.
  }

  return { allowed: true };
}

/** Read the response body as text with a size cap to prevent memory exhaustion. */
async function limitedText(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_RESPONSE_BODY_BYTES) {
          throw new Error("Response body too large");
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks).toString("utf-8");
}

// ---- POST: forward the request to the target URL server-side ----
export async function POST(request: NextRequest) {
  let payload: ProxyRequest;
  try {
    payload = (await request.json()) as ProxyRequest;
  } catch {
    return errorResponse("Request body must be valid JSON", 400);
  }

  const { method, url, headers, body, bodyBase64, isBase64 } = payload;

  if (!url || typeof url !== "string" || url.trim() === "") {
    return errorResponse('"url" is required', 400);
  }

  const normalizedMethod = (method ?? "GET").toUpperCase();
  if (!ALLOWED_METHODS.has(normalizedMethod)) {
    return errorResponse(`Method "${method}" is not allowed`, 400);
  }

  // SSRF guard on the original target URL.
  const allowed = await isUrlAllowed(url);
  if (!allowed.allowed) {
    return errorResponse(allowed.reason ?? "URL not allowed", 403);
  }

  // Reconstruct the body. Binary File/Blob bodies arrive base64-encoded.
  let outgoingBody: BodyInit | undefined;
  if (isBase64 && typeof bodyBase64 === "string") {
    outgoingBody = Buffer.from(bodyBase64, "base64");
  } else if (typeof body === "string") {
    outgoingBody = body;
  }

  // GET and HEAD must not carry a body.
  if (normalizedMethod === "GET" || normalizedMethod === "HEAD") {
    outgoingBody = undefined;
  }

  // Strip hop-by-hop headers only. Keep Authorization/Cookie/etc. for the
  // first request; they are dropped later only if a redirect changes origin.
  const safeHeaders = sanitizeHeaders(headers);

  try {
    let currentUrl = url;
    let currentMethod = normalizedMethod;
    let currentBody = outgoingBody;

    for (let redirectCount = 0; ; redirectCount += 1) {
      // SSRF guard applies to every hop, not just the original URL.
      const hopAllowed = await isUrlAllowed(currentUrl);
      if (!hopAllowed.allowed) {
        return errorResponse(hopAllowed.reason ?? "URL not allowed", 403);
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

      const res = await fetch(currentUrl, {
        method: currentMethod,
        headers: safeHeaders,
        body: currentBody,
        redirect: "manual",
        signal: controller.signal,
      });
      clearTimeout(timeout);

      const location = res.headers.get("location");

      if (location && res.status >= 300 && res.status < 400) {
        // Drain the response body so the underlying connection is released.
        await res.text();

        if (redirectCount >= MAX_REDIRECTS) {
          return errorResponse("Too many redirects", 502);
        }

        let redirectUrl: string;
        try {
          redirectUrl = new URL(location, currentUrl).toString();
        } catch {
          return errorResponse("Invalid redirect location", 502);
        }

        const redirectProtocol = new URL(redirectUrl).protocol;
        if (!ALLOWED_PROTOCOLS.includes(redirectProtocol)) {
          return errorResponse(
            `Redirect protocol "${redirectProtocol}" is not allowed`,
            403
          );
        }

        // If the redirect crosses origins, do not leak credentials.
        if (
          new URL(redirectUrl).origin !== new URL(currentUrl).origin
        ) {
          stripSensitiveHeaders(safeHeaders);
        }

        // Browser-like behaviour: POST that gets 301/302/303 is retried as GET.
        if (
          (res.status === 301 || res.status === 302 || res.status === 303) &&
          currentMethod === "POST"
        ) {
          currentMethod = "GET";
          currentBody = undefined;
          delete safeHeaders["content-type"];
          delete safeHeaders["content-length"];
        }

        currentUrl = redirectUrl;
        continue;
      }

      const headersLike = res.headers as {
        getSetCookie?: () => string[];
      };
      let rawCookies: string[] = [];
      if (typeof headersLike.getSetCookie === "function") {
        rawCookies = headersLike.getSetCookie();
      } else {
        // Fallback for fetch implementations without getSetCookie():
        // iteration yields each Set-Cookie entry individually.
        for (const [key, value] of res.headers) {
          if (key.toLowerCase() === "set-cookie") rawCookies.push(value);
        }
      }

      const responseBody = await limitedText(res);
      const responseHeaders: Record<string, string> = {};
      for (const [key, value] of res.headers) {
        const lowerKey = key.toLowerCase();
        if (HOP_BY_HOP_HEADERS.has(lowerKey)) continue;
        if (lowerKey === "set-cookie") continue;
        responseHeaders[key] = value;
      }

      const proxyResponse: ProxyResponse = {
        status: res.status,
        statusText: res.statusText,
        headers: responseHeaders,
        cookies: parseSetCookies(rawCookies),
        body: responseBody,
      };

      return NextResponse.json(proxyResponse);
    }
  } catch (error) {
    console.error("[api/proxy] fetch failed:", error);
    if (error instanceof Error && error.name === "AbortError") {
      return errorResponse("Request timed out", 504);
    }
    return errorResponse(
      error instanceof Error ? error.message : "Failed to fetch URL",
      502
    );
  }
}