# Local testing (before publishing to npm)

Run the server straight from your build and point an MCP client at it. No npm publish needed.

## 1. Build it + install the browser

```bash
cd aethyn-browser-mcp
npm install        # also auto-downloads Chromium (~170MB, one-time) via a postinstall step
npm run build      # compiles src/ -> dist/
```

If the auto-download was skipped or blocked, install it yourself: `npx playwright install chromium`.

## 2. Find the two absolute paths you'll need

GUI apps (Claude Desktop) launch MCP servers with a **minimal PATH**, so `node` and relative paths often aren't found. Use absolute paths:

```bash
which node                    # e.g. /Users/you/.nvm/versions/node/v21.5.0/bin/node
echo "$(pwd)/dist/index.js"   # absolute path to the server entry
```

## 3a. Fastest check — MCP Inspector (no Claude needed)

The Inspector is a local web UI to call the tools directly. Great for isolating a tool:

```bash
npx @modelcontextprotocol/inspector node "$(pwd)/dist/index.js"
```

Set `AETHYN_USERNAME` / `AETHYN_PASSWORD` in the Inspector's env panel, then call `aethyn_list_countries`, `aethyn_launch_browser`, etc.

## 3b. Claude Desktop

Edit the config file (create it if missing) and **merge** into `mcpServers`:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "aethyn-browser": {
      "command": "<absolute path to node from `which node`>",
      "args": ["<absolute path to dist/index.js>"],
      "env": {
        "AETHYN_USERNAME": "aethyn-XXXXX",
        "AETHYN_PASSWORD": "your-real-proxy-password"
      }
    }
  }
}
```

Then **fully quit and reopen** Claude Desktop (Cmd+Q / right-click → Quit — closing the window isn't enough). The tools appear under the tools/plug icon in the chat box.

Try: *"Use aethyn to launch a browser in Japan, check the exit IP, open example.com, and give me the page as markdown."*

## 4. Iterate

After editing `src/`, rebuild and restart the client:

```bash
npm run build   # then fully restart Claude Desktop (or re-run the Inspector)
```

## Troubleshooting

- **Server doesn't appear / "failed to start":** almost always the `command` path. Use the absolute `node` path (nvm/homebrew installs aren't on the GUI PATH). Validate the JSON (a trailing comma breaks it).
- **`Chromium isn't installed`** from `aethyn_launch_browser`: run `npx playwright install chromium`.
- **407 (Proxy Authentication Required):** the browser launched but egress was rejected. Most common cause is a **tier/port mismatch** — e.g. an Elite-only account hitting the Premium port (`2099`). Fix: set `AETHYN_DEFAULT_TIER=elite` (port `5499`), or have the agent pass `tier:"elite"` per call. Also confirm the username/password. Note: env changes only take effect after a **full client restart**.
- **Logs (macOS):** `~/Library/Logs/Claude/mcp-server-aethyn-browser.log` and `~/Library/Logs/Claude/mcp.log`. The server logs to stderr, which Claude captures here.
- **Cursor:** same block in `~/.cursor/mcp.json` (or per-project `.cursor/mcp.json`).
