/**
 * 精選模型的「建議設定」與「畫風」真實出圖測試：和介面一樣自動補上畫質詞與畫風詞，每種畫風真的畫一張圖。
 * 由 GitHub Actions 執行（.github/workflows/real-generation.yml 的 recommended 工作），需要環境變數：
 *   SD_SERVER_URL  例如 http://127.0.0.1:7860
 *   SD_API_KEY     伺服器的 API 金鑰
 *   REAL_MODEL_ID  catalog/models.json 裡的模型 id（例如 aam-anime）
 *   OUTPUT_DIR     存放生成圖片的資料夾
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '@lap/engine-api';
import { SdCppEngine } from '@lap/sdcpp-engine';
import { emptyScene, sceneText, understand } from '../../apps/desktop/src/chat/understand';
import { composePrompt, type StyleId } from '../../apps/desktop/src/draw/prompt';
import catalog from '../../catalog/models.json';

interface Entry {
  id: string;
  file: string;
  family: string;
  recommended?: {
    sampler: string;
    steps: number;
    cfgScale: number;
    width: number;
    height: number;
    promptPrefix: string;
    negativePrompt: string;
  };
}

const url = process.env.SD_SERVER_URL;
const id = process.env.REAL_MODEL_ID;

/** 亮度要有變化（不是全黑或單色），而且要有顏色（VAE 不對時常會變成灰灰的一片） */
function stats(buf: Buffer) {
  const png = PNG.sync.read(buf);
  let sum = 0;
  let sumSq = 0;
  let sat = 0;
  const n = png.width * png.height;
  for (let i = 0; i < png.data.length; i += 4) {
    const [R, G, B] = [png.data[i]!, png.data[i + 1]!, png.data[i + 2]!];
    const y = 0.299 * R + 0.587 * G + 0.114 * B;
    sum += y;
    sumSq += y * y;
    const max = Math.max(R, G, B);
    sat += max === 0 ? 0 : (max - Math.min(R, G, B)) / max;
  }
  const mean = sum / n;
  return { png, mean, std: Math.sqrt(sumSq / n - mean * mean), saturation: sat / n };
}

describe.runIf(Boolean(url && id))(`建議設定真實出圖（${id}）`, () => {
  const engine = new SdCppEngine({ baseUrl: url ?? '', apiKey: process.env.SD_API_KEY, pollIntervalMs: 2000 });

  it.each<StyleId>(['glow', 'sunset'])('用建議設定與畫風 %s 畫出一張色彩正常的圖', { timeout: 40 * 60_000 }, async (styleId) => {
    const entry = (catalog.models as Entry[]).find((m) => m.id === id);
    expect(entry, `catalog 沒有 ${id}`).toBeDefined();
    const r = entry!.recommended;
    expect(r, `${id} 沒有建議設定`).toBeDefined();

    const stem = entry!.file.replace(/\.[^.]+$/, '');
    const models = await engine.listModels();
    const model = models.find((m) => m.name.includes(stem) || m.id.includes(stem));
    expect(model, `找不到模型 ${stem}：${JSON.stringify(models)}`).toBeDefined();
    expect(model!.family).toBe(entry!.family);

    const started = Date.now();
    const result = await engine.generate({
      ...DEFAULT_PARAMS,
      modelId: model!.id,
      prompt: composePrompt(
        { prompt: '1girl, solo, long hair, silver hair, green eyes, white dress, smile, upper body, flower field', styleId, autoQuality: true },
        r,
      ),
      negativePrompt: r!.negativePrompt,
      seed: 42,
      steps: r!.steps,
      cfgScale: r!.cfgScale,
      width: r!.width,
      height: r!.height,
      sampler: r!.sampler,
      batchCount: 1,
    }).result;
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    expect(result.error, JSON.stringify(result.error)).toBeUndefined();
    expect(result.status).toBe('completed');

    const buf = Buffer.from(result.images[0]!.dataUrl.split(',')[1]!, 'base64');
    const { png, mean, std, saturation } = stats(buf);
    expect([png.width, png.height]).toEqual([r!.width, r!.height]);
    console.log(
      `${id}（${styleId}）：${seconds} 秒，平均亮度 ${mean.toFixed(1)}，標準差 ${std.toFixed(1)}，平均飽和度 ${saturation.toFixed(3)}`,
    );
    expect(mean).toBeGreaterThan(5);
    expect(std).toBeGreaterThan(10);
    expect(saturation).toBeGreaterThan(0.08);

    const dir = process.env.OUTPUT_DIR ?? 'test-output';
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${id}-${styleId}-seed42.png`), buf);
    await writeFile(
      join(dir, `${id}-${styleId}.json`),
      JSON.stringify({ seconds: Number(seconds), mean, std, saturation, model: model!.name }, null, 2),
    );
  });

  it('對話：用中文說一句話，接著上一張圖改', { timeout: 40 * 60_000 }, async () => {
    const entry = (catalog.models as Entry[]).find((m) => m.id === id)!;
    const r = entry.recommended!;
    const stem = entry.file.replace(/\.[^.]+$/, '');
    const model = (await engine.listModels()).find((m) => m.name.includes(stem) || m.id.includes(stem))!;
    const dir = process.env.OUTPUT_DIR ?? 'test-output';
    const first = understand('畫一個銀色長髮、綠色眼睛的女孩，穿白色洋裝，微笑，上半身，在花田', emptyScene('sunset'), false);
    const second = understand('頭髮換成粉紅色', first.scene, true);
    expect(second.kind).toBe('edit');

    let previous: string | undefined;
    // 和對話頁一樣，每次都用不同的種子；沿用原圖的種子會讓線條過度銳利
    for (const [name, u, seed] of [['chat1', first, 7], ['chat2', second, 1234]] as const) {
      const started = Date.now();
      const steps: number[] = [];
      const result = await engine.generate(
        {
          ...DEFAULT_PARAMS,
          modelId: model.id,
          prompt: composePrompt({ prompt: sceneText(u.scene.items), styleId: u.scene.styleId, autoQuality: true }, r),
          negativePrompt: r.negativePrompt,
          seed,
          steps: r.steps,
          cfgScale: r.cfgScale,
          width: r.width,
          height: r.height,
          sampler: r.sampler,
          initImage: previous,
        },
        (p) => steps.push(p.totalSteps),
      ).result;
      expect(result.error, JSON.stringify(result.error)).toBeUndefined();
      previous = result.images[0]!.dataUrl;
      const buf = Buffer.from(previous.split(',')[1]!, 'base64');
      const { mean, std, saturation } = stats(buf);
      console.log(
        `${id}（${name}）：${((Date.now() - started) / 1000).toFixed(1)} 秒，實際步數 ${Math.min(...steps)}，標準差 ${std.toFixed(1)}，平均飽和度 ${saturation.toFixed(3)}`,
      );
      expect(mean).toBeGreaterThan(5);
      expect(std).toBeGreaterThan(10);
      await writeFile(join(dir, `${id}-${name}-seed42.png`), buf);
    }
  });
});
