// 独立 CLI 更新检查与校验安装：
// 查询 decrypthub/WebDecryptHub 官方 GitHub Releases（带 403/429 网页通道回落），
// 严格比较 SemVer，支持校验下载并原子部署到独立目录（组件安装形态）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { githubHeaders, releasesFromHtml } from './kernels.mjs';
import { atomicJson, resolveIn } from './paths.mjs';
import { extractZip } from './zip.mjs';

export const DEFAULT_REPOSITORY = 'decrypthub/WebDecryptHub';
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * 解析 SemVer（支持可选前缀 v 与预发布段），非法版本返回 null。
 */
export function parseSemver(raw) {
  const s = String(raw || '').trim().replace(/^v/i, '');
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(s);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split('.') : [],
    raw: s,
  };
}

/**
 * 比较两个 SemVer 字符串：a > b 返回 1，a < b 返回 -1，相等返回 0。
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return String(a).localeCompare(String(b));
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1;
  }
  if (!pa.prerelease.length && !pb.prerelease.length) return 0;
  if (!pa.prerelease.length) return 1;
  if (!pb.prerelease.length) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const ia = pa.prerelease[i];
    const ib = pb.prerelease[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    const na = /^\d+$/.test(ia) ? Number(ia) : null;
    const nb = /^\d+$/.test(ib) ? Number(ib) : null;
    if (na !== null && nb !== null) {
      if (na !== nb) return na > nb ? 1 : -1;
    } else if (na !== null) {
      return -1;
    } else if (nb !== null) {
      return 1;
    } else if (ia !== ib) {
      return ia > ib ? 1 : -1;
    }
  }
  return 0;
}

/**
 * 识别当前 WDH 的安装形态：git 源码仓 / 官方组件包 / npm 包。
 */
export function detectInstallMode(rootDir) {
  try {
    if (fs.existsSync(path.join(rootDir, '.git'))) return 'git';
  } catch {}
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'component.json'), 'utf8'));
    if (Array.isArray(manifest?.files) && manifest.files.length > 0) return 'component';
  } catch {}
  if (rootDir.includes(`${path.sep}node_modules${path.sep}`)) return 'npm';
  return 'source';
}

export function expectedAssetName(version, platform = process.platform, arch = process.arch) {
  const clean = String(version).replace(/^v/i, '');
  return `wdh-${clean}-${platform}-${arch}.zip`;
}

/**
 * 从 GitHub Releases 列表中选出最新（按 SemVer 降序）且符合预发布策略的版本，并匹配当前平台组件包。
 */
export function selectWdhRelease(
  releases,
  {
    platform = process.platform,
    arch = process.arch,
    includePrerelease = false,
    tag = '',
    repository = DEFAULT_REPOSITORY,
  } = {},
) {
  const list = Array.isArray(releases) ? releases : [];
  const candidates = [];
  for (const r of list) {
    if (!r || r.draft) continue;
    const tagName = String(r.tag_name || '').trim();
    if (!tagName) continue;
    if (tag && tagName !== tag && tagName !== `v${tag.replace(/^v/i, '')}`) continue;
    // 只看 vX.Y.Z（过滤旧版桌面端 1.x 标签：WDH 独立组件从 0.x / 含 wdh-*.zip 资产发布）
    const semver = parseSemver(tagName);
    if (!semver) continue;
    const isPre = Boolean(r.prerelease) || semver.prerelease.length > 0;
    if (!tag && !includePrerelease && isPre) continue;
    const assets = Array.isArray(r.assets) ? r.assets : [];
    const wantZip = expectedAssetName(semver.raw, platform, arch);
    const hasWdhZip = assets.some(a => /^wdh-\d+\.\d+\.\d+.*\.zip$/i.test(String(a?.name || '')));
    if (!hasWdhZip) continue;
    const asset = assets.find(a => String(a?.name || '') === wantZip) || null;
    const shaAsset = asset ? assets.find(a => String(a?.name || '') === `${wantZip}.sha256`) || null : null;
    const digest = String(asset?.digest || '');
    const sha256 = /^sha256:[a-f0-9]{64}$/i.test(digest) ? digest.slice(7).toLowerCase() : '';
    const url = asset ? String(asset.browser_download_url || '') : '';
    const trustedPrefix = `https://github.com/${repository}/releases/download/`.toLowerCase();
    const safeAsset = asset && url.toLowerCase().startsWith(trustedPrefix)
      ? {
          name: asset.name,
          size: Number(asset.size) || 0,
          url,
          sha256,
          sha256Url: shaAsset && String(shaAsset.browser_download_url || '').toLowerCase().startsWith(trustedPrefix)
            ? String(shaAsset.browser_download_url)
            : '',
        }
      : null;
    candidates.push({
      tag: tagName,
      version: semver.raw,
      prerelease: isPre,
      publishedAt: r.published_at || null,
      releaseUrl: r.html_url || `https://github.com/${repository}/releases/tag/${encodeURIComponent(tagName)}`,
      asset: safeAsset,
    });
  }
  candidates.sort((a, b) => compareSemver(b.version, a.version));
  return candidates[0] || null;
}

