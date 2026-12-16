// 面向独立 CLI 的轻量参数解析器：支持 --key value、--key=value、未知参数纠错与缺值检测。
// 零第三方依赖，保证所有只读子命令启动毫秒级且不污染 stdout。

function editDistance(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[m][n];
}

function suggestFlag(unknown, known) {
  let best = '';
  let bestDist = Infinity;
  for (const name of known) {
    const d = editDistance(unknown.toLowerCase(), name.toLowerCase());
    if (d < bestDist) {
      bestDist = d;
      best = name;
    }
  }
  return bestDist <= Math.max(2, Math.floor(unknown.length / 3)) ? best : '';
}

/**
 * 解析 CLI 参数列表。
 * @param {string[]} argv 原始 process.argv.slice(2)
 * @param {object} spec { flags: Record<string, { type: 'boolean'|'string', alias?: string, choices?: string[] }> }
 * @returns {{ positionals: string[], values: Record<string, any> }}
 */
export function parseCliArgs(argv, { flags = {}, allowUnknown = false } = {}) {
  const aliasMap = new Map();
  for (const [name, def] of Object.entries(flags)) {
    if (def.alias) aliasMap.set(def.alias, name);
  }
  const knownNames = Object.keys(flags);
  const positionals = [];
  const values = {};

  const assign = (name, rawVal, hasInline) => {
    const def = flags[name];
    if (!def) {
      if (allowUnknown) return;
      const hint = suggestFlag(name, knownNames);
      const list = knownNames.map(k => `--${k}`).join(', ');
      throw new Error(
        `未知参数 --${name}${hint ? `（是不是想用 --${hint}？）` : ''}。可用参数：${list}`,
      );
    }
    if (def.type === 'boolean') {
      if (hasInline) {
        if (rawVal === 'true' || rawVal === '1') values[name] = true;
        else if (rawVal === 'false' || rawVal === '0') values[name] = false;
        else throw new Error(`参数 --${name} 是开关选项，不接受值 "${rawVal}"`);
      } else {
        values[name] = true;
      }
      return;
    }
    if (rawVal === undefined || rawVal === '') {
      throw new Error(`参数 --${name} 缺少取值`);
    }
    if (def.choices && !def.choices.includes(rawVal)) {
      throw new Error(`参数 --${name} 取值无效："${rawVal}"。可选值：${def.choices.join(' | ')}`);
    }
    values[name] = rawVal;
  };

  let stopFlags = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (stopFlags) {
      positionals.push(token);
      continue;
    }
    if (token === '--') {
      stopFlags = true;
      continue;
    }
    if (token.startsWith('--')) {
      const body = token.slice(2);
      const eq = body.indexOf('=');
      if (eq >= 0) {
        const name = body.slice(0, eq);
        const val = body.slice(eq + 1);
        assign(name, val, true);
      } else {
        const name = body;
        const def = flags[name];
        if (!def) {
          assign(name, undefined, false);
        } else if (def.type === 'boolean') {
          assign(name, true, false);
        } else {
          const next = argv[i + 1];
          if (next === undefined || next.startsWith('-')) {
            throw new Error(`参数 --${name} 缺少取值`);
          }
          i++;
          assign(name, next, false);
        }
      }
      continue;
    }
    if (token.startsWith('-') && token.length === 2) {
      const short = token.slice(1);
      const target = aliasMap.get(short);
      if (!target) {
        if (allowUnknown) continue;
        throw new Error(`未知短参数 -${short}。运行 wdh --help 查看全部选项。`);
      }
      const def = flags[target];
      if (def.type === 'boolean') {
        values[target] = true;
      } else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('-')) {
          throw new Error(`参数 -${short}（--${target}）缺少取值`);
        }
        i++;
        assign(target, next, false);
      }
      continue;
    }
    positionals.push(token);
  }
  return { positionals, values };
}

export const CLI_FLAGS = {
  help: { type: 'boolean', alias: 'h' },
  version: { type: 'boolean', alias: 'v' },
  json: { type: 'boolean' },
  root: { type: 'string' },
  'data-dir': { type: 'string' },
  'kernel-dir': { type: 'string' },
  browser: { type: 'string', choices: ['cloak', 'system', 'bundled', 'custom'] },
  executable: { type: 'string' },
  headless: { type: 'boolean' },
  isolated: { type: 'boolean' },
  desktop: { type: 'boolean' },
  group: { type: 'string', choices: ['browser', 'debugger'] },
  tag: { type: 'string' },
  client: { type: 'string', choices: ['generic', 'claude', 'codex', 'cursor'] },
  check: { type: 'boolean' },
  apply: { type: 'boolean' },
  to: { type: 'string' },
  'include-prerelease': { type: 'boolean' },
  'check-update': { type: 'boolean' },
};

