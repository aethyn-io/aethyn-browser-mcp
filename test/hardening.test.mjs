// Input-hardening tests: http(s)-only navigation, credential redaction in
// error results, and ref/selector validation for click/type.
// Run with `npm test` (builds first). No browser or proxy login is used:
// handler-level tests drive registerTools() with a fake server and a fake
// session manager; schema-level tests go through the real stdio server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { registerTools } from "../dist/tools.js";

// ---------- helpers ----------

function fakeServer() {
  const tools = new Map();
  return {
    tools,
    registerTool(name, config, handler) {
      tools.set(name, { config, handler });
    },
  };
}

function settingsWith(provider = {}) {
  return {
    provider: {
      name: "custom",
      host: "proxy.example.test",
      ports: { premium: 8080, elite: 8080 },
      username: "",
      password: "",
      usernameTemplate: "{username}",
      gateGeoToElite: false,
      ...provider,
    },
    headlessDefault: true,
    maxSessions: 2,
    idleTimeoutMs: 60_000,
    ipinfoUrl: "https://ipinfo.example.test/json",
    defaultTier: "premium",
  };
}

/** A page whose goto() lands on `landUrl` (simulating a redirect). */
function fakePage(landUrl) {
  let current = "about:blank";
  const gotos = [];
  return {
    gotos,
    async goto(url) {
      gotos.push(url);
      current = url === "about:blank" ? "about:blank" : landUrl;
      return { status: () => 200 };
    },
    url: () => current,
    title: async () => "t",
  };
}

function fakeMgr({ page, launchError } = {}) {
  return {
    has: () => false,
    get(id) {
      if (!page) throw new Error(`no active session '${id}'`);
      return { id, page, context: {}, meta: {} };
    },
    async launch() {
      if (launchError) throw launchError;
    },
  };
}

function setup({ provider, page, launchError } = {}) {
  const server = fakeServer();
  registerTools(server, fakeMgr({ page, launchError }), settingsWith(provider));
  const call = (name, args) => server.tools.get(name).handler(args);
  return { call };
}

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

async function connected(t) {
  const s = startServer();
  t.after(() => s.proc.kill());
  await s.request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  s.notify("notifications/initialized");
  const call = async (name, args) => (await s.request("tools/call", { name, arguments: args })).result;
  return { ...s, call };
}

// ---------- navigate: scheme allow-list ----------

const BLOCKED = [
  ["file:///etc/passwd", "file:"],
  ["data:text/html,<h1>hi</h1>", "data:"],
  ["javascript:alert(1)", "javascript:"],
  ["chrome://settings", "chrome:"],
  ["about:blank", "about:"],
];

for (const [url, scheme] of BLOCKED) {
  test(`navigate rejects ${scheme} URLs with a clear error (stdio)`, async (t) => {
    const { call } = await connected(t);
    const r = await call("aethyn_navigate", { session_id: "x", url });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /only http\(s\) URLs are allowed/);
    assert.ok(r.content[0].text.includes(`'${scheme}'`), r.content[0].text);
  });
}

test("navigate rejects blocked schemes before touching the page", async () => {
  const page = fakePage("https://example.com/");
  const { call } = setup({ page });
  for (const [url] of BLOCKED) {
    const r = await call("aethyn_navigate", { session_id: "s", url });
    assert.equal(r.isError, true);
  }
  assert.deepEqual(page.gotos, []);
});

for (const url of ["http://example.com/", "https://example.com/path?q=1"]) {
  test(`navigate accepts ${new URL(url).protocol} URLs`, async () => {
    const page = fakePage(url);
    const { call } = setup({ page });
    const r = await call("aethyn_navigate", { session_id: "s", url });
    assert.equal(r.isError, undefined, r.content[0].text);
    const body = JSON.parse(r.content[0].text);
    assert.equal(body.status, 200);
    assert.equal(body.final_url, url);
    assert.deepEqual(page.gotos, [url]);
  });
}

test("navigate catches a redirect that ends on a non-http(s) URL", async () => {
  const page = fakePage("file:///etc/passwd");
  const { call } = setup({ page });
  const r = await call("aethyn_navigate", { session_id: "s", url: "https://example.com/redirect" });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /only http\(s\) URLs are allowed \(got 'file:'\)/);
  // The page is moved off the disallowed URL so later reads can't see it.
  assert.deepEqual(page.gotos, ["https://example.com/redirect", "about:blank"]);
  assert.equal(page.url(), "about:blank");
});

