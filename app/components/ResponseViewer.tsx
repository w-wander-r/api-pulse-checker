// ============================================================
// RESPONSE VIEWER - Displays the API response
// ============================================================
// After sending a request, this component shows:
// - Status code
// - Response time
// - Response headers
// - Response cookies (parsed from `Set-Cookie` headers)
// - Response body (formatted JSON when possible)
// ============================================================

"use client";

import { useState, useRef, useEffect } from "react";
import type { ApiResponse } from "../lib/types";

// Define the available response tabs
type ResponseTab = "body" | "headers" | "cookies";

interface ResponseViewerProps {
  response: ApiResponse | null;       // The response data (null if no request sent yet)
  isLoading: boolean;                  // Are we waiting for response?
}

export default function ResponseViewer({ response, isLoading }: ResponseViewerProps) {
  // Track which response tab is active
  const [activeTab, setActiveTab] = useState<ResponseTab>("body");
  // Track copy button state for feedback
  const [copied, setCopied] = useState(false);
  // Word wrap for the body - ON by default so long/minified responses
  // never render as one endless horizontally-scrolling line.
  const [wrap, setWrap] = useState(true);

  // ---- COPY TO CLIPBOARD ----
  const handleCopyResponse = async () => {
    if (!response?.body) return;

    try {
      await navigator.clipboard.writeText(response.body);
      setCopied(true);
      // Reset after 2 seconds
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy:", err);
    }
  };

  // ---- COPY COOKIES TO CLIPBOARD ----
  // Copied as a `Cookie` request-header value (name=value; name2=value2) so
  // it can be pasted straight into another client's Cookie header.
  const handleCopyCookies = async () => {
    if (!response?.cookies?.length) return;

    try {
      const text = response.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
      await navigator.clipboard.writeText(text);
      setCopied(true);
      // Reset after 2 seconds
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy cookies:", err);
    }
  };

  // Small yes/no badge for the Secure / HttpOnly columns.
  const cookieFlag = (on: boolean) => (
    <span className={`px-2 py-0.5 rounded text-xs ${
      on ? "bg-green-900/50 text-green-400" : "bg-slate-800 text-slate-600"
    }`}>
      {on ? "Yes" : "No"}
    </span>
  );

  // ---- COLOR CODING FOR STATUS CODES ----
  const getStatusColor = (status: number): string => {
    if (status >= 200 && status < 300) return "text-green-400";
    if (status >= 300 && status < 400) return "text-yellow-400";
    if (status >= 400 && status < 600) return "text-red-400";
    return "text-slate-300";
  };

  // ---- HTML / XML PRETTY-PRINTER ----
  // Collapses whitespace between tags, then re-indents opening/closing tags.
  // Void elements (br, img, etc.) are not indented.
  const formatHtml = (html: string): string => {
    const voidElements = new Set([
      "area",
      "base",
      "br",
      "col",
      "embed",
      "hr",
      "img",
      "input",
      "link",
      "meta",
      "param",
      "source",
      "track",
      "wbr",
    ]);

    // Normalise whitespace between tags so re-indentation starts clean.
    const formatted = html.replace(/>\s*</g, "><");
    let indent = 0;
    const lines: string[] = [];
    const tokens = formatted.split(/(<[^>]*>)/);

    for (const token of tokens) {
      if (!token) continue;
      if (token.startsWith("</")) {
        indent = Math.max(0, indent - 1);
        lines.push("  ".repeat(indent) + token);
      } else if (
        token.startsWith("<") &&
        !token.endsWith("/>") &&
        !token.startsWith("<?") &&
        !token.startsWith("<!")
      ) {
        const tagName = token.match(/^<(\w+)/)?.[1]?.toLowerCase();
        lines.push("  ".repeat(indent) + token);
        if (tagName && !voidElements.has(tagName)) {
          indent++;
        }
      } else {
        lines.push("  ".repeat(indent) + token);
      }
    }

    return lines.join("\n");
  };

  // ---- FORMAT RESPONSE BODY ----
  // Content-type aware: pretty-prints JSON, HTML, and XML; falls back to
  // raw text for anything else. JSON is attempted first regardless of
  // content-type because some servers omit or mis-set the header.
  const formatBody = (body: string, contentType?: string): string => {
    const cleaned = body.replace(/^\uFEFF/, "").trim();
    if (cleaned === "") return cleaned;

    const ct = (contentType ?? "").toLowerCase();
    const isHtml =
      ct.includes("text/html") || ct.includes("application/xhtml");
    const isXml =
      ct.includes("application/xml") ||
      ct.includes("text/xml") ||
      ct.endsWith("+xml");

    // 1. Try JSON first (works even when content-type is missing/wrong).
    try {
      return JSON.stringify(JSON.parse(cleaned), null, 2);
    } catch {
      // Not valid JSON – continue below.
    }

    // 2. HTML / XML – pretty-print with indentation.
    if (isHtml || isXml) {
      return formatHtml(cleaned);
    }

    // 3. Plain text or unknown – return as-is.
    return cleaned;
  };

  // ---- RENDER STATES ----

  // Loading state - waiting for response
  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        {/* Skeleton status bar */}
        <div className="flex items-center gap-4 pb-3 border-b border-slate-700">
          <div className="h-6 w-32 bg-slate-700 rounded animate-pulse" />
          <div className="h-4 w-20 bg-slate-700 rounded animate-pulse" />
          <div className="h-4 w-24 bg-slate-700 rounded animate-pulse" />
        </div>

        {/* Skeleton tabs */}
        <div className="flex gap-4 border-b border-slate-700">
          <div className="h-6 w-12 bg-slate-700 rounded animate-pulse" />
          <div className="h-6 w-14 bg-slate-700 rounded animate-pulse" />
          <div className="h-6 w-14 bg-slate-700 rounded animate-pulse" />
        </div>

        {/* Skeleton content lines */}
        <div className="bg-slate-900 p-4 rounded-lg space-y-3">
          <div className="h-4 w-full bg-slate-700 rounded animate-pulse" />
          <div className="h-4 w-5/6 bg-slate-700 rounded animate-pulse" />
          <div className="h-4 w-4/6 bg-slate-700 rounded animate-pulse" />
          <div className="h-4 w-full bg-slate-700 rounded animate-pulse" />
          <div className="h-4 w-3/4 bg-slate-700 rounded animate-pulse" />
        </div>

        {/* Loading text */}
        <p className="text-center text-slate-500 text-sm animate-pulse">
          Sending request...
        </p>
      </div>
    );
  }

  // No response yet - initial state
  if (!response) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-slate-500">
        <div className="text-5xl mb-4">{"<>"}</div>
        <p className="text-lg">Enter a URL and click Send</p>
        <p className="text-sm mt-2">The response will appear here</p>
      </div>
    );
  }

  // ---- RESPONSE DISPLAY ----
  return (
    <div className="flex flex-col gap-4">
      {/* Status Bar - shows status code, time, and size */}
      <div className="flex items-center gap-4 pb-3 border-b border-slate-700">
        <span className={`font-bold text-lg ${getStatusColor(response.status)}`}>
          {response.status} {response.statusText}
        </span>
        <span className="text-slate-400 text-sm">
          Time: {response.time}ms
        </span>
        <span className="text-slate-400 text-sm">
          Size: {response.size} bytes
        </span>
      </div>

      {/* Response Tabs */}
      <div className="flex gap-4 border-b border-slate-700">
        {/* Body Tab */}
        <button
          type="button"
          onClick={() => setActiveTab("body")}
          className={`pb-2 px-1 text-sm font-medium transition-colors ${
            activeTab === "body"
              ? "text-blue-400 border-b-2 border-blue-400"
              : "text-slate-400 hover:text-slate-200 border-b-2 border-transparent"
          }`}
        >
          Body
        </button>

        {/* Headers Tab */}
        <button
          type="button"
          onClick={() => setActiveTab("headers")}
          className={`pb-2 px-1 text-sm font-medium transition-colors ${
            activeTab === "headers"
              ? "text-blue-400 border-b-2 border-blue-400"
              : "text-slate-400 hover:text-slate-200 border-b-2 border-transparent"
          }`}
        >
          Headers
        </button>

        {/* Cookies Tab */}
        <button
          type="button"
          onClick={() => setActiveTab("cookies")}
          className={`pb-2 px-1 text-sm font-medium transition-colors ${
            activeTab === "cookies"
              ? "text-blue-400 border-b-2 border-blue-400"
              : "text-slate-400 hover:text-slate-200 border-b-2 border-transparent"
          }`}
        >
          Cookies
          {response.cookies.length > 0 && (
            <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-blue-400 align-middle" />
          )}
        </button>
      </div>

      {/* Tab Content - Only shows the active tab's content */}
      <div className="min-h-[200px]">
        {/* Body Content */}
        {activeTab === "body" && (
          <div className="relative group">
            {/* Word wrap toggle - keeps long/minified responses readable */}
            <button
              onClick={() => setWrap((w) => !w)}
              className="absolute top-2 right-24 px-3 py-1.5 rounded text-xs font-medium bg-slate-700 text-slate-300 hover:bg-slate-600 hover:text-white transition-all"
              title="Toggle word wrap for the response body"
            >
              {wrap ? "Wrap: On" : "Wrap: Off"}
            </button>

            {/* Copy Button */}
            <button
              onClick={handleCopyResponse}
              className={`absolute top-2 right-2 px-3 py-1.5 rounded text-xs font-medium transition-all ${
                copied
                  ? "bg-green-600 text-white"
                  : "bg-slate-700 text-slate-300 hover:bg-slate-600 hover:text-white opacity-0 group-hover:opacity-100"
              }`}
              title="Copy response to clipboard"
            >
              {copied ? "Copied!" : "Copy"}
            </button>

            <pre
              className={`bg-slate-900 p-4 rounded-lg overflow-auto max-h-96 text-sm pr-44 ${
                wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"
              }`}
            >
              <code className="text-slate-200">
                {formatBody(response.body, response.headers["content-type"])}
              </code>
            </pre>
          </div>
        )}

        {/* Headers Content */}
        {activeTab === "headers" && (
          <div className="bg-slate-900 p-4 rounded-lg overflow-auto max-h-96">
            {Object.entries(response.headers).length > 0 ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-slate-400 border-b border-slate-700">
                    <th className="text-left py-2 pr-4">Header</th>
                    <th className="text-left py-2">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(response.headers).map(([key, value]) => (
                    <tr key={key} className="border-b border-slate-800">
                      <td className="py-2 pr-4 text-slate-300 font-mono">{key}</td>
                      <td className="py-2 text-slate-400 font-mono break-all">{value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-slate-500 text-sm">
                No response headers available
              </p>
            )}
          </div>
        )}

        {/* Cookies Content */}
        {activeTab === "cookies" && (
          <div className="bg-slate-900 p-4 rounded-lg overflow-auto max-h-96">
            {response.cookies.length > 0 ? (
              <div className="flex flex-col gap-4">
                <button
                  onClick={handleCopyCookies}
                  className="px-3 py-1.5 rounded text-xs font-medium bg-slate-700 text-slate-300 hover:bg-slate-600 hover:text-white transition-all"
                  title="Copy cookies as a Cookie header value (name=value; ...)"
                >
                  Copy cookies
                </button>

                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-slate-400 border-b border-slate-700">
                      <th className="text-left py-2 pr-4">Name</th>
                      <th className="text-left py-2 pr-4">Value</th>
                      <th className="text-left py-2 pr-4">Domain</th>
                      <th className="text-left py-2 pr-4">Path</th>
                      <th className="text-left py-2 pr-4">Expires</th>
                      <th className="text-left py-2 pr-4">Max-Age</th>
                      <th className="text-left py-2">Secure</th>
                      <th className="text-left py-2">HttpOnly</th>
                      <th className="text-left py-2">SameSite</th>
                    </tr>
                  </thead>
                  <tbody>
                    {response.cookies.map((cookie, index) => (
                      <tr
                        key={`${index}-${cookie.name}`}
                        className="border-b border-slate-800"
                      >
                        <td className="py-2 pr-4 text-slate-300 font-mono">
                          {cookie.name}
                        </td>
                        <td className="py-2 pr-4 text-slate-400 font-mono break-all">
                          {cookie.value}
                        </td>
                        <td className="py-2 pr-4 text-slate-500 font-mono text-xs">
                          {cookie.domain ?? "—"}
                        </td>
                        <td className="py-2 pr-4 text-slate-500 font-mono text-xs">
                          {cookie.path ?? "—"}
                        </td>
                        <td className="py-2 pr-4 text-slate-500 font-mono text-xs">
                          {cookie.expires ?? "—"}
                        </td>
                        <td className="py-2 pr-4 text-slate-500 font-mono text-xs">
                          {cookie.maxAge ?? "—"}
                        </td>
                        <td className="py-2 pr-4">{cookieFlag(cookie.secure)}</td>
                        <td className="py-2 pr-4">{cookieFlag(cookie.httpOnly)}</td>
                        <td className="py-2 text-slate-500 font-mono text-xs">
                          {cookie.sameSite ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-center py-4">
                <p className="text-slate-500 text-sm">
                  No cookies returned by the server
                </p>
                <p className="text-slate-600 text-xs mt-1">
                  Cookies appear here when the response includes `Set-Cookie`{" "}
                  headers.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
