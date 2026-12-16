// 下載與驗證共用工具（只在 GitHub Actions 或開發環境使用）
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** 下載檔案並計算 SHA-256；expected 不符時刪除並丟出錯誤 */
export async function download(url, dest, { expectedSha256, headers = {} } = {}) {
  await mkdir(dirname(dest), { recursive: true });
  const res = await fetch(url, { headers, redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`下載失敗 HTTP ${res.status}: ${url}`);
  const hash = createHash('sha256');
  const tmp = `${dest}.part`;
  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => hash.update(chunk));
  await pipeline(body, createWriteStream(tmp));
  const actual = hash.digest('hex');
  if (expectedSha256 && actual !== expectedSha256) {
    throw new Error(`SHA-256 不符：${dest}\n  預期 ${expectedSha256}\n  實際 ${actual}`);
  }
  await rename(tmp, dest);
  const { size } = await stat(dest);
  console.log(`已下載 ${dest}（${(size / 1024 / 1024).toFixed(1)} MB）sha256=${actual}`);
  return actual;
}

export function requirePinned(name, sha256) {
  if (sha256) return;
  if (process.env.ALLOW_UNPINNED === '1') {
    console.warn(`::warning::${name} 尚未鎖定 SHA-256，請把下面印出的值寫回設定檔。`);
    return;
  }
  throw new Error(`${name} 尚未鎖定 SHA-256（可設 ALLOW_UNPINNED=1 取得實際值）`);
}