// ---------- fail(): credential redaction ----------

test("fail() hides password, username, rendered username and proxy URL credentials", async () => {
  const username = "acct-12345";
  const password = "s3cr3t.P@ss";
  const rendered = `${username}-country-de-session-task_1-lifetime-10`;
  const err = new Error(
    `proxy auth failed for ${rendered} / ${username} using ${password} ` +
      `via http://${rendered}:${password}@proxy.example.test:8080 ` +
      `and http://other:otherpw@10.0.0.1:3128`,
  );
  const { call } = setup({
    provider: { username, password, usernameTemplate: "{username}-country-{country}-session-{session}-lifetime-{lifetime}" },
    launchError: err,
  });
  const r = await call("aethyn_launch_browser", { country: "de", session: "task_1" });
  assert.equal(r.isError, true);
  const text = r.content[0].text;
  assert.match(text, /^launch failed: /);
  assert.ok(!text.includes(password), text);
  assert.ok(!text.includes("s3cr3t"), text);
  assert.ok(!text.includes(username), text);
  assert.ok(!text.includes("12345"), text);
  assert.ok(!text.includes("country-de"), text);
  assert.ok(!text.includes("otherpw"), text);
  assert.ok(!/:\/\/[^*\s]+@/.test(text), text);
  assert.match(text, /http:\/\/\*\*\*@proxy\.example\.test:8080/);
  assert.match(text, /http:\/\/\*\*\*@10\.0\.0\.1:3128/);
});

test("fail() keeps ordinary error text readable", async () => {
  const { call } = setup({
    provider: { username: "acct-12345", password: "pw-xyz" },
    launchError: new Error("net::ERR_TIMED_OUT at https://example.com/"),
  });
  const r = await call("aethyn_launch_browser", { country: "de" });
  assert.equal(r.content[0].text, "launch failed: net::ERR_TIMED_OUT at https://example.com/");
});

// ---------- click / type: ref and selector validation (real schema via stdio) ----------

const BAD_REFS = ["", "abc", "e", "1", "e1 >> css=a", "E5", "f1", "fe5"];
const GOOD_REFS = ["e5", "f1e5", "e12", "f12e345"];

for (const tool of ["aethyn_click", "aethyn_type"]) {
  const base = tool === "aethyn_type" ? { session_id: "x", text: "hi" } : { session_id: "x" };

  test(`${tool} rejects bad refs`, async (t) => {
    const { call } = await connected(t);
    for (const ref of BAD_REFS) {
      const r = await call(tool, { ...base, ref });
      assert.equal(r.isError, true, `ref ${JSON.stringify(ref)}`);
      assert.match(r.content[0].text, /ref must be a snapshot ref/, `ref ${JSON.stringify(ref)}`);
    }
  });

  test(`${tool} accepts valid refs`, async (t) => {
    const { call } = await connected(t);
    for (const ref of GOOD_REFS) {
      // Passes validation, then fails only because there is no session.
      const r = await call(tool, { ...base, ref });
      assert.equal(r.isError, true);
      assert.match(r.content[0].text, /no active session/, `ref ${ref}`);
    }
  });

  test(`${tool} rejects a selector over 1000 chars and accepts 1000`, async (t) => {
    const { call } = await connected(t);
    const tooLong = await call(tool, { ...base, selector: "a".repeat(1001) });
    assert.equal(tooLong.isError, true);
    assert.doesNotMatch(tooLong.content[0].text, /no active session/);
    assert.match(tooLong.content[0].text, /1000/);

    const atLimit = await call(tool, { ...base, selector: "a".repeat(1000) });
    assert.match(atLimit.content[0].text, /no active session/);
  });
}

// ---------- server surface ----------

test("server starts and lists exactly ten tools", async (t) => {
  const { request } = await connected(t);
  const list = await request("tools/list", {});
  const names = list.result.tools.map((x) => x.name);
  assert.equal(names.length, 10);
  assert.equal(new Set(names).size, 10);
});
