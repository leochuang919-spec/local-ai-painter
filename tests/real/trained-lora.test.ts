/**
 * 用 training/train_lora.py 真的訓練出來的 LoRA 畫圖（.github/workflows/training.yml）。
 * 環境變數：SD_SERVER_URL、SD_API_KEY、OUTPUT_DIR，以及 TRAINED_LORA（loras 資料夾裡的檔名）。
 */
import { describe, expect, it } from 'vitest';
import { SdCppEngine } from '@lap/sdcpp-engine';
import { difference, draw } from './lora-helpers';

const url = process.env.SD_SERVER_URL;
const file = process.env.TRAINED_LORA;

describe.runIf(Boolean(url && file))('套用自己訓練的 LoRA', () => {
  it('會改變圖片', { timeout: 30 * 60_000 }, async () => {
    const engine = new SdCppEngine({ baseUrl: url ?? '', apiKey: process.env.SD_API_KEY, pollIntervalMs: 1000 });
    const model = (await engine.listModels())[0];
    expect(model).toBeDefined();
    const before = await draw(engine, model!.id, 'trained-off', 'mychar', []);
    const applied = await draw(engine, model!.id, 'trained-on', 'mychar', [{ id: file!, strength: 1 }]);
    const again = await draw(engine, model!.id, 'trained-off-again', 'mychar', []);
    console.log(`套用後差 ${difference(before, applied).toFixed(2)}，不套用重畫差 ${difference(before, again).toFixed(2)}`);
    expect(difference(before, applied)).toBeGreaterThan(1);
    expect(difference(before, again)).toBeLessThan(0.5);
  });
});
