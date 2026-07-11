// Best-effort: download the Chromium build Playwright needs so the server works
// out of the box after `npm install` / `npx aethyn-browser-mcp`. This must never
// fail the package install — if it can't run (offline, CI, restricted env), the
// server still prints a clear "run npx playwright install chromium" message when
// a browser launch is attempted.
//
// Skip it with PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 or AETHYN_SKIP_BROWSER_INSTALL=1.

import { execSync } from "node:child_process";

if (process.env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD || process.env.AETHYN_SKIP_BROWSER_INSTALL) {
  console.error("[aethyn-browser-mcp] browser download skipped (env set).");
  process.exit(0);
}

try {
  console.error("[aethyn-browser-mcp] installing Chromium for Playwright (one-time, ~170MB)…");
  execSync("playwright install chromium", { stdio: "inherit" });
  console.error("[aethyn-browser-mcp] Chromium ready.");
} catch (err) {
  console.error(
    "[aethyn-browser-mcp] could not auto-install Chromium — run it manually:\n" +
      "    npx playwright install chromium\n" +
      `  (${err && err.message ? err.message : err})`,
  );
}

// Always succeed so a failed download never breaks `npm install`.
process.exit(0);
