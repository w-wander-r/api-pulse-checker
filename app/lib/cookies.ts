// ============================================================
// COOKIE HELPERS - parse `Set-Cookie` response headers
// ============================================================
// HTTP servers may send several `Set-Cookie` headers (one per cookie).
// This module parses each raw value into a structured `Cookie` so the
// ResponseViewer Cookies tab can display name, value, and attributes.
// ============================================================

import type { Cookie } from "./types";

/** SameSite attribute values we display in the Cookies tab. */
export type SameSite = "lax" | "strict" | "none";

/**
 * Parse a single `Set-Cookie` header value into a `Cookie`.
 *
 * Simplified RFC 6265 shape:
 *   Set-Cookie: name=value; Domain=example.com; Path=/; Expires=Wed, ...;
 *               Max-Age=3600; Secure; HttpOnly; SameSite=Lax
 *
 * `name=value` is always the first segment; everything after the first `;`
 * is an attribute. Boolean attributes (Secure, HttpOnly) carry no value.
 *
 * Best-effort: malformed segments are skipped, this never throws.
 */
export function parseSetCookie(raw: string): Cookie {
  const segments = raw.split(";");
  const nameValue = segments[0] ?? "";
  const eqIndex = nameValue.indexOf("=");

  const name = eqIndex === -1 ? nameValue.trim() : nameValue.slice(0, eqIndex).trim();
  const value = eqIndex === -1 ? "" : nameValue.slice(eqIndex + 1).trim();

  const cookie: Cookie = {
    name,
    value,
    secure: false,
    httpOnly: false,
    raw,
  };

  for (let i = 1; i < segments.length; i++) {
    const segment = segments[i].trim();
    if (segment === "") continue;

    const sepIndex = segment.indexOf("=");
    const key = sepIndex === -1 ? segment : segment.slice(0, sepIndex);
    const rawValue = sepIndex === -1 ? "" : segment.slice(sepIndex + 1);
    const lowerKey = key.toLowerCase();

    switch (lowerKey) {
      case "domain":
        cookie.domain = rawValue.trim() || undefined;
        break;
      case "path":
        cookie.path = rawValue.trim() || undefined;
        break;
      case "expires":
        cookie.expires = rawValue.trim() || undefined;
        break;
      case "max-age": {
        const parsed = Number.parseInt(rawValue.trim(), 10);
        if (!Number.isNaN(parsed)) cookie.maxAge = parsed;
        break;
      }
      case "secure":
        cookie.secure = true;
        break;
      case "httponly":
        cookie.httpOnly = true;
        break;
      case "samesite": {
        const sameSite = rawValue.trim().toLowerCase() as SameSite;
        if (sameSite === "lax" || sameSite === "strict" || sameSite === "none") {
          cookie.sameSite = sameSite;
        }
        break;
      }
      // Unknown attributes are ignored.
    }
  }

  return cookie;
}

/** Parse every `Set-Cookie` value into `Cookie[]`. */
export function parseSetCookies(rawCookies: string[]): Cookie[] {
  return rawCookies.map(parseSetCookie);
}
