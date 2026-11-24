import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { acquireProfileLock } from '../src/browser.mjs';
import { pruneDeadSessions } from '../src/service.mjs';
import { findChrome } from '../src/chrome.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

test('acquireProfileLock: 拒绝活进程争用并在死进程残留时自动接管', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wdh-lock-'));
  try {
    const releaseFirst = acquireProfileLock(dir, { isAlive: () => true });
    assert.throws(
      () => acquireProfileLock(dir, { isAlive: () => true }),
      /正在被另一个 WDH 进程.*--isolated/,
    );
    releaseFirst();

    // 模拟上次异常退出留下的死锁文件
    fs.writeFileSync(
      path.join(dir, '.wdh-lock.json'),
      JSON.stringify({ pid: 999999, execPath: process.execPath, token: 'stale', startedAt: 1 }),
    );
    const releaseRecovered = acquireProfileLock(dir, { isAlive: () => false });
    // 旧释放函数重复调用不得误删新持有者的锁
    releaseFirst();
    assert.ok(fs.existsSync(path.join(dir, '.wdh-lock.json')));
    releaseRecovered();
    assert.equal(fs.existsSync(path.join(dir, '.wdh-lock.json')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pruneDeadSessions: 回收已退出进程的孤儿目录并保留活跃或新建目录', () => {
  const sessionsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wdh-sessions-'));
  try {
    const deadDir = path.join(sessionsRoot, 'agent-101-dead');
    const liveDir = path.join(sessionsRoot, 'agent-102-live');
    const freshDir = path.join(sessionsRoot, 'agent-103-fresh');
    fs.mkdirSync(deadDir, { recursive: true });
    fs.mkdirSync(liveDir, { recursive: true });
    fs.mkdirSync(freshDir, { recursive: true });
    fs.writeFileSync(path.join(deadDir, '.wdh-owner.json'), JSON.stringify({ pid: 101 }));
    fs.writeFileSync(path.join(liveDir, '.wdh-owner.json'), JSON.stringify({ pid: 102 }));

    pruneDeadSessions(sessionsRoot, { isAlive: (owner) => owner.pid === 102 });

    assert.equal(fs.existsSync(deadDir), false, '已退出进程的会话目录应被清理');
    assert.equal(fs.existsSync(liveDir), true, '活跃进程的会话目录必须保留');
    assert.equal(fs.existsSync(freshDir), true, '刚创建尚未写完元数据的目录必须保留');
  } finally {
    fs.rmSync(sessionsRoot, { recursive: true, force: true });
  }
});

test(
  '多 Agent 并发 E2E：共用同一份 data-dir 配置时，--isolated 完全隔离且未加 --isolated 不破坏在线浏览器',
  { timeout: 120000 },
  async (t) => {
    const customExe = process.env.WDH_TEST_EXECUTABLE || '';
    const systemExe = findChrome(null)[0]?.path || '';
    if (!customExe && !systemExe) {
      t.skip('本机未检测到可用 Chrome/Edge，跳过真实浏览器多 Agent 并发测试');
      return;
    }

    const tempBase = path.join(repoRoot, '.tmp');
    fs.mkdirSync(tempBase, { recursive: true });
    const fixture = fs.mkdtempSync(path.join(tempBase, 'multi-agent-'));
    const sharedDataDir = path.join(fixture, 'shared-wdh-data');
    const workA = path.join(fixture, 'agent-a-work');
    const workB = path.join(fixture, 'agent-b-work');
    fs.mkdirSync(workA, { recursive: true });
    fs.mkdirSync(workB, { recursive: true });

    const server = http.createServer((req, res) => {
      if (req.url === '/site-a') {
        res.setHeader('Set-Cookie', 'agent_tag=alpha; Path=/');
        res.setHeader('Content-Type', 'text/html');
        return res.end('<h1>Agent Alpha Site</h1><script>fetch("/api/alpha");</script>');
      }
      if (req.url === '/site-b') {
        res.setHeader('Set-Cookie', 'agent_tag=beta; Path=/');
        res.setHeader('Content-Type', 'text/html');
        return res.end('<h1>Agent Beta Site</h1><script>fetch("/api/beta");</script>');
      }
      if (req.url?.startsWith('/api/')) {
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ route: req.url }));
      }
      res.setHeader('Content-Type', 'text/html');
      res.end('<h1>Fallback</h1>');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;

    const clients = [];
    const spawnAgent = async ({ name, cwd, isolated }) => {
      const args = [
        path.join(repoRoot, 'src/cli.mjs'),
        'mcp',
        '--headless',
        '--browser',
        customExe ? 'custom' : 'system',
        ...(customExe ? ['--executable', customExe] : []),
        '--data-dir',
        sharedDataDir,
        ...(isolated ? ['--isolated'] : []),
      ];
      const transport = new StdioClientTransport({
        command: process.execPath,
        args,
        cwd,
        stderr: 'pipe',
      });
      let stderr = '';
      transport.stderr?.on('data', (d) => { stderr += String(d); });
      const client = new Client({ name, version: '1' });
      await client.connect(transport);
      const entry = { client, transport, getStderr: () => stderr };
      clients.push(entry);
      return entry;
    };

    t.after(async () => {
      await Promise.allSettled(clients.map((c) => c.client.close()));
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await delay(300);
      fs.rmSync(fixture, { recursive: true, force: true });
    });

    const callText = async (agent, name, args = {}) => {
      const res = await agent.client.callTool({ name, arguments: args }, undefined, { timeout: 90000 });
      const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      assert.equal(!!res.isError, false, `${name} 失败: ${text}\n${agent.getStderr()}`);
      return text;
    };

    // 1. 两个带 --isolated 的 Agent 共用同一个 --data-dir 并发跑不同站点
    const [agentA, agentB] = await Promise.all([
      spawnAgent({ name: 'agent-a', cwd: workA, isolated: true }),
      spawnAgent({ name: 'agent-b', cwd: workB, isolated: true }),
    ]);

    await Promise.all([
      callText(agentA, 'browser_open', { url: origin + '/site-a' }),
      callText(agentB, 'browser_open', { url: origin + '/site-b' }),
    ]);

    const [snapA, snapB, cookiesA, cookiesB] = await Promise.all([
      callText(agentA, 'browser_snapshot'),
      callText(agentB, 'browser_snapshot'),
      callText(agentA, 'get_cookies'),
      callText(agentB, 'get_cookies'),
    ]);
    assert.match(snapA, /Agent Alpha Site/);
    assert.match(snapB, /Agent Beta Site/);
    assert.match(cookiesA, /agent_tag=alpha/);
    assert.doesNotMatch(cookiesA, /beta/);
    assert.match(cookiesB, /agent_tag=beta/);
    assert.doesNotMatch(cookiesB, /alpha/);

    // 并发启用调试器并求值，验证调试子进程与文件边界互不干扰
    await Promise.all([
      callText(agentA, 'discover_tools', { group: 'debugger' }),
      callText(agentB, 'discover_tools', { group: 'debugger' }),
    ]);
    const [evalA, evalB] = await Promise.all([
      callText(agentA, 'evaluate_script', { function: '() => document.querySelector("h1").textContent', confirm: true }),
      callText(agentB, 'evaluate_script', { function: '() => document.querySelector("h1").textContent', confirm: true }),
    ]);
    assert.match(evalA, /Agent Alpha Site/);
    assert.match(evalB, /Agent Beta Site/);

    // 关闭两个隔离 Agent 后，sessions/ 下的会话目录应被自动清理
    await Promise.all([agentA.client.close(), agentB.client.close()]);
    const sessionsDir = path.join(sharedDataDir, 'sessions');
    for (let i = 0; i < 30; i++) {
      const left = fs.existsSync(sessionsDir) ? fs.readdirSync(sessionsDir) : [];
      if (left.length === 0) break;
      await delay(150);
    }
    assert.deepEqual(
      fs.existsSync(sessionsDir) ? fs.readdirSync(sessionsDir) : [],
      [],
      '隔离会话关闭后应自动回收临时目录',
    );

    // 2. 未加 --isolated 时，第二个共用同一持久化目录的进程必须显式报错且不破坏第一个浏览器
    const persistent1 = await spawnAgent({ name: 'persistent-1', cwd: workA, isolated: false });
    const persistent2 = await spawnAgent({ name: 'persistent-2', cwd: workB, isolated: false });

    await callText(persistent1, 'browser_open', { url: origin + '/site-a' });
    const activePortFile = path.join(sharedDataDir, 'profile', 'DevToolsActivePort');
    assert.equal(fs.existsSync(activePortFile), true);

    const conflict = await persistent2.client.callTool(
      { name: 'browser_open', arguments: { url: origin + '/site-b' } },
      undefined,
      { timeout: 30000 },
    );
    assert.equal(conflict.isError, true);
    assert.match(conflict.content[0]?.text || '', /--isolated/);

    // 第一个持久化实例的端口文件与活动页面完好无损
    assert.equal(fs.existsSync(activePortFile), true, '冲突拦截不得误删在线实例的 DevToolsActivePort');
    assert.match(await callText(persistent1, 'browser_snapshot'), /Agent Alpha Site/);
  },
);
