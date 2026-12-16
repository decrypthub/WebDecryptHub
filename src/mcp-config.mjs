// 生成各 AI Agent 客户端即插即用的 WDH MCP 接入配置（纯离线、无副作用）。
import path from 'node:path';

function quoteArg(arg) {
  return /[\s"'`$&|;<>()]/.test(arg) ? `"${String(arg).replace(/"/g, '\\"')}"` : String(arg);
}

function tomlString(s) {
  return JSON.stringify(String(s));
}

/**
 * 构建 MCP 启动参数与多客户端配置片段。
 */
export function buildMcpConfig({
  cliEntry,
  nodePath = 'node',
  browser = 'system',
  executable = '',
  isolated = true,
  headless = false,
  root = '',
  dataDir = '',
  kernelDir = '',
  client = 'generic',
} = {}) {
  const entry = path.resolve(cliEntry);
  const args = [entry, 'mcp', '--browser', browser];
  if (executable) args.push('--executable', path.resolve(executable));
  if (isolated) args.push('--isolated');
  if (headless) args.push('--headless');
  if (root) args.push('--root', path.resolve(root));
  if (dataDir) args.push('--data-dir', path.resolve(dataDir));
  if (kernelDir) args.push('--kernel-dir', path.resolve(kernelDir));

  const mcpServers = {
    wdh: {
      command: nodePath,
      args,
    },
  };

  const claudeCommand = `claude mcp add --transport stdio wdh -- ${[nodePath, ...args].map(quoteArg).join(' ')}`;
  const codexCommand = `codex mcp add wdh -- ${[nodePath, ...args].map(quoteArg).join(' ')}`;
  const codexToml = [
    '[mcp_servers.wdh]',
    `command = ${tomlString(nodePath)}`,
    `args = [${args.map(tomlString).join(', ')}]`,
  ].join('\n');

  return {
    client,
    command: nodePath,
    args,
    mcpServers,
    claudeCommand,
    codexCommand,
    codexToml,
  };
}

export function formatMcpConfig(config, { autoSelectedReason = '' } = {}) {
  const lines = [];
  if (autoSelectedReason) lines.push(`# ${autoSelectedReason}`);
  const wrappedJson = JSON.stringify({ mcpServers: config.mcpServers }, null, 2);
  if (config.client === 'claude') {
    lines.push('# Claude Code 一键接入命令：');
    lines.push(config.claudeCommand);
    lines.push('');
    lines.push('# 或写入 .mcp.json：');
    lines.push(wrappedJson);
    return lines.join('\n');
  }
  if (config.client === 'codex') {
    lines.push('# Codex CLI 一键接入命令：');
    lines.push(config.codexCommand);
    lines.push('');
    lines.push('# 或写入 ~/.codex/config.toml：');
    lines.push(config.codexToml);
    return lines.join('\n');
  }
  lines.push(wrappedJson);
  return lines.join('\n');
}
