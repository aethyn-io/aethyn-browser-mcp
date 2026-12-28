// Smoke test: start the built server over stdio and check the tool surface.
// Run with `npm test` (builds first). Does not launch a browser or use a proxy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const EXPECTED_TOOLS = [
  "aethyn_launch_browser",
  "aethyn_navigate",
  "aethyn_get_content",
  "aethyn_snapshot",
  "aethyn_click",
  "aethyn_type",
  "aethyn_check_exit_ip",
  "aethyn_new_identity",
  "aethyn_close",
  "aethyn_list_countries",
];

function startServer() {
  const proc = spawn(process.execPath, [new URL("../dist/index.js", import.meta.url).pathname], {
    stdio: ["pipe", "pipe", "ignore"],
  });
  const pending = new Map();
  let buf = "";
  let nextId = 1;
  proc.stdout.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    }
  });
  const request = (method, params) =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  const notify = (method) => proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n");
  return { proc, request, notify };
}

test("server lists the expected tools and reports the package version", async (t) => {
  const { proc, request, notify } = startServer();
  t.after(() => proc.kill());

  const init = await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(init.result.serverInfo.version, pkg.version);
  notify("notifications/initialized");

  const list = await request("tools/list", {});
  assert.deepEqual(list.result.tools.map((x) => x.name), EXPECTED_TOOLS);

  const bad = await request("tools/call", {
    name: "aethyn_navigate",
    arguments: { session_id: "x", url: "not-a-url" },
  });
  assert.equal(bad.result.isError, true);
  assert.match(bad.result.content[0].text, /Invalid URL/);

  const shortCountry = await request("tools/call", {
    name: "aethyn_launch_browser",
    arguments: { country: "usa" },
  });
  assert.equal(shortCountry.result.isError, true);
});
