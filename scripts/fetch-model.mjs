#!/usr/bin/env node
// 用法：node scripts/fetch-model.mjs <模型 id> <models 資料夾>
// 依 catalog/models.json 下載模型並驗證 SHA-256。已存在且雜湊相符時略過。
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { download, requirePinned } from './lib.mjs';

const [id, dirArg] = process.argv.slice(2);
if (!id || !dirArg) {
  console.error('用法：node scripts/fetch-model.mjs <模型 id> <models 資料夾>');
  process.exit(2);
}
const catalog = JSON.parse(await readFile(new URL('../catalog/models.json', import.meta.url), 'utf8'));
const m = catalog.models.find((x) => x.id === id);
if (!m) throw new Error(`catalog/models.json 沒有模型 ${id}`);
requirePinned(`模型 ${id}`, m.sha256);

const dest = join(resolve(dirArg), m.category, m.file);
if (existsSync(dest) && m.sha256) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(dest)) hash.update(chunk);
  if (hash.digest('hex') === m.sha256) {
    console.log(`模型已存在且驗證通過：${dest}`);
    process.exit(0);
  }
}
await download(m.url, dest, { expectedSha256: m.sha256 ?? undefined });
console.log(`模型授權：${m.license}（${m.licenseUrl}）`);
