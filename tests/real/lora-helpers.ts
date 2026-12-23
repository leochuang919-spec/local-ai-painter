/** LoRA 真實出圖測試共用：固定種子畫一張小圖，並比較兩張圖差多少 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { expect } from 'vitest';
import { DEFAULT_PARAMS, type LoraSelection } from '@lap/engine-api';
import type { SdCppEngine } from '@lap/sdcpp-engine';

export async function draw(
  engine: SdCppEngine,
  modelId: string,
  name: string,
  prompt: string,
  loras: LoraSelection[],
): Promise<Buffer> {
  const result = await engine.generate({
    ...DEFAULT_PARAMS,
    modelId,
    prompt,
    seed: 42,
    steps: 4,
    width: 256,
    height: 256,
    loras,
  }).result;
  expect(result.error, JSON.stringify(result.error)).toBeUndefined();
  const buf = Buffer.from(result.images[0]!.dataUrl.split(',')[1]!, 'base64');
  const dir = process.env.OUTPUT_DIR ?? 'test-output';
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${name}.png`), buf);
  return PNG.sync.read(buf).data;
}

/** 平均每個顏色值差多少（0 到 255） */
export function difference(a: Buffer, b: Buffer): number {
  return a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0) / a.length;
}
