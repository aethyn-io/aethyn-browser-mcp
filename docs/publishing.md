# Publishing (maintainers)

How to ship a release to npm so `npx -y aethyn-browser-mcp` works everywhere.

## Prerequisites

- Node 18+, this repo cloned, deps installed (`npm install`).
- An npm account with rights to the `aethyn-browser-mcp` name:
  ```bash
  npm login
  npm whoami     # confirm you're on the right account
  ```

## 1. Pre-flight

```bash
npm run build          # tsc -> dist/
npm pack --dry-run     # inspect the tarball
```

The tarball should contain exactly: `dist/`, `data/locations.json`, `scripts/install-browser.mjs`, `README.md`, `LICENSE`, `package.json`. Nothing else (no `src/`, no `node_modules/`).

## 2. First publish — check the name is free

```bash
npm view aethyn-browser-mcp    # a 404 (E404) means the name is available
```

## 3. Publish

```bash
npm publish
```

- The name is **unscoped**, so it's public by default — no `--access` flag needed. (If you ever scope it as `@yourorg/aethyn-browser-mcp`, add `--access public`.)
- `prepublishOnly` runs `npm run build` automatically, so `dist/` in the tarball is always fresh.
- If your npm account has 2FA, you'll be prompted for a one-time code.

## 4. Verify

```bash
npx -y aethyn-browser-mcp      # should print "[aethyn-browser-mcp] ready …" then wait; Ctrl-C to exit
```

Check the listing at <https://www.npmjs.com/package/aethyn-browser-mcp>.

## Cutting a new version

```bash
npm version patch      # or minor / major — bumps package.json and creates a git tag
git push --follow-tags
npm publish
```

## Notes

- **`postinstall`** downloads Chromium (~170 MB) on the *installer's* machine so the server works out of the box. It's best-effort and never fails the install; users can skip it with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`.
- **`dist/`** is git-ignored (not on GitHub) but **is** in the npm tarball via the `files` field — it's rebuilt on publish.
- Don't commit real proxy credentials or a `.env`; both are git-ignored.
