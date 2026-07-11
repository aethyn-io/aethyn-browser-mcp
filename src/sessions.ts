// Session registry: one browser context per session_id, each with its own
// pinned residential exit IP. A single shared Chromium per headless mode keeps
// memory low (Playwright's "per-context" launch proxy lets each context carry
// its own proxy). Idle sessions are garbage-collected; a cap bounds memory.

import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import type { Settings, Tier } from "./config.js";
import { resolveProxy } from "./proxy.js";

export interface SessionMeta {
  country?: string;
  city?: string;
  state?: string;
  tier: Tier;
  headless: boolean;
  stickyToken: string; // the proxy -session- value; changes on rotate
  lifetime: number;
  createdAt: number;
  lastUsed: number;
}

export interface Session {
  id: string;
  context: BrowserContext;
  page: Page;
  meta: SessionMeta;
}

export class SessionManager {
  private sessions = new Map<string, Session>();
  private browsers = new Map<boolean, Browser>(); // headless -> shared browser
  private gcTimer?: ReturnType<typeof setInterval>;

  constructor(private settings: Settings) {
    this.gcTimer = setInterval(() => this.gcIdle(), 60_000);
    this.gcTimer.unref?.();
  }

  private async browserFor(headless: boolean): Promise<Browser> {
    const existing = this.browsers.get(headless);
    if (existing && existing.isConnected()) return existing;
    // "per-context" enables per-context proxies for Chromium; the real proxy is
    // set on each newContext() below.
    const browser = await chromium.launch({ headless, proxy: { server: "per-context" } });
    this.browsers.set(headless, browser);
    return browser;
  }

  private async newContextFor(meta: SessionMeta, stickyToken: string): Promise<{ context: BrowserContext; page: Page }> {
    const browser = await this.browserFor(meta.headless);
    const proxy = resolveProxy(this.settings.provider, {
      tier: meta.tier,
      country: meta.country,
      city: meta.city,
      state: meta.state,
      session: stickyToken,
      lifetime: meta.lifetime,
    });
    const context = await browser.newContext({
      proxy: { server: proxy.server, username: proxy.username, password: proxy.password },
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    return { context, page };
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }

  get(id: string): Session {
    const s = this.sessions.get(id);
    if (!s) {
      throw new Error(`no active session '${id}' — launch one with aethyn_launch_browser (it may have been closed or expired)`);
    }
    s.meta.lastUsed = Date.now();
    return s;
  }

  async launch(id: string, meta: SessionMeta): Promise<Session> {
    if (this.sessions.has(id)) {
      throw new Error(`session '${id}' is already active — close it first or use a different session id`);
    }
    while (this.sessions.size >= this.settings.maxSessions) {
      await this.evictOldest();
    }
    const { context, page } = await this.newContextFor(meta, meta.stickyToken);
    const session: Session = { id, context, page, meta };
    this.sessions.set(id, session);
    return session;
  }

  /** Rotate to a fresh sticky exit (new IP, same geo) and clear cookies (new context). */
  async rotate(id: string, newToken: string): Promise<void> {
    const s = this.get(id);
    const { context, page } = await this.newContextFor(s.meta, newToken);
    await s.context.close().catch(() => {});
    s.context = context;
    s.page = page;
    s.meta.stickyToken = newToken;
    s.meta.lastUsed = Date.now();
  }

  async close(id: string): Promise<void> {
    const s = this.sessions.get(id);
    if (!s) return;
    this.sessions.delete(id);
    await s.context.close().catch(() => {});
  }

  private async evictOldest(): Promise<void> {
    let oldest: Session | undefined;
    for (const s of this.sessions.values()) {
      if (!oldest || s.meta.lastUsed < oldest.meta.lastUsed) oldest = s;
    }
    if (oldest) await this.close(oldest.id);
  }

  private gcIdle(): void {
    const now = Date.now();
    for (const s of [...this.sessions.values()]) {
      if (now - s.meta.lastUsed > this.settings.idleTimeoutMs) void this.close(s.id);
    }
  }

  async shutdown(): Promise<void> {
    if (this.gcTimer) clearInterval(this.gcTimer);
    for (const s of this.sessions.values()) await s.context.close().catch(() => {});
    for (const b of this.browsers.values()) await b.close().catch(() => {});
    this.sessions.clear();
    this.browsers.clear();
  }
}