async function fetchJsonOrText(url, fetcher, { api = true, timeoutMs = 15000 } = {}) {
  const res = await fetcher(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: githubHeaders(process.env, { api }),
  });
  if (!res.ok) {
    const err = new Error(`GitHub HTTP ${res.status}: ${url}`);
    err.status = res.status;
    throw err;
  }
  return await res.text();
}

export async function fetchWdhReleases({
  repository = DEFAULT_REPOSITORY,
  tag = '',
  fetcher = fetch,
} = {}) {
  const apiBase = `https://api.github.com/repos/${repository}/releases`;
  const endpoint = tag ? `${apiBase}/tags/${encodeURIComponent(tag)}` : `${apiBase}?per_page=30`;
  try {
    const raw = await fetchJsonOrText(endpoint, fetcher, { api: true });
    const parsed = JSON.parse(raw);
    return { source: 'github-api', releases: Array.isArray(parsed) ? parsed : [parsed] };
  } catch (e) {
    if (e.status !== 403 && e.status !== 429) throw e;
    const releases = await releasesFromHtml(repository, fetcher, { tag: tag || undefined, pages: 2, want: 10 });
    return { source: 'github-html', releases };
  }
}

export function upgradeHint(installMode, latest) {
  if (installMode === 'git') {
    return 'git pull --ff-only && npm ci --ignore-scripts';
  }
  if (installMode === 'npm') {
    return 'npm install -g @decrypthub/wdh@latest';
  }
  if (latest?.asset) {
    return `wdh update --apply --to <目标目录>（或手动下载 ${latest.asset.url}）`;
  }
  return latest?.releaseUrl ? `请前往 ${latest.releaseUrl} 下载对应平台包` : '请检查 GitHub Releases';
}

export function readCachedUpdate(dataDir) {
  try {
    const file = path.join(dataDir, 'update-check.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || typeof data.checkedAt !== 'string') return null;
    if (Date.now() - Date.parse(data.checkedAt) > CACHE_TTL_MS) return null;
    return data;
  } catch {
    return null;
  }
}

export async function checkForUpdate({
  currentVersion,
  rootDir,
  dataDir = '',
  repository = DEFAULT_REPOSITORY,
  platform = process.platform,
  arch = process.arch,
  includePrerelease = false,
  tag = '',
  fetcher = fetch,
} = {}) {
  const installMode = detectInstallMode(rootDir);
  const { source, releases } = await fetchWdhReleases({ repository, tag, fetcher });
  const latest = selectWdhRelease(releases, { platform, arch, includePrerelease, tag, repository });
  const updateAvailable = latest ? compareSemver(latest.version, currentVersion) > 0 : false;
  const result = {
    currentVersion,
    latestVersion: latest?.version || null,
    tag: latest?.tag || null,
    updateAvailable,
    installMode,
    platform,
    arch,
    source,
    releaseUrl: latest?.releaseUrl || `https://github.com/${repository}/releases`,
    asset: latest?.asset || null,
    hint: updateAvailable ? upgradeHint(installMode, latest) : null,
    checkedAt: new Date().toISOString(),
  };
  if (dataDir) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      atomicJson(path.join(dataDir, 'update-check.json'), result);
    } catch {}
  }
  return result;
}

/**
 * 下载并逐文件校验官方 WDH 组件包，原子部署到目标目录。
 * 绝不覆盖含 .git 的开发源码目录。
 */
