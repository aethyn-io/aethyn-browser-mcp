// Registers the aethyn_* MCP tools. Every handler returns a JSON text block;
// errors are returned as isError results with the proxy password redacted.

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SessionManager } from "./sessions.js";
import { type Settings, redactor } from "./config.js";
import { getContent, snapshot as ariaSnap } from "./content.js";
import { validSession, randomSession } from "./proxy.js";
import { getCountry, loadCountries, tokenize } from "./locations.js";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

function assertHttpUrl(u: string): string | null {
  try {
    const protocol = new URL(u).protocol;
    if (protocol !== 'http:' && protocol !== 'https:') {
      return `only http(s) URLs are allowed (got '${protocol}')`;
    }
    return null;
  } catch {
    return `Invalid URL`;
  }
}

const REF_RE = /^(f\d+)?e\d+$/;

export function registerTools(server: McpServer, mgr: SessionManager, settings: Settings): void {
  const redact = redactor([settings.provider.password, settings.provider.username]);
  const ok = (obj: unknown): ToolResult => ({
    content: [{ type: "text", text: JSON.stringify(obj, null, 2) }],
  });
  const fail = (msg: string): ToolResult => ({
    content: [{ type: "text", text: redact(msg) }],
    isError: true,
  });

  server.registerTool(
    "aethyn_launch_browser",
    {
      title: "Launch proxied browser",
      description:
        "Launch a local Chromium routed through a residential proxy exit in a chosen country (and city/state on the Elite tier). Returns a session_id the other aethyn_* tools use. Each session is one sticky identity — a pinned exit IP for the whole task.",
      inputSchema: {
        country: z.string().min(2).max(2).describe("ISO-3166-1 alpha-2 country code, e.g. 'jp', 'de', 'us'."),
        city: z.string().optional().describe("City for Elite-tier targeting, e.g. 'tokyo'. Requires tier:'elite'."),
        state: z.string().optional().describe("State/region for Elite-tier targeting. Requires tier:'elite'."),
        tier: z.enum(["premium", "elite"]).optional().describe("Proxy tier. Elite unlocks city/state targeting. Default 'premium'."),
        session: z
          .string()
          .optional()
          .describe("Your task id. Reuse the same value to pin the same exit IP. Letters/digits/underscore only. Omit to auto-generate."),
        lifetime_min: z.number().int().optional().describe("Sticky lifetime in minutes (1–1440, default 10)."),
        headless: z.boolean().optional().describe("Run headless. Default true."),
      },
    },
    async (args): Promise<ToolResult> => {
      const provider = settings.provider;
      try {
        if (!provider.username || !provider.password) {
          const vars = provider.name === "aethyn" ? "AETHYN_USERNAME + AETHYN_PASSWORD" : "PROXY_USERNAME + PROXY_PASSWORD";
          return fail(`proxy credentials not configured — set ${vars} in your MCP config.`);
        }
        const country = args.country ? args.country.toLowerCase() : undefined;
        if (provider.gateGeoToElite) {
          if (!country || !getCountry(country)) {
            return fail(`unknown country '${args.country}'. Call aethyn_list_countries to see options.`);
          }
        }
        const tier = args.tier ?? settings.defaultTier;
        const city = args.city ? tokenize(args.city) : undefined;
        const state = args.state ? tokenize(args.state) : undefined;
        if ((city || state) && provider.gateGeoToElite && tier !== "elite") {
          return fail("city/state targeting is Elite-tier — pass tier:'elite'.");
        }
        let session = args.session;
        if (session != null && !validSession(session)) {
          return fail("session must contain only letters, digits, or underscores (no dashes or spaces).");
        }
        if (!session) session = randomSession();
        if (mgr.has(session)) {
          return fail(`session '${session}' is already active — use it, aethyn_close it, or pick another id.`);
        }
        const lifetime = Math.min(1440, Math.max(1, Math.round(args.lifetime_min ?? 10)));
        const headless = args.headless ?? settings.headlessDefault;

        await mgr.launch(session, {
          country,
          city,
          state,
          tier,
          headless,
          stickyToken: session,
          lifetime,
          createdAt: Date.now(),
          lastUsed: Date.now(),
        });
        return ok({
          session_id: session,
          country,
          ...(city ? { city } : {}),
          ...(state ? { state } : {}),
          tier,
          sticky: true,
          lifetime_min: lifetime,
          hint: "Verify the exit with aethyn_check_exit_ip before trusting page geo.",
        });
      } catch (e) {
        const msg = (e as Error).message;
        if (/Executable doesn't exist|playwright install|browserType.launch/i.test(msg)) {
          return fail("Chromium isn't installed. Run once: npx playwright install chromium");
        }
        return fail(`launch failed: ${msg}`);
      }
    },
  );

  server.registerTool(
    "aethyn_navigate",
    {
      title: "Navigate",
      description:
        "Navigate the session's browser to a URL and wait for load. Returns the HTTP status, final URL, and page title — read the page with aethyn_get_content to judge the response yourself. Public data only — respect robots.txt, rate limits, and each site's terms.",
      inputSchema: { session_id: z.string(), url: z.string().url() },
    },
    async (args): Promise<ToolResult> => {
      try {
        const protocolError = assertHttpUrl(args.url);
        if (protocolError) return fail(protocolError);
        
        const s = mgr.get(args.session_id);
        const resp = await s.page.goto(args.url, { waitUntil: "domcontentloaded", timeout: 45_000 });
        
        const finalUrl = s.page.url();
        const finalProtocol = assertHttpUrl(finalUrl);
        if (finalProtocol) {
          await s.page.goto('about:blank', { timeout: 5_000 });
          return fail(finalProtocol);
        }
        
        return ok({
          status: resp?.status() ?? 0,
          final_url: finalUrl,
          title: await s.page.title().catch(() => ""),
        });
      } catch (e) {
        return fail(`navigate failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "aethyn_get_content",
    {
      title: "Get page content",
      description: "Return the current page's content cleaned for reading (markdown by default). Use after navigating to extract data.",
      inputSchema: {
        session_id: z.string(),
        format: z.enum(["text", "html", "markdown"]).optional(),
      },
    },
    async (args): Promise<ToolResult> => {
      try {
        const s = mgr.get(args.session_id);
        const currentUrl = s.page.url();
        const urlError = assertHttpUrl(currentUrl);
        if (urlError && currentUrl !== 'about:blank') {
          return fail(`current page is not an http(s) URL: ${currentUrl}`);
        }
        
        const format = args.format ?? "markdown";
        return ok({ url: currentUrl, format, content: await getContent(s.page, format) });
      } catch (e) {
        return fail(`get_content failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "aethyn_snapshot",
    {
      title: "Accessibility snapshot",
      description:
        "Return a structured accessibility snapshot (roles, names, and [ref=..] handles) of the page. Pass those refs to aethyn_click / aethyn_type. No screenshots needed.",
      inputSchema: { session_id: z.string() },
    },
    async (args): Promise<ToolResult> => {
      try {
        const s = mgr.get(args.session_id);
        const currentUrl = s.page.url();
        const urlError = assertHttpUrl(currentUrl);
        if (urlError && currentUrl !== 'about:blank') {
          return fail(`current page is not an http(s) URL: ${currentUrl}`);
        }
        
        return ok({ url: currentUrl, snapshot: await ariaSnap(s.page) });
      } catch (e) {
        return fail(`snapshot failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "aethyn_click",
    {
      title: "Click",
      description: "Click an element. Prefer a 'ref' from aethyn_snapshot (e.g. 'e12'); or pass a 'selector' (CSS, or Playwright role=/text= engine).",
      inputSchema: {
        session_id: z.string(),
        ref: z.string().regex(REF_RE, 'ref must be a snapshot ref like e12 (or f1e3 inside frames)').optional().describe("Element ref from aethyn_snapshot, e.g. 'e12'."),
        selector: z.string().max(1000).optional().describe("Fallback selector (CSS, role=..., or text=...)."),
      },
    },
    async (args): Promise<ToolResult> => {
      try {
        if (!args.ref && !args.selector) return fail("provide a 'ref' (from aethyn_snapshot) or a 'selector'.");
        const s = mgr.get(args.session_id);
        const locator = args.ref ? s.page.locator(`aria-ref=${args.ref}`) : s.page.locator(args.selector!);
        await locator.click({ timeout: 15_000 });
        return ok({ ok: true, url: s.page.url() });
      } catch (e) {
        return fail(`click failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "aethyn_type",
    {
      title: "Type text",
      description: "Type text into an input. Prefer a 'ref' from aethyn_snapshot; or a 'selector'. Set submit:true to press Enter after.",
      inputSchema: {
        session_id: z.string(),
        text: z.string(),
        ref: z.string().regex(REF_RE, 'ref must be a snapshot ref like e12 (or f1e3 inside frames)').optional(),
        selector: z.string().max(1000).optional(),
        submit: z.boolean().optional().describe("Press Enter after typing."),
      },
    },
    async (args): Promise<ToolResult> => {
      try {
        if (!args.ref && !args.selector) return fail("provide a 'ref' (from aethyn_snapshot) or a 'selector'.");
        const s = mgr.get(args.session_id);
        const locator = args.ref ? s.page.locator(`aria-ref=${args.ref}`) : s.page.locator(args.selector!);
        await locator.fill(args.text, { timeout: 15_000 });
        if (args.submit) await locator.press("Enter");
        return ok({ ok: true, url: s.page.url() });
      } catch (e) {
        return fail(`type failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "aethyn_check_exit_ip",
    {
      title: "Verify exit IP / geo",
      description:
        "Fetch IP info THROUGH the session's proxy so you can verify the exit country/city actually landed before trusting the page. Returns ip, country, city, org/ASN, and a best-effort is_residential flag.",
      inputSchema: { session_id: z.string() },
    },
    async (args): Promise<ToolResult> => {
      try {
        const s = mgr.get(args.session_id);
        const res = await s.context.request.get(settings.ipinfoUrl, { timeout: 20_000 });
        if (!res.ok()) return fail(`ip-info request failed: HTTP ${res.status()}`);
        const j = (await res.json()) as Record<string, unknown>;
        const org = String(j.org ?? j.asn ?? j.as ?? "");
        return ok({
          ip: j.ip,
          country: j.country ?? j.country_code,
          city: j.city,
          region: j.region,
          org,
          is_residential: guessResidential(org),
          note: "is_residential is a best-effort heuristic from the ASN/org string.",
        });
      } catch (e) {
        return fail(`check_exit_ip failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "aethyn_new_identity",
    {
      title: "Rotate identity",
      description:
        "Rotate the session to a fresh residential exit (new IP, same country) and clear cookies. Use between independent tasks or after a soft-block.",
      inputSchema: { session_id: z.string() },
    },
    async (args): Promise<ToolResult> => {
      try {
        mgr.get(args.session_id); // existence check
        await mgr.rotate(args.session_id, randomSession());
        return ok({
          session_id: args.session_id,
          rotated: true,
          note: "New exit IP + cleared cookies. Verify with aethyn_check_exit_ip.",
        });
      } catch (e) {
        return fail(`new_identity failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "aethyn_close",
    {
      title: "Close session",
      description: "Close the session's browser context and free memory. Call this when a task is done.",
      inputSchema: { session_id: z.string() },
    },
    async (args): Promise<ToolResult> => {
      await mgr.close(args.session_id);
      return ok({ closed: true, session_id: args.session_id });
    },
  );

  server.registerTool(
    "aethyn_list_countries",
    {
      title: "List countries / cities",
      description: "List available exit countries (and Elite-tier cities where known). Discover geo options at runtime before launching.",
      inputSchema: {
        with_cities: z.boolean().optional().describe("Only return countries that have known cities."),
      },
    },
    async (args): Promise<ToolResult> => {
      const all = loadCountries();
      const rows = (args.with_cities ? all.filter((c) => c.cities.length > 0) : all).map((c) => ({
        code: c.code,
        name: c.name,
        ...(c.cities.length ? { cities: c.cities } : {}),
      }));
      return ok({ count: rows.length, countries: rows });
    },
  );
}

function guessResidential(org: string): boolean {
  const datacenter =
    /(amazon|aws|google|gcp|microsoft|azure|ovh|hetzner|digitalocean|linode|vultr|oracle|alibaba|tencent|datacenter|data center|hosting|colo(cation)?|cloud|vps|leaseweb|contabo|scaleway|choopa|m247)/i;
  return org ? !datacenter.test(org) : true;
}
