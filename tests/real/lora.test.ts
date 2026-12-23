/**
 * LoRA 真實出圖測試：確認引擎真的有套用 LoRA，而不是默默忽略。
 * 測試用的 LoRA 由這裡產生（固定種子的隨機權重），不需下載；它只會讓畫面改變，沒有特定畫風。
 * 環境變數同 generate.test.ts，另外需要 MODELS_DIR（sd-server 的模型資料夾）。
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS, type LoraSelection } from '@lap/engine-api';
import { SdCppEngine } from '@lap/sdcpp-engine';

const url = process.env.SD_SERVER_URL;
const modelsDir = process.env.MODELS_DIR;

/** SD 1.5 的 UNet 中，每個注意力區塊的名稱與寬度 */
function sd15Blocks(): [string, number][] {
  const out: [string, number][] = [['mid_block_attentions_0', 1280]];
  [320, 640, 1280].forEach((w, b) => {
    for (let a = 0; a < 2; a++) out.push([`down_blocks_${b}_attentions_${a}`, w]);
  });
  [1280, 640, 320].forEach((w, b) => {
    for (let a = 0; a < 3; a++) out.push([`up_blocks_${b + 1}_attentions_${a}`, w]);
  });
  return out;
}

/** 產生 kohya 格式的 LoRA（和訓練工具輸出的格式相同） */
function makeLora(rank = 4): Buffer {
  let state = 1;
  const noise = () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state / 2 ** 32 - 0.5) * 0.35;
  };
  const header: Record<string, { dtype: string; shape: number[]; data_offsets: number[] }> = {};
  const parts: Buffer[] = [];
  let offset = 0;
  const add = (name: string, shape: number[], value: () => number) => {
    const data = Float32Array.from({ length: shape.reduce((a, b) => a * b, 1) }, value);
    const buf = Buffer.from(data.buffer);
    header[name] = { dtype: 'F32', shape, data_offsets: [offset, offset + buf.length] };
    offset += buf.length;
    parts.push(buf);
  };
  for (const [block, width] of sd15Blocks())
    for (const layer of ['to_k', 'to_v']) {
      const key = `lora_unet_${block}_transformer_blocks_0_attn2_${layer}`;
      add(`${key}.lora_down.weight`, [rank, 768], noise);
      add(`${key}.lora_up.weight`, [width, rank], noise);
      add(`${key}.alpha`, [], () => rank);
    }
  const json = Buffer.from(JSON.stringify(header));
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(json.length));
  return Buffer.concat([len, json, ...parts]);
}

describe.runIf(Boolean(url && modelsDir))('套用 LoRA 真實出圖', () => {
  const engine = new SdCppEngine({ baseUrl: url ?? '', apiKey: process.env.SD_API_KEY, pollIntervalMs: 1000 });

  it('執行中加入的 LoRA 會改變圖片，取消後恢復原樣', { timeout: 30 * 60_000 }, async () => {
    const file = 'lap-real-test.safetensors';
    const path = join(modelsDir!, 'loras', file);
    await mkdir(join(modelsDir!, 'loras'), { recursive: true });
    await writeFile(path, makeLora());
    try {
      await engine.refreshModels();
      const model = (await engine.listModels()).find((m) => m.family === 'sd1');
      expect(model).toBeDefined();

      const draw = async (name: string, loras: LoraSelection[]) => {
        const result = await engine.generate({
          ...DEFAULT_PARAMS,
          modelId: model!.id,
          prompt: 'a watercolor painting of a small seaside town at sunset',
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
        await writeFile(join(dir, `lora-${name}.png`), buf);
        return PNG.sync.read(buf).data;
      };
      const difference = (a: Buffer, b: Buffer) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0) / a.length;

      const before = await draw('off', []);
      const applied = await draw('on', [{ id: file, strength: 1 }]);
      const after = await draw('off-again', []);
      console.log(`套用 LoRA 後平均每個像素差 ${difference(before, applied).toFixed(2)}，取消後差 ${difference(before, after).toFixed(2)}`);
      expect(difference(before, applied)).toBeGreaterThan(3);
      expect(difference(before, after)).toBeLessThan(0.5);
    } finally {
      await rm(path, { force: true });
    }
  });
});
