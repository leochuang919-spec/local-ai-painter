// 驗證 catalog/models.json：每個模型都能從來源下載，且大小與 SHA-256 完全符合。
// 只在 GitHub Actions 執行（雲端開發環境無法連到 Hugging Face）。
// 用法：node scripts/verify-catalog.mjs [模型id ...]
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const catalog = JSON.parse(await readFile(new URL('../catalog/models.json', import.meta.url), 'utf8'));
const only = process.argv.slice(2);
const models = catalog.models.filter((m) => only.length === 0 || only.includes(m.id));
let failed = 0;

for (const m of models) {
  const started = Date.now();
  const res = await fetch(m.url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    console.error(`::error::${m.id}：下載失敗 HTTP ${res.status}`);
    failed++;
    continue;
  }
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of res.body) {
    hash.update(chunk);
    size += chunk.length;
  }
  const sha = hash.digest('hex');
  const secs = ((Date.now() - started) / 1000).toFixed(0);
  const okSize = size === m.sizeBytes;
  const okSha = sha === m.sha256;
  console.log(`${m.id}: size=${size}${okSize ? ' ✓' : ` ✗（預期 ${m.sizeBytes}）`} sha256=${sha}${okSha ? ' ✓' : ` ✗（預期 ${m.sha256}）`} ${secs}s`);
  if (!okSize || !okSha) {
    console.error(`::error::${m.id}：大小或 SHA-256 與 catalog 不符`);
    failed++;
  }
}

if (failed) process.exit(1);
console.log(`全部 ${models.length} 個模型驗證通過`);
