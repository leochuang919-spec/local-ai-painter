/**
 * 模擬引擎（MockEngine）
 *
 * 不需要 GPU、不需要模型檔。實作與真實引擎相同的 EngineAdapter 介面，
 * 用來在手機、學校電腦與雲端測試環境開發介面。
 *
 * - 依種子、尺寸與提示詞產生「可重現」的測試圖片（SVG），圖上印出參數，
 *   方便肉眼確認參數有正確傳遞。
 * - 可設定每一步的延遲，模擬 CPU 慢速出圖，用來測試進度條與取消。
 * - 可注入錯誤情境（例如記憶體不足、引擎當機）。
 */
import {
  resolveSeed,
  seedForImage,
  validateParams,
  type EngineAdapter,
  type EngineCapabilities,
  type EngineErrorCode,
  type GeneratedImage,
  type GenerationJob,
  type GenerationParams,
  type JobProgress,
  type JobResult,
  type ModelInfo,
} from '@lap/engine-api';

export interface MockEngineOptions {
  /** 每一步的延遲毫秒數，預設 50 */
  stepDelayMs?: number;
  /** 注入錯誤：在第 failAtStep 步（預設第 1 步）失敗 */
  failWith?: EngineErrorCode;
  failAtStep?: number;
  /** 模型清單，預設為 MOCK_MODELS */
  models?: ModelInfo[];
  /** 隨機數來源，測試時可固定 */
  random?: () => number;
  /** 產生時間戳記，測試時可固定 */
  now?: () => Date;
}

export const MOCK_MODELS: ModelInfo[] = [
  {
    id: 'mock-sd15',
    name: '模擬 SD 1.5',
    family: 'sd1',
    sizeBytes: 2_132_625_894,
    license: 'CreativeML OpenRAIL-M',
  },
  {
    id: 'mock-sdxl',
    name: '模擬 SDXL',
    family: 'sdxl',
    sizeBytes: 6_938_078_334,
    license: 'CreativeML OpenRAIL++-M',
  },
];

export const MOCK_CAPABILITIES: EngineCapabilities = {
  backend: 'mock',
  txt2img: true,
  img2img: true,
  inpaint: false,
  lora: true,
  upscale: false,
  samplers: ['euler_a', 'euler', 'dpm++2m', 'lcm'],
  maxBatchCount: 8,
  sizeMultiple: 64,
  minSize: 256,
  maxSize: 2048,
};

