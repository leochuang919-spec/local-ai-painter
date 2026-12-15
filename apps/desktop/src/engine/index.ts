import type { EngineAdapter, EngineErrorCode } from '@lap/engine-api';
import { MockEngine } from '@lap/mock-engine';

const ERROR_CODES: EngineErrorCode[] = [
  'OUT_OF_MEMORY',
  'MODEL_NOT_FOUND',
  'MODEL_INCOMPATIBLE',
  'ENGINE_CRASHED',
  'ENGINE_UNAVAILABLE',
  'UNKNOWN',
];

/**
 * 選擇引擎。目前只有模擬引擎；接上 stable-diffusion.cpp 後，桌面版會改用真實引擎。
 *
 * 網址參數（方便測試）：
 * - ?delay=200        每一步延遲 200 毫秒，模擬 CPU 慢速出圖
 * - ?fail=OUT_OF_MEMORY  注入錯誤情境
 */
export function createEngine(search: string): EngineAdapter {
  const q = new URLSearchParams(search);
  const delay = Number(q.get('delay'));
  const fail = q.get('fail') as EngineErrorCode | null;
  return new MockEngine({
    stepDelayMs: Number.isFinite(delay) && delay >= 0 && q.has('delay') ? delay : 60,
    failWith: fail && ERROR_CODES.includes(fail) ? fail : undefined,
    failAtStep: Number(q.get('failAt')) || 3,
  });
}
