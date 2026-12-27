# WebDecryptHub (WDH)

[中文](README.md) | **English**

![Version](https://img.shields.io/badge/version-v0.4.0-1f6feb)
![Node](https://img.shields.io/badge/node-%3E%3D24-3ddc84)
![License](https://img.shields.io/badge/license-MIT-blue)
[![Telegram](https://img.shields.io/badge/Telegram-%40decrypthubteam-26A5E4?logo=telegram&logoColor=white)](https://t.me/decrypthubteam)

An **AI-Agent-first** browser forensics and reverse-engineering MCP / CLI runtime. It hands browser control, full request capture, initiator stack traces, script search, real breakpoints, and fingerprint/anti-debug observation directly to Claude Code, Codex, Cursor, and other stdio MCP clients.

## What it does

- **Browser control & network capture**: Open, switch, and reload tabs, inspect accessibility snapshots and challenge-page state, drive forms, and export HAR files.
- **On-demand debugger**: Load script search, breakpoints, step/resume, call stacks, and `get_request_initiator` via `discover_tools` (group: `debugger`).
- **Fingerprint & anti-debug observation**: Inspect fingerprint API reads and anti-debug behavior on demand.
- **Built-in playbook**: Ships [`skill/web-reverse/SKILL.md`](skill/web-reverse/SKILL.md) for structured Web reverse-engineering workflows alongside `wdh mcp`.

## Quick start

Requires **Node.js 24+** and either system Chrome/Edge or an optional CloakBrowser installation.

```bash
npm ci --ignore-scripts
node src/cli.mjs doctor

# Generate MCP config (auto-selects CloakBrowser if installed, otherwise system Chrome/Edge)
node src/cli.mjs mcp-config --isolated
node src/cli.mjs mcp-config --client claude --isolated
node src/cli.mjs mcp-config --client codex --isolated
```

Generic MCP JSON example (use `mcp-config` above to emit the exact absolute path on your machine):

```json
{
  "mcpServers": {
    "wdh": {
      "command": "node",
      "args": ["/absolute/WebDecryptHub/src/cli.mjs", "mcp", "--browser", "system", "--isolated"]
    }
  }
}
```

- Running `wdh mcp` directly defaults to `--browser cloak`. Pass `--browser system` for Chrome/Edge, `--browser custom --executable <path>` for a custom binary, and `--headless` for headless mode.
- Pass `--isolated` when running multiple agents in parallel so each session gets its own profile and capture directory (cleaned up on exit).
- To install CloakBrowser: run `node src/cli.mjs kernel install cloak` and verify with `node src/cli.mjs kernel probe --browser cloak`.

## Common commands

| Command | Purpose |
|---|---|
| `wdh mcp [options]` | Start the stdio MCP server |
| `wdh mcp-config [--client generic\|claude\|codex\|cursor] [--isolated]` | Print ready-to-use MCP client config |
| `wdh doctor [--check-update]` | Check Node version, browser kernels, and updates |
| `wdh kernel status \| install <cloak\|bundled> \| probe \| remove bundled` | Manage browser kernels |
| `wdh update [--check] [--json]` | Check GitHub Releases (add `--apply --to <dir>` to verify & deploy) |
| `wdh status --json [--browser system\|cloak]` | Offline kernel probe without launching a browser |
| `wdh tools --json [--group debugger]` | Export tool definitions and JSON schemas |

## Tool overview

- **Browser & capture (15)**: `browser_open`, `browser_tabs`, `browser_select`, `browser_snapshot`, `browser_state`, `browser_reload`, `browser_close`, `browser_click`, `browser_fill`, `browser_press`, `browser_requests`, `browser_request_detail`, `browser_capture`, `browser_har`, `list_console_messages`
- **Fingerprint & anti-debug (5)**: `fingerprint_install`, `fingerprint_report`, `anti_debug_enable`, `anti_debug_disable`, `anti_debug_status`
- **Session & file helpers (6)**: `get_cookies`, `grep_file`, `list_project_files`, `read_file_slice`, `reset_session`, `restart_browser_fresh`
- **Debugger (on-demand)**: Call `discover_tools` (group: `debugger`) to enable script search, breakpoints, stepping, and `get_request_initiator` (accepts the string `id` returned by `browser_requests`).

## Tests & builds

```bash
npm test          # requires a local browser (override with WDH_TEST_EXECUTABLE)
npm run build     # writes component manifest to dist/latest-component.txt
```

Prebuilt component archives are available on [GitHub Releases](https://github.com/decrypthub/WebDecryptHub/releases/latest) (`wdh-0.4.0-{win32-x64,darwin-arm64,linux-x64}.zip`).

## Security & license

- `--root` only scopes file output paths; it is not an OS sandbox. Captures may contain sensitive data—keep `data-dir` isolated per project.
- Original code is [MIT-licensed](LICENSE). Includes a modified version of [js-reverse-mcp](https://github.com/zhizhuodemao/js-reverse-mcp) (Apache-2.0); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [SOURCE_PROVENANCE.md](SOURCE_PROVENANCE.md).

## DecryptHub Ecosystem

[DecryptHub](https://decrypthub.com/) · [AndroidDecryptHub](https://github.com/decrypthub/AndroidDecryptHub) · [IOSDecryptHub](https://github.com/decrypthub/IOSDecryptHub)
