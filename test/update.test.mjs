import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import {
  parseSemver,
  compareSemver,
  selectWdhRelease,
  checkForUpdate,
  readCachedUpdate,
  applyComponentUpdate,
} from '../src/update.mjs';

test('parseSemver & compareSemver: 严格比较主次修订与预发布版本', () => {
  assert.equal(parseSemver('v0.3.0').raw, '0.3.0');
  assert.equal(parseSemver('wdh-v0.1.0-preview.1'), null);
  assert.equal(compareSemver('0.3.1', '0.3.0'), 1);
  assert.equal(compareSemver('0.10.0', '0.3.0'), 1);
  assert.equal(compareSemver('0.3.0', '0.3.0'), 0);
  assert.equal(compareSemver('0.3.0-rc.1', '0.3.0'), -1);
  assert.equal(compareSemver('0.3.0-rc.2', '0.3.0-rc.1'), 1);
});

test('selectWdhRelease: 过滤无 wdh 组件包的历史 1.x 标签与预发布，并校验下载地址前缀', () => {
  const digest = 'a'.repeat(64);
  const releases = [
    {
      tag_name: 'v1.3.1',
      draft: false,
      prerelease: false,
      assets: [{ name: 'WebDecryptHub-1.3.1-setup.exe', size: 100, browser_download_url: 'https://github.com/decrypthub/WebDecryptHub/releases/download/v1.3.1/WebDecryptHub-1.3.1-setup.exe' }],
    },
    {
      tag_name: 'v0.4.0-rc.1',
      draft: false,
      prerelease: true,
      assets: [{ name: 'wdh-0.4.0-rc.1-win32-x64.zip', size: 100, digest: `sha256:${digest}`, browser_download_url: 'https://github.com/decrypthub/WebDecryptHub/releases/download/v0.4.0-rc.1/wdh-0.4.0-rc.1-win32-x64.zip' }],
    },
    {
      tag_name: 'v0.3.0',
      draft: false,
      prerelease: false,
      assets: [
        { name: 'wdh-0.3.0-win32-x64.zip', size: 32000000, digest: `sha256:${digest}`, browser_download_url: 'https://github.com/decrypthub/WebDecryptHub/releases/download/v0.3.0/wdh-0.3.0-win32-x64.zip' },
        { name: 'wdh-0.3.0-darwin-arm64.zip', size: 32000000, digest: `sha256:${digest}`, browser_download_url: 'https://evil.example.com/wdh-0.3.0-darwin-arm64.zip' },
      ],
    },
  ];
  const win = selectWdhRelease(releases, { platform: 'win32', arch: 'x64' });
  assert.equal(win.version, '0.3.0');
  assert.equal(win.asset.name, 'wdh-0.3.0-win32-x64.zip');
  assert.equal(win.asset.sha256, digest);

  const pre = selectWdhRelease(releases, { platform: 'win32', arch: 'x64', includePrerelease: true });
  assert.equal(pre.version, '0.4.0-rc.1');

  const macUntrusted = selectWdhRelease(releases, { platform: 'darwin', arch: 'arm64' });
  assert.equal(macUntrusted.version, '0.3.0');
  assert.equal(macUntrusted.asset, null);
});

