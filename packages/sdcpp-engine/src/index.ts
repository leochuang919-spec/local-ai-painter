/**
 * 真實引擎連接器（SdCppEngine）
 *
 * 透過 HTTP 與 stable-diffusion.cpp 的 sd-server 溝通（原生 sdcpp API：/sdcpp/v1/...），
 * 實作與模擬引擎相同的 EngineAdapter 介面。
 *
 * sd-server 由桌面程式的 Rust 後端啟動，只監聽 127.0.0.1，並以一次性 API 金鑰保護。
 */
import {
  DEFAULT_EDIT_STRENGTH,
  resolveSeed,
  seedForImage,
  type ComputeBackend,
  type EngineAdapter,
  type EngineCapabilities,
  type EngineError,
  type EngineErrorCode,
  type GeneratedImage,
  type GenerationJob,
  type GenerationParams,
  type JobProgress,
  type JobResult,
  type ModelFamily,
  type ModelInfo,
} from '@lap/engine-api';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface SdCppEngineOptions {
  /** 例如 http://127.0.0.1:41234 */
  baseUrl: string;
  apiKey?: string;
  /** 預設使用全域 fetch；桌面版傳入 Tauri HTTP 外掛的 fetch */
  fetch?: FetchLike;
  /** 查詢工作進度的間隔，預設 500 毫秒 */
  pollIntervalMs?: number;
  /** 目前使用的運算後端（由啟動引擎的一方告知） */
  backend?: ComputeBackend;
  random?: () => number;
  now?: () => Date;
}

/* ---------- sd-server 回應格式（只列出用到的欄位） ---------- */

interface ServerCapabilities {
  samplers?: string[];
  features_by_mode?: { img_gen?: Record<string, boolean> };
  limits?: {
    min_width?: number;
    max_width?: number;
    min_height?: number;
    max_height?: number;
    max_batch_count?: number;
  };
}

interface ServerModelFile {
  id: string;
  name: string;
  category: string;
}

interface ServerJob {
  id: string;
  status: 'queued' | 'generating' | 'completed' | 'failed' | 'cancelled';
  progress?: {
    stage?: string;
    pass?: number;
    completed?: number | null;
    total?: number | null;
    unit?: string | null;
  };
  result?: {
    output_format?: string;
    images?: { index: number; b64_json: string; generation_info?: string }[];
  } | null;
  error?: { code?: string; message?: string } | null;
}

/** 模型家族對應 sd-server 內建的模型配方（recipe） */
export const RECIPES: Record<Exclude<ModelFamily, 'unknown'>, string> = {
  sd1: 'sd1-checkpoint',
  sdxl: 'sdxl-checkpoint',
};

/** 以檔名猜測模型家族；之後的版本會改為讀取模型檔標頭判斷 */
export function guessFamily(name: string): ModelFamily {
  const n = name.toLowerCase();
  if (n.includes('xl')) return 'sdxl';
  if (/(sd[-_ ]?1|v1[-_.]5|sd15|1\.5)/.test(n)) return 'sd1';
  return 'unknown';
}

/** 依伺服器錯誤訊息判斷錯誤種類 */
export function classifyError(code?: string, message?: string): EngineErrorCode {
  const text = `${code ?? ''} ${message ?? ''}`.toLowerCase();
  if (/out of memory|oom|failed to allocate|alloc/.test(text)) return 'OUT_OF_MEMORY';
  if (/model_not_loaded|invalid_model_config|not found|no such file/.test(text))
    return 'MODEL_NOT_FOUND';
  if (/unsupported|incompatible|probe/.test(text)) return 'MODEL_INCOMPATIBLE';
  if (/invalid|bad request/.test(text)) return 'INVALID_PARAMS';
  return 'UNKNOWN';
}

