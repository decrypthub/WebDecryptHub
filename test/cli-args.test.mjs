import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseCliArgs, CLI_FLAGS } from '../src/cli-args.mjs';
import { buildMcpConfig, formatMcpConfig } from '../src/mcp-config.mjs';

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const runCli = (...args) =>
  execFileAsync(process.execPath, ['src/cli.mjs', ...args], {
    cwd: repoRoot,
    timeout: 15000,
    maxBuffer: 2 * 1024 * 1024,
  });

test('parseCliArgs: 支持 --key value、--key=value、短参数与布尔值', () => {
  const res = parseCliArgs(
    ['mcp', '--browser=system', '--root', '/tmp/work', '--isolated', '--headless=false', '-v'],
    { flags: CLI_FLAGS },
  );
  assert.deepEqual(res.positionals, ['mcp']);
  assert.equal(res.values.browser, 'system');
  assert.equal(res.values.root, '/tmp/work');
  assert.equal(res.values.isolated, true);
  assert.equal(res.values.headless, false);
  assert.equal(res.values.version, true);
});

test('parseCliArgs: 拒绝未知参数并给出拼写建议，拒绝缺值与非法枚举', () => {
  assert.throws(
    () => parseCliArgs(['mcp', '--brower', 'system'], { flags: CLI_FLAGS }),
    /未知参数 --brower.*--browser/,
  );
  assert.throws(
    () => parseCliArgs(['mcp', '--browser'], { flags: CLI_FLAGS }),
    /缺少取值/,
  );
  assert.throws(
    () => parseCliArgs(['mcp', '--browser', '--isolated'], { flags: CLI_FLAGS }),
    /缺少取值/,
  );
  assert.throws(
    () => parseCliArgs(['mcp', '--browser=safari'], { flags: CLI_FLAGS }),
    /取值无效.*cloak \| system \| bundled \| custom/,
  );
});

test('buildMcpConfig: 生成 generic / claude / codex 配置片段', () => {
  const cfg = buildMcpConfig({
    cliEntry: path.join(repoRoot, 'src/cli.mjs'),
    browser: 'system',
    isolated: true,
    headless: true,
    client: 'codex',
  });
  assert.equal(cfg.command, 'node');
  assert.ok(cfg.args.includes('--browser'));
  assert.ok(cfg.args.includes('system'));
  assert.ok(cfg.args.includes('--isolated'));
  assert.ok(cfg.args.includes('--headless'));
  assert.match(cfg.claudeCommand, /^claude mcp add --transport stdio wdh -- /);
  assert.match(cfg.codexCommand, /^codex mcp add wdh -- /);
  assert.match(cfg.codexToml, /\[mcp_servers\.wdh\]/);
  const rendered = formatMcpConfig(cfg);
  assert.match(rendered, /\[mcp_servers\.wdh\]/);
});

test('CLI 端到端: --help、--version、status --browser=system、mcp-config、kernel status 与错误退出', async () => {
  const help = await runCli('--help');
  assert.match(help.stdout, /wdh mcp-config/);
  assert.match(help.stdout, /wdh update/);

  const mcpHelp = await runCli('mcp', '--help');
  assert.match(mcpHelp.stdout, /--isolated/);

  const ver = await runCli('-v');
  assert.match(ver.stdout, /^WebDecryptHub \d+\.\d+\.\d+/);

  const status = JSON.parse((await runCli('status', '--browser=system', '--json')).stdout);
  assert.equal(status.schemaVersion, 1);
  assert.equal(status.component, 'wdh');

  const cfg = JSON.parse((await runCli('mcp-config', '--browser=system', '--isolated', '--json')).stdout);
  assert.equal(cfg.mcpServers.wdh.command, 'node');
  assert.ok(cfg.mcpServers.wdh.args.includes('system'));
  assert.ok(cfg.mcpServers.wdh.args.includes('--isolated'));

  const ks = JSON.parse((await runCli('kernel', 'status', '--json')).stdout);
  assert.ok(typeof ks.kernelDir === 'string');
  assert.ok(Array.isArray(ks.system));

  await assert.rejects(
    () => runCli('mcp', '--brower=system'),
    (err) => err.code === 1 && /--browser/.test(err.stderr),
  );
});