test('checkForUpdate: 403 限流自动切 HTML 备用通道，并写入 24h 缓存', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wdh-upd-check-'));
  try {
    const fetcher = async (url) => {
      if (url.startsWith('https://api.github.com/')) {
        return new Response('rate limited', { status: 403 });
      }
      if (url.includes('/releases?page=1')) {
        return new Response('<a href="/decrypthub/WebDecryptHub/releases/tag/v0.5.0">v0.5.0</a>', { status: 200 });
      }
      if (url.includes('/releases?page=2')) {
        return new Response('', { status: 200 });
      }
      if (url.includes('/expanded_assets/v0.5.0')) {
        return new Response(
          '<a href="/decrypthub/WebDecryptHub/releases/download/v0.5.0/wdh-0.5.0-linux-x64.zip">zip</a>' +
          '<a href="/decrypthub/WebDecryptHub/releases/download/v0.5.0/wdh-0.5.0-linux-x64.zip.sha256">sha</a>',
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    };
    const res = await checkForUpdate({
      currentVersion: '0.3.0',
      rootDir: dir,
      dataDir: dir,
      platform: 'linux',
      arch: 'x64',
      fetcher,
    });
    assert.equal(res.source, 'github-html');
    assert.equal(res.updateAvailable, true);
    assert.equal(res.latestVersion, '0.5.0');
    assert.equal(res.asset.name, 'wdh-0.5.0-linux-x64.zip');
    const cached = readCachedUpdate(dir);
    assert.equal(cached.latestVersion, '0.5.0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('applyComponentUpdate: 拒绝覆盖 .git 目录，校验 SHA-256 并原子安装组件包', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wdh-upd-apply-'));
  try {
    const gitTarget = path.join(root, 'repo');
    fs.mkdirSync(path.join(gitTarget, '.git'), { recursive: true });
    await assert.rejects(
      () => applyComponentUpdate({ currentVersion: '0.3.0', rootDir: root, targetDir: gitTarget }),
      /包含 \.git 源码仓/,
    );

    // 构造一个合法的组件 ZIP 包
    const srcPkg = path.join(root, 'build-src');
    fs.mkdirSync(path.join(srcPkg, 'src'), { recursive: true });
    const entryContent = Buffer.from('#!/usr/bin/env node\nconsole.log("ok");\n', 'utf8');
    fs.writeFileSync(path.join(srcPkg, 'src/cli.mjs'), entryContent);
    const entrySha = crypto.createHash('sha256').update(entryContent).digest('hex');
    const manifest = {
      manifestVersion: 1,
      id: 'wdh',
      version: '0.9.0',
      apiVersion: 1,
      entrypoint: 'src/cli.mjs',
      platform: process.platform,
      arch: process.arch,
      files: [{ path: 'src/cli.mjs', size: entryContent.length, sha256: entrySha }],
    };
    fs.writeFileSync(path.join(srcPkg, 'component.json'), JSON.stringify(manifest));

    const zipPath = path.join(root, 'pkg.zip');
    const py = process.platform === 'win32' ? 'python' : 'python3';
    execFileSync(py, [
      '-c',
      'import pathlib,sys,zipfile; r=pathlib.Path(sys.argv[1]); z=zipfile.ZipFile(sys.argv[2],"w"); [z.write(p,p.relative_to(r).as_posix()) for p in r.rglob("*") if p.is_file()]; z.close()',
      srcPkg,
      zipPath,
    ]);
    const zipBytes = fs.readFileSync(zipPath);
    const zipSha = crypto.createHash('sha256').update(zipBytes).digest('hex');
    const assetName = `wdh-0.9.0-${process.platform}-${process.arch}.zip`;
    const downloadUrl = `https://github.com/decrypthub/WebDecryptHub/releases/download/v0.9.0/${assetName}`;

    const fetcher = async (url) => {
      if (url.startsWith('https://api.github.com/')) {
        return new Response(
          JSON.stringify([
            {
              tag_name: 'v0.9.0',
              draft: false,
              prerelease: false,
              assets: [{ name: assetName, size: zipBytes.length, digest: `sha256:${zipSha}`, browser_download_url: downloadUrl }],
            },
          ]),
          { status: 200 },
        );
      }
      if (url === downloadUrl) {
        return { ok: true, status: 200, body: Readable.from([zipBytes]) };
      }
      return new Response('not found', { status: 404 });
    };

    const installTarget = path.join(root, 'installed-wdh');
    const result = await applyComponentUpdate({
      currentVersion: '0.3.0',
      rootDir: root,
      targetDir: installTarget,
      fetcher,
    });
    assert.equal(result.ok, true);
    assert.equal(result.version, '0.9.0');
    assert.equal(result.verifiedFiles, 1);
    assert.equal(fs.existsSync(path.join(installTarget, 'src/cli.mjs')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