/** 從 generation_info 取出實際使用的種子 */
export function parseSeed(info: string | undefined): number | undefined {
  const m = info?.match(/seed["'\s:=]+(\d+)/i);
  return m ? Number(m[1]) : undefined;
}

let localCounter = 0;

export class SdCppEngine implements EngineAdapter {
  readonly kind = 'sdcpp' as const;
  private readonly base: string;
  private readonly fetchFn: FetchLike;
  private readonly pollMs: number;
  private readonly random: () => number;
  private readonly now: () => Date;
  private readonly headers: Record<string, string>;
  private readonly backend: ComputeBackend;
  private families = new Map<string, ModelFamily>();

  constructor(opts: SdCppEngineOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
    this.fetchFn = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.pollMs = opts.pollIntervalMs ?? 500;
    this.random = opts.random ?? Math.random;
    this.now = opts.now ?? (() => new Date());
    this.backend = opts.backend ?? 'cpu';
    this.headers = { 'Content-Type': 'application/json' };
    if (opts.apiKey) this.headers.Authorization = `Bearer ${opts.apiKey}`;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}${path}`, {
        method,
        headers: this.headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw engineError('ENGINE_UNAVAILABLE', String(e));
    }
    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      // 非 JSON 回應
    }
    if (!res.ok) {
      const err = (json ?? {}) as { code?: string; error?: string | { message?: string } };
      const message =
        typeof err.error === 'string' ? err.error : (err.error?.message ?? text.slice(0, 300));
      throw engineError(
        res.status === 503 ? 'MODEL_NOT_FOUND' : classifyError(err.code, message),
        `HTTP ${res.status}: ${message}`,
      );
    }
    return json as T;
  }

  async getCapabilities(): Promise<EngineCapabilities> {
    const c = await this.request<ServerCapabilities>('GET', '/sdcpp/v1/capabilities');
    const f = c.features_by_mode?.img_gen ?? {};
    const l = c.limits ?? {};
    return {
      backend: this.backend,
      txt2img: true,
      img2img: Boolean(f.init_image),
      inpaint: Boolean(f.mask_image),
      lora: Boolean(f.lora),
      upscale: Boolean(f.hires),
      samplers: c.samplers?.length ? c.samplers : ['euler_a'],
      maxBatchCount: Math.max(1, Math.min(l.max_batch_count ?? 8, 8)),
      sizeMultiple: 64,
      minSize: Math.max(l.min_width ?? 64, l.min_height ?? 64, 64),
      maxSize: Math.min(l.max_width ?? 2048, l.max_height ?? 2048),
    };
  }

  async refreshModels(): Promise<void> {
    await this.request('POST', '/sdcpp/v1/models/refresh');
  }

  async listModels(): Promise<ModelInfo[]> {
    const r = await this.request<{ files?: ServerModelFile[] }>('GET', '/sdcpp/v1/model-files');
    const models = (r.files ?? [])
      .filter((f) => f.category.toLowerCase() === 'checkpoints')
      .map((f) => ({ id: f.id, name: f.name, family: guessFamily(f.name) }));
    this.families = new Map(models.map((m) => [m.id, m.family]));
    return models;
  }

  /** 組成 sd-server 的 img_gen 請求 */
  buildRequest(params: GenerationParams, seed: number): Record<string, unknown> {
    const family = this.families.get(params.modelId) ?? guessFamily(params.modelId);
    return {
      prompt: params.prompt,
      negative_prompt: params.negativePrompt,
      width: params.width,
      height: params.height,
      ...(params.initImage
        ? { init_image: params.initImage, strength: params.strength ?? DEFAULT_EDIT_STRENGTH }
        : {}),
      seed,
      batch_count: params.batchCount,
      sample_params: {
        sample_method: params.sampler,
        sample_steps: params.steps,
        guidance: { txt_cfg: params.cfgScale },
      },
      // sd-server 不解析提示詞裡的 <lora:...>，只接受這個欄位
      lora: (params.loras ?? []).map((l) => ({ path: l.id, multiplier: l.strength })),
      output_format: 'png',
      preview: 'none',
      model: {
        recipe: RECIPES[family === 'unknown' ? 'sd1' : family],
        models: { model: params.modelId },
      },
    };
  }

  generate(params: GenerationParams, onProgress?: (p: JobProgress) => void): GenerationJob {
    const localId = `sdcpp-${++localCounter}`;
    let serverId: string | undefined;
    let cancelRequested = false;
    let wake: (() => void) | undefined;

    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        wake = () => {
          clearTimeout(t);
          resolve();
        };
      });

    const report = (p: Omit<JobProgress, 'jobId' | 'totalSteps' | 'imageCount'> & { totalSteps?: number }) =>
      onProgress?.({ jobId: localId, totalSteps: params.steps, imageCount: params.batchCount, ...p });

    const sendCancel = () => {
      if (serverId)
        void this.request('POST', `/sdcpp/v1/jobs/${serverId}/cancel`).catch(() => undefined);
    };

    const fail = (error: EngineError): JobResult => {
      report({ status: 'failed', step: 0, imageIndex: 1 });
      return { jobId: localId, status: 'failed', images: [], error };
    };

    const run = async (): Promise<JobResult> => {
      const baseSeed = resolveSeed(params.seed, this.random);
      report({ status: 'queued', step: 0, imageIndex: 1 });
      try {
        const sub = await this.request<{ id: string }>(
          'POST',
          '/sdcpp/v1/img_gen',
          this.buildRequest(params, baseSeed),
        );
        serverId = sub.id;
      } catch (e) {
        return fail(asEngineError(e));
      }
      if (cancelRequested) sendCancel();

      for (;;) {
        let job: ServerJob;
        try {
          job = await this.request<ServerJob>('GET', `/sdcpp/v1/jobs/${serverId}`);
        } catch (e) {
          return fail(asEngineError(e));
        }

        if (job.status === 'completed') {
          const images: GeneratedImage[] = (job.result?.images ?? [])
            .slice()
            .sort((a, b) => a.index - b.index)
            .map((img, i) => {
              const seed = parseSeed(img.generation_info) ?? seedForImage(baseSeed, i);
              const mime = (job.result?.output_format ?? 'png') === 'png' ? 'png' : 'jpeg';
              return {
                dataUrl: `data:image/${mime};base64,${img.b64_json}`,
                seed,
                width: params.width,
                height: params.height,
                params: { ...params, seed },
                createdAt: this.now().toISOString(),
              };
            });
          report({ status: 'completed', step: params.steps, imageIndex: params.batchCount });
          return { jobId: localId, status: 'completed', images };
        }
        if (job.status === 'cancelled') {
          report({ status: 'cancelled', step: 0, imageIndex: 1 });
          return { jobId: localId, status: 'cancelled', images: [] };
        }
        if (job.status === 'failed') {
          return fail({
            code: classifyError(job.error?.code, job.error?.message),
            detail: job.error?.message,
          });
        }

        const p = job.progress ?? {};
        const sampling = p.stage === 'sampling' && p.unit === 'steps';
        report({
          status: job.status === 'queued' ? 'queued' : 'running',
          step: sampling ? Math.min(p.completed ?? 0, params.steps) : 0,
          // 接著改時實際步數比設定的少，以引擎回報為準
          ...(sampling && p.total ? { totalSteps: p.total } : {}),
          imageIndex: Math.min(Math.max(p.pass ?? 1, 1), params.batchCount),
        });
        await sleep(this.pollMs);
      }
    };

    return {
      jobId: localId,
      result: run(),
      cancel: () => {
        cancelRequested = true;
        sendCancel();
        wake?.();
      },
    };
  }
}

function engineError(code: EngineErrorCode, detail?: string): EngineError & Error {
  return Object.assign(new Error(detail ?? code), { code, detail });
}

function asEngineError(e: unknown): EngineError {
  if (e && typeof e === 'object' && 'code' in e) {
    const { code, detail } = e as EngineError;
    return { code, detail };
  }
  return { code: 'UNKNOWN', detail: String(e) };
}