export async function applyComponentUpdate({
  currentVersion,
  rootDir,
  targetDir,
  repository = DEFAULT_REPOSITORY,
  platform = process.platform,
  arch = process.arch,
  includePrerelease = false,
  tag = '',
  fetcher = fetch,
  onProgress = () => {},
} = {}) {
  if (!targetDir) throw new Error('使用 --apply 时必须通过 --to <目标目录> 指定安装目录');
  const destination = path.resolve(targetDir);
  if (fs.existsSync(path.join(destination, '.git'))) {
    throw new Error(`目标目录包含 .git 源码仓，拒绝覆盖：${destination}。源码目录请用 git pull --ff-only 更新。`);
  }
  const check = await checkForUpdate({
    currentVersion,
    rootDir,
    repository,
    platform,
    arch,
    includePrerelease,
    tag,
    fetcher,
  });
  if (!check.latestVersion || !check.asset) {
    throw new Error(`未找到匹配当前平台（${platform}-${arch}）的官方组件包。请查看 ${check.releaseUrl}`);
  }
  let expectedSha = check.asset.sha256;
  if (!expectedSha && check.asset.sha256Url) {
    const raw = await fetchJsonOrText(check.asset.sha256Url, fetcher, { api: false });
    const token = raw.trim().split(/\s+/)[0]?.toLowerCase() || '';
    if (/^[a-f0-9]{64}$/.test(token)) expectedSha = token;
  }
  if (!expectedSha) {
    throw new Error(`发行资产 ${check.asset.name} 缺少 SHA-256 校验值，拒绝安装`);
  }

  const parent = path.dirname(destination);
  fs.mkdirSync(parent, { recursive: true });
  const stage = fs.mkdtempSync(path.join(parent, '.wdh-update-'));
  const archive = path.join(stage, 'component.zip');
  const unpack = path.join(stage, 'package');
  fs.mkdirSync(unpack, { recursive: true });
  try {
    onProgress({ phase: 'download', version: check.latestVersion, got: 0, total: check.asset.size });
    const res = await fetcher(check.asset.url, {
      signal: AbortSignal.timeout(600_000),
      headers: { 'User-Agent': 'WebDecryptHub' },
    });
    if (!res.ok || !res.body) throw new Error(`下载组件包失败（HTTP ${res.status}）`);
    const hash = crypto.createHash('sha256');
    let got = 0;
    let last = 0;
    await pipeline(
      res.body,
      new Transform({
        transform(chunk, _, next) {
          got += chunk.length;
          if (got > MAX_ARCHIVE_BYTES) return next(new Error('组件包超过 256MB 大小限制'));
          hash.update(chunk);
          if (Date.now() - last > 250) {
            last = Date.now();
            onProgress({ phase: 'download', version: check.latestVersion, got, total: check.asset.size || got });
          }
          next(null, chunk);
        },
      }),
      fs.createWriteStream(archive, { flags: 'wx' }),
    );
    const actualSha = hash.digest('hex');
    if (actualSha !== expectedSha) {
      throw new Error(`组件包 SHA-256 校验失败：期望 ${expectedSha}，实际 ${actualSha}`);
    }
    onProgress({ phase: 'verify', version: check.latestVersion, got, total: got });
    await extractZip(archive, { dir: unpack });
    const manifest = JSON.parse(fs.readFileSync(path.join(unpack, 'component.json'), 'utf8'));
    if (manifest.id !== 'wdh' || manifest.version !== check.latestVersion) {
      throw new Error('解压后的 component.json 版本与发行标签不匹配');
    }
    if (manifest.platform !== platform || manifest.arch !== arch) {
      throw new Error(`组件包平台不匹配：包为 ${manifest.platform}-${manifest.arch}，本机为 ${platform}-${arch}`);
    }
    if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
      throw new Error('component.json 缺少逐文件校验清单');
    }
    for (const entry of manifest.files) {
      const full = resolveIn(unpack, entry.path);
      const buf = fs.readFileSync(full);
      const digest = crypto.createHash('sha256').update(buf).digest('hex');
      if (buf.length !== entry.size || digest !== entry.sha256) {
        throw new Error(`组件文件校验失败：${entry.path}`);
      }
    }
    const backup = fs.existsSync(destination) ? `${destination}.bak-${Date.now()}` : null;
    if (backup) fs.renameSync(destination, backup);
    try {
      fs.renameSync(unpack, destination);
    } catch (e) {
      if (backup && !fs.existsSync(destination)) {
        try { fs.renameSync(backup, destination); } catch {}
      }
      throw e;
    }
    if (backup) fs.rmSync(backup, { recursive: true, force: true });
    onProgress({ phase: 'done', version: check.latestVersion, destination });
    return {
      ok: true,
      version: check.latestVersion,
      previousVersion: currentVersion,
      destination,
      entrypoint: path.join(destination, manifest.entrypoint),
      sha256: actualSha,
      verifiedFiles: manifest.files.length,
    };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