/** 32 位元雜湊（FNV-1a），讓相同輸入得到相同圖片 */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** 產生測試圖片：以種子與提示詞決定顏色，並印出主要參數 */
export function renderMockImage(params: GenerationParams, seed: number): string {
  const { width: w, height: h } = params;
  const loras = params.loras?.length ? `|${JSON.stringify(params.loras)}` : '';
  const hv = hash32(`${seed}|${params.prompt}|${params.negativePrompt}${loras}`);
  const hue1 = hv % 360;
  const hue2 = (hue1 + 40 + ((hv >>> 9) % 140)) % 360;
  const cx = 20 + ((hv >>> 3) % 60);
  const cy = 20 + ((hv >>> 11) % 60);
  const r = Math.round(Math.min(w, h) * (0.15 + ((hv >>> 17) % 20) / 100));
  const fs = Math.max(12, Math.round(Math.min(w, h) / 26));
  const lh = Math.round(fs * 1.4);
  const lines = [
    `模擬圖片（非 AI 生成）`,
    `提示詞：${truncate(params.prompt, 28)}`,
    `種子 ${seed}　步數 ${params.steps}　CFG ${params.cfgScale}`,
    `${w}×${h}　${params.sampler}${params.initImage ? '　接著上一張改' : ''}`,
    ...(params.loras ?? []).map((l) => `LoRA ${truncate(l.id, 24)} × ${l.strength}`),
  ];
  const text = lines
    .map(
      (line, i) =>
        `<text x="${fs}" y="${h - lh * (lines.length - i) + fs / 2}" font-size="${fs}" fill="#fff" font-family="sans-serif">${escapeXml(line)}</text>`,
    )
    .join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="hsl(${hue1},70%,55%)"/><stop offset="1" stop-color="hsl(${hue2},70%,35%)"/>` +
    `</linearGradient></defs>` +
    `<rect width="${w}" height="${h}" fill="url(#g)"/>` +
    `<circle cx="${(cx / 100) * w}" cy="${(cy / 100) * h}" r="${r}" fill="hsla(${(hue1 + 180) % 360},80%,70%,0.55)"/>` +
    `<rect x="0" y="${h - lh * (lines.length + 0.6)}" width="${w}" height="${lh * (lines.length + 0.6)}" fill="rgba(0,0,0,0.45)"/>` +
    text +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

let jobCounter = 0;

export class MockEngine implements EngineAdapter {
  readonly kind = 'mock' as const;
  private readonly opts: Required<Omit<MockEngineOptions, 'failWith'>> & {
    failWith?: EngineErrorCode;
  };

  constructor(options: MockEngineOptions = {}) {
    this.opts = {
      stepDelayMs: options.stepDelayMs ?? 50,
      failAtStep: options.failAtStep ?? 1,
      random: options.random ?? Math.random,
      now: options.now ?? (() => new Date()),
      models: options.models ?? MOCK_MODELS,
      failWith: options.failWith,
    };
  }

  async getCapabilities(): Promise<EngineCapabilities> {
    return structuredClone(MOCK_CAPABILITIES);
  }

  async listModels(): Promise<ModelInfo[]> {
    return structuredClone(this.opts.models);
  }

  generate(params: GenerationParams, onProgress?: (p: JobProgress) => void): GenerationJob {
    const jobId = `mock-${++jobCounter}`;
    let cancelled = false;
    let wake: (() => void) | undefined;

    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        wake = () => {
          clearTimeout(t);
          resolve();
        };
      });

    const run = async (): Promise<JobResult> => {
      const issues = validateParams(params, MOCK_CAPABILITIES);
      if (issues.length > 0) {
        return {
          jobId,
          status: 'failed',
          images: [],
          error: { code: 'INVALID_PARAMS', detail: JSON.stringify(issues) },
        };
      }
      if (!this.opts.models.some((m) => m.id === params.modelId)) {
        return { jobId, status: 'failed', images: [], error: { code: 'MODEL_NOT_FOUND' } };
      }

      const baseSeed = resolveSeed(params.seed, this.opts.random);
      const images: GeneratedImage[] = [];
      const report = (status: JobProgress['status'], step: number, imageIndex: number) =>
        onProgress?.({
          jobId,
          status,
          step,
          totalSteps: params.steps,
          imageIndex,
          imageCount: params.batchCount,
        });

      report('queued', 0, 1);
      for (let i = 0; i < params.batchCount; i++) {
        for (let step = 1; step <= params.steps; step++) {
          await sleep(this.opts.stepDelayMs);
          if (cancelled) {
            report('cancelled', step, i + 1);
            return { jobId, status: 'cancelled', images };
          }
          const globalStep = i * params.steps + step;
          if (this.opts.failWith && globalStep === this.opts.failAtStep) {
            report('failed', step, i + 1);
            return { jobId, status: 'failed', images, error: { code: this.opts.failWith } };
          }
          report('running', step, i + 1);
        }
        const seed = seedForImage(baseSeed, i);
        images.push({
          dataUrl: renderMockImage(params, seed),
          seed,
          width: params.width,
          height: params.height,
          params: { ...params, seed },
          createdAt: this.opts.now().toISOString(),
        });
      }
      report('completed', params.steps, params.batchCount);
      return { jobId, status: 'completed', images };
    };

    return {
      jobId,
      result: run(),
      cancel: () => {
        cancelled = true;
        wake?.();
      },
    };
  }
}
