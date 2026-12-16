/**
 * 真實出圖測試：啟動真正的 sd-server 並用 CPU 畫一張小圖。
 * 由 GitHub Actions 執行（.github/workflows/real-generation.yml），需要環境變數：
 *   SD_SERVER_URL  例如 http://127.0.0.1:7860
 *   SD_API_KEY     伺服器的 API 金鑰
 *   OUTPUT_DIR     存放生成圖片的資料夾
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS, type JobProgress } from '@lap/engine-api';
import { SdCppEngine } from '@lap/sdcpp-engine';

const url = process.env.SD_SERVER_URL;

describe.runIf(Boolean(url))('真實出圖（stable-diffusion.cpp，CPU）', () => {
  const engine = new SdCppEngine({ baseUrl: url ?? '', apiKey: process.env.SD_API_KEY, pollIntervalMs: 1000 });

  it('列出模型並畫出一張真正的圖片', { timeout: 20 * 60_000 }, async () => {
    const caps = await engine.getCapabilities();
    expect(caps.samplers.length).toBeGreaterThan(0);

    const models = await engine.listModels();
    const model = models.find((m) => m.family === 'sd1');
    expect(model, `找不到 SD 1.x 模型：${JSON.stringify(models)}`).toBeDefined();

    const progress: JobProgress[] = [];
    const started = Date.now();
    const result = await engine.generate(
      {
        ...DEFAULT_PARAMS,
        modelId: model!.id,
        prompt: 'a watercolor painting of a small seaside town at sunset',
        negativePrompt: 'blurry, text',
        seed: 42,
        steps: 6,
        cfgScale: 7,
        width: 256,
        height: 256,
        sampler: 'euler_a',
        batchCount: 1,
      },
      (p) => progress.push(p),
    ).result;
    const seconds = ((Date.now() - started) / 1000).toFixed(1);

    expect(result.error, JSON.stringify(result.error)).toBeUndefined();
    expect(result.status).toBe('completed');
    expect(result.images).toHaveLength(1);
    expect(progress.some((p) => p.status === 'running' && p.step > 0)).toBe(true);

    const img = result.images[0]!;
    expect(img.seed).toBe(42);
    expect(img.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    const buf = Buffer.from(img.dataUrl.split(',')[1]!, 'base64');
    const png = PNG.sync.read(buf);
    expect([png.width, png.height]).toEqual([256, 256]);

    // 不可是全黑或單一顏色：計算亮度標準差
    let sum = 0;
    let sumSq = 0;
    const n = png.width * png.height;
    for (let i = 0; i < png.data.length; i += 4) {
      const y = 0.299 * png.data[i]! + 0.587 * png.data[i + 1]! + 0.114 * png.data[i + 2]!;
      sum += y;
      sumSq += y * y;
    }
    const mean = sum / n;
    const std = Math.sqrt(sumSq / n - mean * mean);
    console.log(`出圖完成：${seconds} 秒，平均亮度 ${mean.toFixed(1)}，標準差 ${std.toFixed(1)}`);
    expect(mean).toBeGreaterThan(5);
    expect(std).toBeGreaterThan(10);

    const dir = process.env.OUTPUT_DIR ?? 'test-output';
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'real-generation-seed42.png'), buf);
    await writeFile(
      join(dir, 'real-generation.json'),
      JSON.stringify({ seconds: Number(seconds), mean, std, model: model!.name, params: img.params }, null, 2),
    );
  });
});
