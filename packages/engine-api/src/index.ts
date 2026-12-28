/**
 * 引擎介面（EngineAdapter）
 *
 * 介面程式只透過這組型別與繪圖引擎溝通。
 * 真實引擎（stable-diffusion.cpp 的 sd-server）與模擬引擎都必須實作同一組介面，
 * 這樣換引擎、換 GPU 後端或改用模擬引擎時，介面程式都不必修改。
 */

/** 引擎種類 */
export type EngineKind = 'mock' | 'sdcpp';

/** 運算後端 */
export type ComputeBackend = 'mock' | 'cpu' | 'vulkan' | 'cuda' | 'metal';

/** 模型架構家族 */
export type ModelFamily = 'sd1' | 'sdxl' | 'unknown';

export interface ModelInfo {
  id: string;
  name: string;
  family: ModelFamily;
  /** 檔案大小（位元組），未知時省略 */
  sizeBytes?: number;
  /** 授權名稱，例如 CreativeML OpenRAIL-M */
  license?: string;
}

/** LoRA：用一批圖片訓練出來的小檔案，教模型畫某個角色或畫風 */
export interface LoraSelection {
  /** 引擎的 loras 資料夾裡的檔名 */
  id: string;
  /** 套用強度，0 等於沒套用，1 是訓練時的強度 */
  strength: number;
}

/** 引擎回報自己支援哪些功能，介面依此顯示或隱藏選項 */
export interface EngineCapabilities {
  backend: ComputeBackend;
  txt2img: boolean;
  img2img: boolean;
  inpaint: boolean;
  lora: boolean;
  upscale: boolean;
  samplers: string[];
  maxBatchCount: number;
  /** 尺寸必須是此數字的倍數（Stable Diffusion 為 8，實務上建議 64） */
  sizeMultiple: number;
  minSize: number;
  maxSize: number;
}

export interface GenerationParams {
  modelId: string;
  prompt: string;
  negativePrompt: string;
  /** 拿這張圖接著改（data: URL）；省略代表從頭畫 */
  initImage?: string;
  /** 接著改的幅度：0 完全不變，1 等於重畫。只在有 initImage 時使用 */
  strength?: number;
  /** -1 代表隨機 */
  seed: number;
  steps: number;
  cfgScale: number;
  width: number;
  height: number;
  sampler: string;
  /** 一次生成幾張 */
  batchCount: number;
  /** 要套用的 LoRA；省略代表不套用 */
  loras?: LoraSelection[];
}

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface JobProgress {
  jobId: string;
  status: JobStatus;
  /** 目前步數（從 1 開始） */
  step: number;
  totalSteps: number;
  /** 目前第幾張（從 1 開始） */
  imageIndex: number;
  imageCount: number;
}

export interface GeneratedImage {
  /** 圖片資料，data: URL 格式 */
  dataUrl: string;
  /** 實際使用的種子（隨機種子在此已決定） */
  seed: number;
  width: number;
  height: number;
  params: GenerationParams;
  createdAt: string;
}

export type EngineErrorCode =
  | 'OUT_OF_MEMORY'
  | 'MODEL_NOT_FOUND'
  | 'MODEL_INCOMPATIBLE'
  | 'ENGINE_CRASHED'
  | 'ENGINE_UNAVAILABLE'
  | 'INVALID_PARAMS'
  | 'UNKNOWN';

export interface EngineError {
  code: EngineErrorCode;
  /** 給開發者看的英文或技術訊息；介面顯示的中文由 code 翻譯 */
  detail?: string;
}

export interface JobResult {
  jobId: string;
  status: Extract<JobStatus, 'completed' | 'failed' | 'cancelled'>;
  images: GeneratedImage[];
  error?: EngineError;
}

export interface GenerationJob {
  jobId: string;
  /** 工作結束時完成（成功、失敗或取消都會 resolve，不會 reject） */
  result: Promise<JobResult>;
  cancel(): void;
}

