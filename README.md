# WebDecryptHub (WDH)

**中文** | [English](README.en.md)

![Version](https://img.shields.io/badge/version-v0.4.0-1f6feb)
![Node](https://img.shields.io/badge/node-%3E%3D24-3ddc84)
![License](https://img.shields.io/badge/license-MIT-blue)
[![Telegram](https://img.shields.io/badge/Telegram-%40decrypthubteam-26A5E4?logo=telegram&logoColor=white)](https://t.me/decrypthubteam)

面向 **AI Agent** 的浏览器取证与逆向分析 MCP / CLI 运行时，把浏览器控制、全量抓包、调用栈溯源、源码检索、真实断点调试和指纹/反调试观测直接交给 Claude Code、Codex、Cursor 等客户端。

## 能做什么

- **浏览器控制与全量抓包**：打开/切换/刷新标签页、读取页面快照与挑战页状态、操作表单并导出 HAR。
- **按需加载调试器**：通过 `discover_tools`（group: `debugger`）开启脚本检索、断点、单步/恢复、调用栈与 `get_request_initiator` 发起栈追踪。
- **指纹与反调试观测**：按需观测站点读取的指纹 API 和反调试行为。
- **内置分析技能**：附带 [`skill/web-reverse/SKILL.md`](skill/web-reverse/SKILL.md)，可配合 `wdh mcp` 提供标准 Web 逆向工作流。

## 快速开始

要求 **Node.js 24+**，以及系统 Chrome / Edge 或可选安装的 CloakBrowser。

```bash
npm ci --ignore-scripts
node src/cli.mjs doctor

# 一键生成 MCP 配置（自动检测本机是否装有 CloakBrowser，未安装则用系统浏览器）
node src/cli.mjs mcp-config --isolated
node src/cli.mjs mcp-config --client claude --isolated
node src/cli.mjs mcp-config --client codex --isolated
```

通用 MCP JSON 配置示例（直接用 `mcp-config` 生成本机绝对路径即可）：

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

- 直接运行 `wdh mcp` 时默认 `--browser cloak`；使用系统 Chrome / Edge 请传 `--browser system`，自定义可执行文件传 `--browser custom --executable <路径>`，无头模式加 `--headless`。
- 多 Agent 并行建议加 `--isolated`（每个会话独立 Profile 与抓包目录，退出自动清理）。
- 如需安装 CloakBrowser 内核：`node src/cli.mjs kernel install cloak` 后再用 `kernel probe --browser cloak` 验证。

## 常用命令

| 命令 | 用途 |
|---|---|
| `wdh mcp [选项]` | 启动 stdio MCP 服务 |
| `wdh mcp-config [--client generic\|claude\|codex\|cursor] [--isolated]` | 生成 MCP 客户端配置 |
| `wdh doctor [--check-update]` | 检查 Node 环境、浏览器内核与更新 |
| `wdh kernel status \| install <cloak\|bundled> \| probe \| remove bundled` | 管理浏览器内核 |
| `wdh update [--check] [--json]` | 检查官方 Releases 更新（加 `--apply --to <目录>` 校验部署） |
| `wdh status --json [--browser system\|cloak]` | 离线探测内核状态（不启动浏览器） |
| `wdh tools --json [--group debugger]` | 导出工具与参数 Schema |

## 工具概览

- **浏览器与抓包（15 项）**：`browser_open`、`browser_tabs`、`browser_select`、`browser_snapshot`、`browser_state`、`browser_reload`、`browser_close`、`browser_click`、`browser_fill`、`browser_press`、`browser_requests`、`browser_request_detail`、`browser_capture`、`browser_har`、`list_console_messages`
- **指纹与反调试（5 项）**：`fingerprint_install`、`fingerprint_report`、`anti_debug_enable`、`anti_debug_disable`、`anti_debug_status`
- **会话与文件辅助（6 项）**：`get_cookies`、`grep_file`、`list_project_files`、`read_file_slice`、`reset_session`、`restart_browser_fresh`
- **调试器（按需加载）**：先调 `discover_tools`（group: `debugger`），即可使用脚本搜索、断点、单步与 `get_request_initiator`（可直接传入 `browser_requests` 返回的字符串 `id`）。

## 测试与构建

```bash
npm test          # 需本机可用浏览器（可用 WDH_TEST_EXECUTABLE 指定）
npm run build     # 产物清单位于 dist/latest-component.txt
```

预构建组件包可在 [GitHub Releases](https://github.com/decrypthub/WebDecryptHub/releases/latest) 下载（`wdh-0.4.0-{win32-x64,darwin-arm64,linux-x64}.zip`）。

## 安全与来源

- `--root` 仅限制输出文件路径，不是操作系统沙箱；抓包结果可能包含敏感数据，请按项目隔离 `data-dir`。
- 自有代码采用 [MIT](LICENSE) 许可证；内含修改版 [js-reverse-mcp](https://github.com/zhizhuodemao/js-reverse-mcp)（Apache-2.0），详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 [SOURCE_PROVENANCE.md](SOURCE_PROVENANCE.md)。

## DecryptHub 生态

[DecryptHub 官网](https://decrypthub.com/) · [AndroidDecryptHub](https://github.com/decrypthub/AndroidDecryptHub) · [IOSDecryptHub](https://github.com/decrypthub/IOSDecryptHub)
