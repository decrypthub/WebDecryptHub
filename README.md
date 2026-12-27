# WebDecryptHub (WDH)

面向 **AI Agent** 的独立浏览器取证与逆向分析 MCP / CLI 运行时（当前 **v0.4.0**）——将浏览器控制、全量抓包、请求发起栈、脚本源码检索、真实断点调试、指纹与反调试观测等能力完整交给 AI Agent，可直接接入 Claude Code、Codex、Cursor 或任何支持 stdio MCP 的 Agent 客户端。

WDH = 可替换 Chromium 内核（系统 Chrome/Edge 或可选 CloakBrowser）+ 浏览器控制/抓包/调试能力 + stdio MCP / CLI + 官方逆向分析 Skill（[`skill/web-reverse/SKILL.md`](skill/web-reverse/SKILL.md)）。同家族项目：[DecryptHub 官网](https://decrypthub.com/) · [Telegram 交流群](https://t.me/decrypthubteam) · [AndroidDecryptHub (ADH)](https://github.com/decrypthub/AndroidDecryptHub) · [IOSDecryptHub (IDH)](https://github.com/decrypthub/IOSDecryptHub)。

## 快速开始

要求 Node.js 24 或更新版本，以及系统 Chrome / Edge，或用户单独安装的 CloakBrowser。

```sh
npm ci --ignore-scripts
node src/cli.mjs doctor
# 一键生成 Claude Code / Codex / Cursor / 通用 MCP 配置（自动识别本机内核）
node src/cli.mjs mcp-config --isolated
node src/cli.mjs mcp-config --client claude --isolated
node src/cli.mjs mcp-config --client codex --isolated
```

通用 MCP 客户端配置示例（可直接用 `wdh mcp-config --isolated` 生成当前机器的精确路径）：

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

默认 browser 为 cloak。使用系统浏览器时请明确指定 `--browser system`。自定义内核使用 `--browser custom --executable <绝对路径>`，无头模式加 `--headless`。所有选项均支持 `--key value` 与 `--key=value`，拼写错误会直接提示正确参数名。

- **多 Agent 并行（推荐）**：加 `--isolated`，并省略固定 `--root`（默认取各 Agent 启动时的当前工作目录）。每个 MCP 进程会自动在 `data-dir/sessions/` 下创建独立的浏览器 Profile、抓包与调试目录，退出时自动回收，同时共享 `kernel-dir`（默认即顶层 `data-dir`）中已安装的内核。
- **单实例持久化登录态**：去掉 `--isolated` 并指定 `--data-dir /absolute/wdh-data`；同一持久化目录在同一时间只允许一个 WDH 进程使用。

## 命令行参考（独立 CLI）

| 命令 | 用途 |
|---|---|
| `wdh mcp [选项]` | 启动 stdio MCP 服务，将浏览器取证与逆向分析能力交给 AI Agent |
| `wdh mcp-config [--client generic\|claude\|codex\|cursor] [--isolated]` | 生成可直接粘贴/执行的 Agent 接入配置（纯离线、无副作用） |
| `wdh doctor [--check-update]` | 诊断 Node 环境、安装形态、内核状态与更新信息 |
| `wdh kernel status \| install <cloak\|bundled> \| probe \| remove bundled` | 查看、下载、启动实测或移除浏览器内核 |
| `wdh update [--check] [--json]` | 检查官方 GitHub Releases 新版本（支持 403/429 网页备用通道与 24h 缓存） |
| `wdh update --apply --to <目标目录>` | 下载当前平台官方组件包，校验 ZIP 与逐文件 SHA-256 后原子部署 |
| `wdh status --json [--browser system\|cloak]` | 离线探测内核与状态（不启动浏览器） |
| `wdh tools --json [--group debugger]` | 离线导出默认工具与调试器工具参数 Schema |

安装并实测 CloakBrowser 内核：

```sh
node src/cli.mjs kernel install cloak
node src/cli.mjs kernel probe --browser cloak
node src/cli.mjs mcp --browser cloak --isolated
```

内核下载遵循官方 Release 和独立二进制条款；WDH 源码及组件包不附带 Cloak 或 Chromium 二进制。

## 工具

- `browser_*`：导航、页面快照、元素输入、网络记录和响应体；另有 `browser_state`（URL/标题/挑战页识别）、`browser_reload`、`browser_close`、`browser_har`（导出 HAR）和 `list_console_messages`（CDP 控制台日志）。
- `discover_tools`，group 为 `debugger`：加载当前调试器的真实工具 schema；支持搜索脚本、断点、调用栈、变量、单步与恢复、请求发起栈等能力。
- 指纹观测和反调试工具：按需观测站点读取的 API，不自动修改用户的 Agent 权限。

`browser_requests` 返回的字符串 `id` 可以传给 `browser_request_detail` 的 `id` 查询响应。加载 debugger 后，把同一个值传给 `get_request_initiator` 的 `requestId` 查询浏览器记录的发起调用栈。记录保留期间，切换标签页或重新导航后仍可用原 ID 查询。每段重定向都有独立的 ID。

桌面宿主通过同一条 stdio 连接读取 `capture-list` 和 `capture-detail`。列表给出连接标识与最近 100 条记录，详情按该标识和请求 ID 一次返回响应预览与已捕获的发起栈。

浏览器工具默认可用，调试工具按需加载。复杂 JSVM / WASM 的完整语义还原不是现成保证；采样、追踪限额和证据验证需要按目标单独设计。本轮重点是把已有能力独立运行与维护。

### 工具面设计准则

这些约束来自真实误用案例，不是风格偏好。**调用方用错工具，视为工具设计失败**，不能归因于"没读文档"。

1. **不静默忽略参数。** 未知参数必须报错，不能因为 zod 默认 strip 就当成没传。否则调用方传了 `url`（正确的是 `urlFilter`），会拿到一份"没有任何过滤"的正常结果，并得出"这个工具不支持过滤"的错误结论——比报错更糟。实现见 `strictToolSchema` / `describeUnknownKeys`（`src/vendor/core-build/src/tools/ToolDefinition.js`）。
2. **报错要给下一步。** 参数名错了就说"你是不是想用 X"，并列出全部合法参数名。只说"不认识这个键"会让调用方再猜一次。
3. **超限返回必须结构化。** 内联结果被截断时，除文字提示外还要给 `truncated: true` 和 `nextAction: { tool, arguments, reason }`，并把内容明确标成 PREVIEW。只在散文里写"请改用某工具"，会被略过。
4. **稳定选择器放前面。** 列表结果优先给 reload/导航后仍然有效的定位方式（如脚本 URL），易失效的（scriptId）放后面并标注 `expires on reload`。

## 测试和组件构建

```sh
npm test
npm run build
```

测试使用本机浏览器和本地 HTTP 样本，覆盖 DOM、抓包、源码搜索、真实断点/单步/恢复、过期目标和文件路径边界。设置 `WDH_TEST_EXECUTABLE` 可使用指定内核重复测试。

构建目录记录在 `dist/latest-component.txt`，包含源码、生产依赖和逐文件 SHA-256，供维护者本地校验或宿主组件集成使用（不等同于已签名 GitHub 发行版）。

## 官方 AI 逆向 Skill

仓库内置 [`skill/web-reverse/SKILL.md`](skill/web-reverse/SKILL.md)（`web-reverse`），提供基于 WDH 的标准 Web 抓包、调用栈溯源、断点调试与反爬挑战排查工作流，可直接安装到支持 Skill 的 AI Agent 客户端中配合 `wdh mcp` 使用。

## 安全与来源

MCP 客户端负责审批工具操作。`--root` 限定输出文件，不是操作系统沙箱。不要向模型暴露 `--desktop` 宿主控制通道；它仅供拥有该 stdio 子进程的宿主程序使用。请求和响应可能含敏感信息，按工作项目单独管理 data-dir。

由原 WebDecryptHub 项目演进拆分，保留完整 Git 历史；来源见 [SOURCE_PROVENANCE.md](SOURCE_PROVENANCE.md)。包含 [js-reverse-mcp](https://github.com/zhizhuodemao/js-reverse-mcp) 的修改版本，保留 Apache-2.0 LICENSE/NOTICE 和 Google LLC 等源文件版权声明。WDH 自有代码采用 MIT，第三方代码遵循各自协议。参见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

维护者可在 `npm run build` 后运行 `node scripts/package-component.mjs`，生成以平台命名的组件 ZIP（`wdh-<版本>-<平台>-<架构>.zip`）和 SHA-256 校验文件。

## 桌面 Agent 的命令行兼容

`wdh status --json --browser system` 只探测本机内核文件，并返回版本化的 `connections` / `targets` 状态格式；它不会打开浏览器，也不会把“安装了内核”报告为“浏览器在线”。`browser.state: not-observed` 明确表示没有观测别的进程中的页面。`wdh tools --json` 离线返回默认工具及参数 schema，加上 `--group debugger` 会一并列出调试器工具及参数 schema。这两条查询都无需安装或打开浏览器。实际导航、抓包和调试继续使用每个 Agent 独立的持久 stdio MCP 连接，避免一次性命令丢失浏览器上下文。

## DecryptHub 生态

- [DecryptHub 官网](https://decrypthub.com/) · [GitHub 组织](https://github.com/decrypthub) · [Telegram 交流群](https://t.me/decrypthubteam)
- [AndroidDecryptHub (ADH)](https://github.com/decrypthub/AndroidDecryptHub)
- [IOSDecryptHub (IDH)](https://github.com/decrypthub/IOSDecryptHub) · [IOSDecryptHubTrollStore（巨魔版，已归档停止维护）](https://github.com/decrypthub/IOSDecryptHubTrollStore)