export function formatHelp(version, topic = '') {
  if (topic === 'mcp') {
    return [
      `WebDecryptHub ${version} — 启动 stdio MCP 服务`,
      '',
      '用法:',
      '  wdh mcp [选项]',
      '',
      '选项:',
      '  --browser <cloak|system|bundled|custom>  浏览器内核（默认 cloak）',
      '  --executable <绝对路径>                   自定义浏览器可执行文件（配合 --browser custom）',
      '  --isolated                               多 Agent 并行隔离模式（推荐；退出自动回收会话目录）',
      '  --headless                               无头模式运行浏览器',
      '  --root <目录>                            工具文件读写边界（默认当前工作目录）',
      '  --data-dir <目录>                        运行时数据目录（默认系统配置目录）',
      '  --kernel-dir <目录>                      内核共享目录（默认与 --data-dir 相同）',
      '',
      '示例:',
      '  wdh mcp --browser system --isolated',
      '  wdh mcp --browser cloak --isolated --headless',
    ].join('\n');
  }
  if (topic === 'kernel') {
    return [
      `WebDecryptHub ${version} — 浏览器内核管理`,
      '',
      '用法:',
      '  wdh kernel status [--json] [--kernel-dir <目录>]',
      '  wdh kernel install <cloak|bundled> [--tag <版本>] [--kernel-dir <目录>]',
      '  wdh kernel probe [--browser cloak|system|bundled|custom] [--executable <路径>] [--json]',
      '  wdh kernel remove bundled [--kernel-dir <目录>]',
      '',
      '说明:',
      '  内核与 WDH 源码分离下载；CloakBrowser 校验 Ed25519 签名与 SHA-256。',
    ].join('\n');
  }
  if (topic === 'update') {
    return [
      `WebDecryptHub ${version} — 检查或下载官方更新`,
      '',
      '用法:',
      '  wdh update [--check] [--json] [--include-prerelease]',
      '  wdh update --apply --to <目标目录> [--tag <版本>] [--json]',
      '',
      '说明:',
      '  默认查询 decrypthub/WebDecryptHub 官方 GitHub Release（含限流网页备用通道），',
      '  自动匹配当前平台包 wdh-<版本>-<平台>-<架构>.zip 并校验 SHA-256。',
    ].join('\n');
  }
  if (topic === 'mcp-config') {
    return [
      `WebDecryptHub ${version} — 生成 AI Agent MCP 接入配置`,
      '',
      '用法:',
      '  wdh mcp-config [--client generic|claude|codex|cursor] [--browser system|cloak|bundled|custom]',
      '                 [--isolated] [--headless] [--root <目录>] [--data-dir <目录>] [--json]',
      '',
      '示例:',
      '  wdh mcp-config --client claude --isolated',
      '  wdh mcp-config --client codex --browser system --isolated',
    ].join('\n');
  }
  return [
    `WebDecryptHub ${version} — 面向 AI Agent 的浏览器取证与逆向分析 MCP / CLI`,
    '',
    '用法:',
    '  wdh mcp [选项]                      启动 stdio MCP 服务（接入任意 AI Agent）',
    '  wdh mcp-config [选项]               生成 Claude / Codex / Cursor / 通用 MCP 配置',
    '  wdh doctor [--check-update] [--json] 诊断环境、内核与运行目录',
    '  wdh status [--json] [--browser ...] 离线查看内核与组件状态（不启动浏览器）',
    '  wdh tools [--json] [--group ...]    离线列出 MCP 工具与参数 Schema',
    '  wdh kernel <status|install|probe|remove>  管理 CloakBrowser / Chromium 内核',
    '  wdh update [--check|--apply]        检查官方更新或校验安装新版本组件包',
    '  wdh version                         显示当前版本号',
    '',
    '常用示例:',
    '  wdh doctor',
    '  wdh mcp-config --isolated',
    '  wdh mcp --browser system --isolated',
    '  wdh kernel install cloak',
    '  wdh update --check',
    '',
    '查看子命令详情: wdh <子命令> --help',
    '内核二进制与 WDH 独立分发，遵循各自官方源与许可条款。',
  ].join('\n');
}
