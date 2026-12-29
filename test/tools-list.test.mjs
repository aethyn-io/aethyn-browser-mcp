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

test("aethyn_navigate rejects file:// URLs before session lookup", async (t) => {
  const { proc, request, notify } = startServer();
  t.after(() => proc.kill());

  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  notify("notifications/initialized");

  const fileUrl = await request("tools/call", {
    name: "aethyn_navigate",
    arguments: { session_id: "x", url: "file:///etc/passwd" },
  });
  assert.equal(fileUrl.result.isError, true);
  const text = fileUrl.result.content[0].text;
  assert.match(text, /only http\(s\) URLs are allowed/);
  assert.match(text, /file:/);
});

test("aethyn_navigate rejects javascript: URLs", async (t) => {
  const { proc, request, notify } = startServer();
  t.after(() => proc.kill());

  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  notify("notifications/initialized");

  const jsUrl = await request("tools/call", {
    name: "aethyn_navigate",
    arguments: { session_id: "x", url: "javascript:alert(1)" },
  });
  assert.equal(jsUrl.result.isError, true);
  const text = jsUrl.result.content[0].text;
  assert.match(text, /only http\(s\) URLs are allowed/);
  assert.match(text, /javascript:/);
});

test("aethyn_navigate accepts https URLs and fails with no-session error", async (t) => {
  const { proc, request, notify } = startServer();
  t.after(() => proc.kill());

  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  notify("notifications/initialized");

  const httpsUrl = await request("tools/call", {
    name: "aethyn_navigate",
    arguments: { session_id: "x", url: "https://example.com" },
  });
  assert.equal(httpsUrl.result.isError, true);
  const text = httpsUrl.result.content[0].text;
  assert.match(text, /no active session/);
  assert.doesNotMatch(text, /only http\(s\) URLs/);
});

test("redactor masks username with rendered parts and URL credentials", async () => {
  const { redactor } = await import("../dist/config.js");
  const redact = redactor(["pw", "user1"]);
  
  const input = "connect failed for user1-country-de-session-abc:pw at http://user1-country-de:pw@host:8080";
  const output = redact(input);
  
  assert.doesNotMatch(output, /user1/);
  assert.doesNotMatch(output, /\bpw\b/);
  assert.doesNotMatch(output, /country-de/);
  assert.match(output, /http:\/\/\*\*\*@/);
});

test("redactor ignores empty secrets", async () => {
  const { redactor } = await import("../dist/config.js");
  const redact = redactor(["", "  ", "secret"]);
  
  const input = "this is a test with secret";
  const output = redact(input);
  
  assert.equal(output, "this is a test with ***");
});

test("aethyn_click rejects invalid ref format", async (t) => {
  const { proc, request, notify } = startServer();
  t.after(() => proc.kill());

  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  notify("notifications/initialized");

  const invalidRef = await request("tools/call", {
    name: "aethyn_click",
    arguments: { session_id: "x", ref: "e1 >> css=a" },
  });
  assert.equal(invalidRef.result.isError, true);
  const text = invalidRef.result.content[0].text;
  assert.match(text, /ref must be a snapshot ref/);
});

test("aethyn_click accepts valid ref formats e12 and f1e3", async (t) => {
  const { proc, request, notify } = startServer();
  t.after(() => proc.kill());

  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  notify("notifications/initialized");

  // These should pass validation but fail with no-session error
  const ref1 = await request("tools/call", {
    name: "aethyn_click",
    arguments: { session_id: "x", ref: "e12" },
  });
  assert.equal(ref1.result.isError, true);
  assert.match(ref1.result.content[0].text, /no active session/);

  const ref2 = await request("tools/call", {
    name: "aethyn_click",
    arguments: { session_id: "x", ref: "f1e3" },
  });
  assert.equal(ref2.result.isError, true);
  assert.match(ref2.result.content[0].text, /no active session/);
});

test("aethyn_click enforces 1000 char selector limit", async (t) => {
  const { proc, request, notify } = startServer();
  t.after(() => proc.kill());

  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  notify("notifications/initialized");

  const longSelector = "a".repeat(1001);
  const result = await request("tools/call", {
    name: "aethyn_click",
    arguments: { session_id: "x", selector: longSelector },
  });
  assert.equal(result.result.isError, true);
  assert.match(result.result.content[0].text, /Invalid|validation|too big|1000/i);
});

test("aethyn_type enforces 1000 char selector limit", async (t) => {
  const { proc, request, notify } = startServer();
  t.after(() => proc.kill());

  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  notify("notifications/initialized");

  const longSelector = "a".repeat(1001);
  const result = await request("tools/call", {
    name: "aethyn_type",
    arguments: { session_id: "x", text: "test", selector: longSelector },
  });
  assert.equal(result.result.isError, true);
  assert.match(result.result.content[0].text, /Invalid|validation|too big|1000/i);
});
