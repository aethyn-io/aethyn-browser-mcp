// Proxy username templating + resolution. Works for Aethyn's grammar and any
// bring-your-own provider format expressed as a template.

import type { Provider, Tier } from "./config.js";

export interface ProxyTarget {
  tier: Tier;
  country?: string;
  city?: string;
  state?: string;
  session: string;
  lifetime: number;
}

export interface ResolvedProxy {
  server: string; // http://host:port  (HTTP only — Chromium can't auth SOCKS5)
  username: string;
  password: string;
}

/**
 * Render a proxy username from a template. Optional `[ ... ]` segments are kept
 * only when every `{placeholder}` inside them has a value; otherwise the whole
 * segment is dropped. Throws, naming any required (non-bracketed) placeholder
 * that has no value.
 */
export function renderUsername(
  template: string,
  values: Record<string, string | undefined>,
): string {
  // 1) Resolve optional [ ... ] segments.
  let out = template.replace(/\[([^[\]]*)\]/g, (_m, seg: string) => {
    const keys = [...seg.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    const filled = keys.every((k) => values[k] != null && values[k] !== "");
    return filled ? seg.replace(/\{(\w+)\}/g, (_x, k: string) => values[k] as string) : "";
  });

  // 2) Substitute remaining required placeholders.
  const missing: string[] = [];
  out = out.replace(/\{(\w+)\}/g, (_m, k: string) => {
    const v = values[k];
    if (v == null || v === "") {
      missing.push(k);
      return "";
    }
    return v;
  });

  if (missing.length) {
    throw new Error(
      `proxy username template is missing values for: ${[...new Set(missing)].join(", ")}`,
    );
  }
  return out;
}

export function resolveProxy(provider: Provider, t: ProxyTarget): ResolvedProxy {
  const port = provider.ports[t.tier];
  if (!port || Number.isNaN(port)) {
    throw new Error(`no HTTP proxy port configured for tier '${t.tier}'`);
  }
  const username = renderUsername(provider.usernameTemplate, {
    username: provider.username,
    country: t.country,
    city: t.city,
    state: t.state,
    session: t.session,
    lifetime: String(t.lifetime),
  });
  return {
    server: `http://${provider.host}:${port}`,
    username,
    password: provider.password,
  };
}

const SESSION_RE = /^[A-Za-z0-9_]+$/;

/** Sticky-session ids must be a single token (no dashes) so they don't corrupt the username. */
export function validSession(s: string): boolean {
  return SESSION_RE.test(s);
}

export function randomSession(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 12; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
}
