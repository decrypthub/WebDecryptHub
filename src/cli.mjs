#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { WebRuntime, API_VERSION, VERSION, describeTools } from './service.mjs';
import { listDebuggerTools } from './mcp.mjs';
import { ensurePatchrightResources } from './runtime.mjs';
import { parseCliArgs, CLI_FLAGS, formatHelp } from './cli-args.mjs';
import { checkForUpdate, applyComponentUpdate, detectInstallMode, readCachedUpdate } from './update.mjs';
import { buildMcpConfig, formatMcpConfig } from './mcp-config.mjs';
import * as kernels from './kernels.mjs';
import * as chrome from './chrome.mjs';

const CLI_FILE = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(CLI_FILE), '..');

function defaultDataDir() {
  return path.join(
    process.env.APPDATA || process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
    'WebDecryptHubRuntime',
  );
}

async function main() {
  const { positionals, values } = parseCliArgs(process.argv.slice(2), { flags: CLI_FLAGS });
  const command = positionals[0] || (values.version ? 'version' : 'help');

  if (values.help || command === 'help') {
    const topic = command === 'help' ? positionals[1] || '' : command;
    console.log(formatHelp(VERSION, topic));
    return;
  }

  if (command === 'version') {
    console.log(values.json ? JSON.stringify({ version: VERSION, apiVersion: API_VERSION }) : 'WebDecryptHub ' + VERSION);
    return;
  }

  const dataDir = path.resolve(values['data-dir'] || defaultDataDir());
  const kernelDir = path.resolve(values['kernel-dir'] || dataDir);

  if (command === 'kernel') {
    const action = positionals[1] || 'status';
    if (action === 'status') {
      const system = chrome.findChrome(null);
      const cloak = kernels.installedKernel(kernelDir, 'cloak');
      const bundled = chrome.bundledInfo(kernelDir);
      const payload = {
        kernelDir,
        cloak,
        bundled,
        system,
      };
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    if (action === 'install') {
      const kind = positionals[2] || 'cloak';
      if (!['cloak', 'bundled'].includes(kind)) throw Error('请选择 cloak 或 bundled：wdh kernel install cloak|bundled');
      fs.mkdirSync(kernelDir, { recursive: true });
      if (kind === 'cloak')
        console.error(
          'CloakBrowser binary terms: https://github.com/CloakHQ/cloakbrowser/blob/main/BINARY-LICENSE.md',
        );
      const result =
        kind === 'bundled'
          ? await chrome.downloadCft(kernelDir, (p) => console.error(JSON.stringify(p)))
          : await kernels.downloadGithub(
              kernelDir,
              { repository: 'CloakHQ/cloakbrowser', tag: values.tag || '' },
              (p) => console.error(JSON.stringify(p)),
            );
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    if (action === 'probe') {
      const browser = values.browser || 'cloak';
      const resolved = chrome.resolveKernel(kernelDir, {
        kernel: browser,
        chromePath: values.executable || '',
      })[0];
      if (!resolved) {
        const err = {
          ok: false,
          browser,
          error:
            browser === 'cloak'
              ? 'CloakBrowser 尚未安装。运行 wdh kernel install cloak，或改用 --browser system。'
              : '未找到所选浏览器内核，请检查系统浏览器或 --executable 路径。',
        };
        console.log(JSON.stringify(err, null, 2));
        process.exitCode = 1;
        return;
      }
      fs.mkdirSync(dataDir, { recursive: true });
      const report = await kernels.probeKernel(dataDir, resolved.path);
      console.log(JSON.stringify({ browser, source: resolved.source, ...report }, null, 2));
      if (!report.ok) process.exitCode = 1;
      return;
    }
    if (action === 'remove') {
      const kind = positionals[2] || '';
      if (kind !== 'bundled') throw Error('目前仅支持移除 bundled（Chrome for Testing）：wdh kernel remove bundled');
      chrome.deleteBundled(kernelDir);
      console.log(JSON.stringify({ removed: 'bundled', kernelDir }, null, 2));
      return;
    }
    throw Error(`未知 kernel 子命令："${action}"。可用：status | install | probe | remove`);
  }

  if (command === 'status') {
    const browser = values.browser || 'cloak';
    const system = chrome.findChrome(null);
    const cloak = kernels.installedKernel(kernelDir, 'cloak');
    const bundled = chrome.bundledInfo(kernelDir);
    const available =
      chrome.resolveKernel(kernelDir, { kernel: browser, chromePath: values.executable || '' }).length > 0;
    console.log(
      JSON.stringify(
        {
          schemaVersion: 1,
          component: 'wdh',
          version: VERSION,
          checkedAt: new Date().toISOString(),
          connections: [],
          targets: [],
          browser: {
            available,
            state: 'not-observed',
            system,
            cloak,
            ...(bundled ? { bundled } : {}),
          },
        },
        null,
        2,
      ),
    );
    return;
  }

  if (command === 'tools') {
    const group = values.group || '';
    const debuggerTools = group === 'debugger' ? await listDebuggerTools() : [];
    console.log(JSON.stringify({ tools: describeTools(debuggerTools) }, null, 2));
    return;
  }

  if (command === 'mcp-config') {
    const cloak = kernels.installedKernel(kernelDir, 'cloak');
    const explicitBrowser = values.browser || '';
    const browser = explicitBrowser || (cloak ? 'cloak' : 'system');
    const autoSelectedReason = explicitBrowser
      ? ''
      : cloak
        ? `已检测到本机 CloakBrowser（${cloak.version}），自动选择 --browser cloak`
        : '本机未安装 CloakBrowser，自动选择 --browser system（如需反检测内核可先运行 wdh kernel install cloak）';
    const isolated = values.isolated !== undefined ? values.isolated : !values['data-dir'];
    const config = buildMcpConfig({
      cliEntry: CLI_FILE,
      nodePath: 'node',
      browser,
      executable: values.executable || '',
      isolated,
      headless: Boolean(values.headless),
      root: values.root || '',
      dataDir: values['data-dir'] || '',
      kernelDir: values['kernel-dir'] || '',
      client: values.client || 'generic',
    });
    if (values.json) {
      console.log(JSON.stringify(config, null, 2));
    } else {
      console.log(formatMcpConfig(config, { autoSelectedReason }));
    }
    return;
  }

  if (command === 'update') {
    if (values.apply) {
      const result = await applyComponentUpdate({
        currentVersion: VERSION,
        rootDir: ROOT_DIR,
        targetDir: values.to || '',
        tag: values.tag || '',
        includePrerelease: Boolean(values['include-prerelease']),
        onProgress: (p) => console.error(JSON.stringify(p)),
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    const result = await checkForUpdate({
      currentVersion: VERSION,
      rootDir: ROOT_DIR,
      dataDir,
      tag: values.tag || '',
      includePrerelease: Boolean(values['include-prerelease']),
    });
    if (values.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    if (result.updateAvailable) {
      console.log(`发现新版本：v${result.latestVersion}（当前 v${result.currentVersion}，安装形态：${result.installMode}）`);
      console.log(`发布页：${result.releaseUrl}`);
      if (result.asset) {
        const sizeNote = result.asset.size > 0 ? `（${(result.asset.size / 1048576).toFixed(1)} MB）` : '';
        console.log(`当前平台包：${result.asset.name}${sizeNote}`);
      }
      if (result.hint) console.log(`更新方式：${result.hint}`);
    } else if (result.latestVersion) {
      console.log(`已是最新版本：v${result.currentVersion}（线上最新 v${result.latestVersion}）`);
    } else {
      console.log(`当前版本：v${result.currentVersion}（未在官方 Release 中找到可用版本）`);
    }
    return;
  }

  if (command === 'doctor') {
    let update = readCachedUpdate(dataDir);
    if (values['check-update']) {
      try {
        update = await checkForUpdate({ currentVersion: VERSION, rootDir: ROOT_DIR, dataDir });
      } catch (e) {
        update = { error: e.message };
      }
    }
    console.log(
      JSON.stringify(
        {
          version: VERSION,
          apiVersion: API_VERSION,
          node: process.version,
          installMode: detectInstallMode(ROOT_DIR),
          kernelDir,
          system: chrome.findChrome(null),
          cloak: kernels.installedKernel(kernelDir, 'cloak'),
          bundled: chrome.bundledInfo(kernelDir),
          ...(update ? { update } : {}),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (command === 'mcp') {
    fs.mkdirSync(dataDir, { recursive: true });
    await ensurePatchrightResources();
    const runtime = new WebRuntime({
      root: values.root || process.cwd(),
      dataDir,
      kernelDir,
      desktop: Boolean(values.desktop),
      isolatedSession: Boolean(values.isolated),
      options: {
        kernel: values.browser || 'cloak',
        chromePath: values.executable || '',
        headless: Boolean(values.headless),
      },
    });
    const server = new Server(
      { name: 'WebDecryptHub', version: VERSION },
      { capabilities: { tools: { listChanged: true } } },
    );
    const transport = new StdioServerTransport();
    let subscribed = false;
    runtime.listeners.add((channel, payload) => {
      if (subscribed)
        server
          .notification({ method: 'notifications/wdh/event', params: { channel, payload } })
          .catch(() => {});
    });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: runtime.tools() }));
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      try {
        if (request.params.name === 'wdh_control') {
          if (!runtime.desktop) throw Error('Owning desktop only');
          const { action, args } = request.params.arguments || {};
          if (action === 'hello') subscribed = true;
          const result = await runtime.control(action, args);
          return { content: [{ type: 'text', text: JSON.stringify(result ?? null) }] };
        }
        const result = await runtime.call(
          request.params.name,
          request.params.arguments || {},
          request.params._meta?.['decrypthub/target'],
          extra.signal,
        );
        if (request.params.name === 'discover_tools')
          await server.notification({ method: 'notifications/tools/list_changed' });
        if (Array.isArray(result?.content)) return result;
        return {
          content: [
            {
              type: 'text',
              text: typeof result?.text === 'string' ? result.text : JSON.stringify(result ?? null),
            },
          ],
          isError: !!result?.isError,
        };
      } catch (error) {
        return { content: [{ type: 'text', text: error.message }], isError: true };
      }
    });
    await server.connect(transport);
    let closing = false;
    const close = async () => {
      if (closing) return;
      closing = true;
      await runtime.close().catch(() => {});
      await server.close().catch(() => {});
      process.exit(0);
    };
    process.stdin.on('end', close);
    process.stdin.on('close', close);
    process.on('SIGTERM', close);
    process.on('SIGINT', close);
    const parent = process.ppid,
      watch = setInterval(() => {
        try {
          process.kill(parent, 0);
        } catch (e) {
          if (e.code !== 'EPERM') close();
        }
      }, 3000);
    watch.unref();
    return;
  }

  throw Error(`未知子命令："${command}"。运行 wdh --help 查看全部命令。`);
}

main().catch((err) => {
  console.error('wdh 错误：' + (err?.message || String(err)));
  process.exit(1);
});
