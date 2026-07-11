#!/usr/bin/env node
// Aethyn Browser MCP — drive a local Playwright Chromium through residential
// proxies, with the AI agent choosing country/city, tier, and a sticky
// per-task identity at call time. stdio transport (the browser is local).

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadSettings } from "./config.js";
import { SessionManager } from "./sessions.js";
import { registerTools } from "./tools.js";

async function main(): Promise<void> {
  const settings = loadSettings();
  const mgr = new SessionManager(settings);

  const server = new McpServer({ name: "aethyn-browser-mcp", version: "0.1.0" });
  registerTools(server, mgr, settings);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  // stdout is reserved for JSON-RPC — all logging goes to stderr.
  console.error(`[aethyn-browser-mcp] ready · provider=${settings.provider.name} host=${settings.provider.host}`);

  const shutdown = async (): Promise<void> => {
    await mgr.shutdown().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((e) => {
  console.error("[aethyn-browser-mcp] fatal:", e);
  process.exit(1);
});
