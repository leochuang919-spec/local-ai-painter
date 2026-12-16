#!/usr/bin/env node
// 用法：node scripts/fetch-engine.mjs <asset-key> <目的資料夾>
// 依 engines/sdcpp.json 下載鎖定版本的 stable-diffusion.cpp 執行檔並驗證 SHA-256。
import { execFileSync } from 'node:child_process';
import { readFile, rm, mkdir, readdir, chmod } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { download, requirePinned } from './lib.mjs';

const [key, destArg] = process.argv.slice(2);
if (!key || !destArg) {
  console.error('用法：node scripts/fetch-engine.mjs <asset-key> <目的資料夾>');
  process.exit(2);
}
const lock = JSON.parse(await readFile(new URL('../engines/sdcpp.json', import.meta.url), 'utf8'));
const spec = lock.assets[key];
if (!spec) throw new Error(`engines/sdcpp.json 沒有 ${key}`);
requirePinned(`引擎 ${key}`, spec.sha256);

const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
const headers = { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
const rel = await fetch(`https://api.github.com/repos/${lock.repo}/releases/tags/${lock.tag}`, { headers });
if (!rel.ok) throw new Error(`找不到版本 ${lock.tag}：HTTP ${rel.status}`);
const { assets } = await rel.json();
const re = new RegExp(spec.match);
const asset = assets.find((a) => re.test(a.name));
if (!asset) throw new Error(`版本 ${lock.tag} 沒有符合 ${spec.match} 的檔案。可用：\n${assets.map((a) => a.name).join('\n')}`);

const dest = resolve(destArg);
await rm(dest, { recursive: true, force: true });
await mkdir(dest, { recursive: true });
const zip = join(dest, asset.name);
await download(asset.browser_download_url, zip, { expectedSha256: spec.sha256 ?? undefined });

if (process.platform === 'win32') execFileSync('tar', ['-xf', zip, '-C', dest], { stdio: 'inherit' });
else execFileSync('unzip', ['-q', '-o', zip, '-d', dest], { stdio: 'inherit' });
await rm(zip);

const files = await readdir(dest);
if (!files.includes(spec.binary)) throw new Error(`解壓後找不到 ${spec.binary}：${files.join(', ')}`);
if (process.platform !== 'win32') await chmod(join(dest, spec.binary), 0o755);
console.log(`引擎已就緒：${join(dest, spec.binary)}（${lock.tag}）`);
