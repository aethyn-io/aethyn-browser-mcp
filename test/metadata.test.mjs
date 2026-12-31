// Release metadata must agree with package.json, and the MCP SDK range floor
// must not allow versions with known published advisories (fixed in 1.32.0+).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const json = (p) => JSON.parse(read(p));

test("version is the same in every release manifest", () => {
  const { version } = json("package.json");
  const lock = json("package-lock.json");
  const server = json("server.json");
  assert.equal(lock.version, version);
  assert.equal(lock.packages[""].version, version);
  assert.equal(server.version, version);
  for (const p of server.packages) assert.equal(p.version, version);
  assert.equal(json("lhm.plugin.json").version, version);
  assert.match(read("src/index.ts"), new RegExp(`version: "${version.replaceAll(".", "\\.")}"`));
});

test("MCP SDK range floor is at least 1.32.3", () => {
  const range = json("package.json").dependencies["@modelcontextprotocol/sdk"];
  const m = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range);
  assert.ok(m, `unexpected range ${range}`);
  const [maj, min, pat] = m.slice(1).map(Number);
  assert.ok(maj > 1 || (maj === 1 && (min > 32 || (min === 32 && pat >= 3))), `floor too low: ${range}`);
  const lock = json("package-lock.json");
  assert.equal(lock.packages[""].dependencies["@modelcontextprotocol/sdk"], range);
});