export interface EngineAdapter {
  readonly kind: EngineKind;
  getCapabilities(): Promise<EngineCapabilities>;
  listModels(): Promise<ModelInfo[]>;
  generate(params: GenerationParams, onProgress?: (p: JobProgress) => void): GenerationJob;
  /** 重新掃描模型資料夾（新下載模型後呼叫）；不支援的引擎可省略 */
  refreshModels?(): Promise<void>;
}

/* ---------- 參數驗證 ---------- */

export type ParamField = keyof GenerationParams;

export type ParamIssueCode =
  | 'REQUIRED'
  | 'OUT_OF_RANGE'
  | 'NOT_MULTIPLE'
  | 'NOT_INTEGER'
  | 'UNSUPPORTED';

export interface ParamIssue {
  field: ParamField;
  code: ParamIssueCode;
  min?: number;
  max?: number;
  multiple?: number;
}

export const LIMITS = {
  steps: { min: 1, max: 150 },
  cfgScale: { min: 1, max: 30 },
  seed: { min: -1, max: 2 ** 32 - 1 },
  loraStrength: { min: 0, max: 2 },
} as const;

/** 接著改時的預設幅度：看得出改變，又保留原本的構圖 */
export const DEFAULT_EDIT_STRENGTH = 0.65;

/** 檢查生成參數，回傳問題清單；清單為空代表參數正確 */
export function validateParams(p: GenerationParams, caps: EngineCapabilities): ParamIssue[] {
  const issues: ParamIssue[] = [];
  const range = (field: ParamField, value: number, min: number, max: number, integer = true) => {
    if (integer && !Number.isInteger(value)) issues.push({ field, code: 'NOT_INTEGER' });
    else if (!(value >= min && value <= max)) issues.push({ field, code: 'OUT_OF_RANGE', min, max });
  };

  if (!p.modelId) issues.push({ field: 'modelId', code: 'REQUIRED' });
  if (!p.prompt.trim()) issues.push({ field: 'prompt', code: 'REQUIRED' });
  if (p.initImage) {
    if (!caps.img2img) issues.push({ field: 'initImage', code: 'UNSUPPORTED' });
    range('strength', p.strength ?? DEFAULT_EDIT_STRENGTH, 0, 1, false);
  }
  range('steps', p.steps, LIMITS.steps.min, LIMITS.steps.max);
  range('cfgScale', p.cfgScale, LIMITS.cfgScale.min, LIMITS.cfgScale.max, false);
  range('seed', p.seed, LIMITS.seed.min, LIMITS.seed.max);
  range('batchCount', p.batchCount, 1, caps.maxBatchCount);

  for (const field of ['width', 'height'] as const) {
    const v = p[field];
    if (!Number.isInteger(v)) issues.push({ field, code: 'NOT_INTEGER' });
    else if (v < caps.minSize || v > caps.maxSize)
      issues.push({ field, code: 'OUT_OF_RANGE', min: caps.minSize, max: caps.maxSize });
    else if (v % caps.sizeMultiple !== 0)
      issues.push({ field, code: 'NOT_MULTIPLE', multiple: caps.sizeMultiple });
  }

  if (p.loras?.length) {
    if (!caps.lora) issues.push({ field: 'loras', code: 'UNSUPPORTED' });
    for (const l of p.loras)
      range('loras', l.strength, LIMITS.loraStrength.min, LIMITS.loraStrength.max, false);
  }

  if (!caps.samplers.includes(p.sampler)) issues.push({ field: 'sampler', code: 'UNSUPPORTED' });
  return issues;
}

/** 決定實際種子：-1 時以 random() 產生 0 到 2^32-1 的整數 */
export function resolveSeed(seed: number, random: () => number = Math.random): number {
  if (seed >= 0) return seed;
  return Math.floor(random() * 2 ** 32);
}

/** 批次中第 i 張圖使用的種子（與 stable-diffusion-webui 相同：逐張加一） */
export function seedForImage(baseSeed: number, index: number): number {
  return (baseSeed + index) % 2 ** 32;
}

export const DEFAULT_PARAMS: Omit<GenerationParams, 'modelId'> = {
  prompt: '',
  negativePrompt: '',
  seed: -1,
  steps: 20,
  cfgScale: 7,
  width: 512,
  height: 512,
  sampler: 'euler_a',
  batchCount: 1,
};
