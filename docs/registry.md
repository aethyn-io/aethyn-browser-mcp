# Publishing to the MCP Registry

Lists `aethyn-browser-mcp` in the official [MCP Registry](https://registry.modelcontextprotocol.io). mcp.so, Glama, and PulseMCP crawl the registry, so one publish propagates to them.

Server name (namespace): **`io.github.aethynio/aethyn-browser-mcp`**.

## How it works

- The registry hosts **metadata only** — the package must already be on npm.
- It verifies ownership by fetching the npm package and checking its `package.json` contains `"mcpName"` equal to `server.json`'s `name`. That field is already added here.
- GitHub auth grants the `io.github.<username>/*` namespace, so you must authenticate as the **aethynio** GitHub account (same identity rule as the git push — not SandeepDev1).

## 1. Ship npm `0.1.1` (contains `mcpName`)

`package.json` now has `"mcpName": "io.github.aethynio/aethyn-browser-mcp"` and `"version": "0.1.1"`. Commit + push, then republish so the *published* package carries `mcpName`:

```bash
cd /Users/white2001/Code/Aethyn/packages/aethyn-browser-mcp

# confirm identity is aethynio before committing
git config user.name        # must be: aethynio

git add package.json server.json docs/registry.md
git commit -m "MCP registry metadata (server.json + mcpName), v0.1.1"
git push

npm publish                                   # prepublishOnly rebuilds dist/
npm view aethyn-browser-mcp mcpName           # must print: io.github.aethynio/aethyn-browser-mcp
```

## 2. Install the `mcp-publisher` CLI

```bash
brew install mcp-publisher
# — or, without Homebrew (macOS/Linux) —
curl -L "https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_$(uname -s | tr '[:upper:]' '[:lower:]')_$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/').tar.gz" | tar xz mcp-publisher && sudo mv mcp-publisher /usr/local/bin/

mcp-publisher --help
```

## 3. Authenticate as aethynio

```bash
mcp-publisher login github
```

Follow the device-code prompt and **authorize with the aethynio GitHub account**. If you authorize as a different account, publish fails with "you do not have permission to publish this server".

## 4. Publish

```bash
mcp-publisher publish
```

> **Do not pass `--dry-run`** — in the current CLI it is **not** validate-only; it actually publishes. If you run it and then `publish`, the second call returns `cannot publish duplicate version` (which just means the "dry run" already published it — check the registry to confirm it's live).

## 5. Verify

```bash
curl "https://registry.modelcontextprotocol.io/v0/servers?search=io.github.aethynio/aethyn-browser-mcp"
```

You should see the server's metadata in the JSON response.

## Notes / troubleshooting

- **Order matters:** npm `0.1.1` (with `mcpName`) must be live *before* `mcp-publisher publish` — the registry fetches the npm `package.json` to confirm the match.
- `Registry validation failed for package` → `mcpName` missing or mismatched in the published npm version.
- `You do not have permission` / `Namespace not authorized` → the GitHub login isn't the aethynio account.
- `cannot publish duplicate version` → that version is already live (it succeeded). To publish again, bump the version in `package.json` **and** `server.json`, `npm publish`, then `mcp-publisher publish`.
- The registry is in **preview** — data resets are possible before GA.
- **Next releases:** bump the version in `package.json` **and** in `server.json` (both the top-level `version` and `packages[0].version`), `npm publish`, then `mcp-publisher publish` again.
- Already-covered downstream: mcp.so / Glama / PulseMCP crawl the registry automatically. Separate, optional: [Smithery](https://smithery.ai) (needs a `smithery.yaml`) and a PR into [`punkpeye/awesome-mcp-servers`](https://github.com/punkpeye/awesome-mcp-servers).
