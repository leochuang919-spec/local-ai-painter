import type { EngineErrorCode, ParamField, ParamIssue } from '@lap/engine-api';

/** 繁體中文介面文字。日後加入其他語言時，新增同樣結構的檔案即可。 */
export const zhTW = {
  appTitle: '本機 AI 繪圖',
  engineBadge: {
    mock: '模擬引擎（開發預覽，不會真的畫圖）',
    sdcpp: 'stable-diffusion.cpp',
  },
  startup: {
    starting: '正在啟動繪圖引擎…',
    notBundled: '找不到繪圖引擎程式。安裝檔可能不完整，請重新下載安裝。',
    failed: '繪圖引擎啟動失敗。可能是電腦不支援，或被防毒軟體擋下。',
    details: '技術細節（回報問題時請附上）',
    retry: '再試一次',
    useMock: '改用模擬引擎（不會真的畫圖）',
  },
  models: {
    noneTitle: '還沒有安裝任何模型',
    noneBody: '請把模型檔（.safetensors 或 .gguf）放到下面這個資料夾裡的 checkpoints 資料夾，然後按「重新整理」。下一版會提供一鍵下載。',
    refresh: '重新整理',
    folder: '模型資料夾',
  },
  form: {
    model: '模型',
    prompt: '提示詞',
    promptPlaceholder: '描述你想畫的畫面，例如：夕陽下的海邊小鎮，水彩風格',
    negativePrompt: '負面提示詞',
    negativePlaceholder: '不想出現的內容，例如：模糊、變形、文字',
    size: '圖片尺寸',
    steps: '步數',
    stepsHint: '越多越精細，但越慢',
    cfgScale: '提示詞強度（CFG）',
    cfgHint: '越高越貼近提示詞，建議 5 到 9',
    seed: '種子',
    seedHint: '-1 代表隨機；相同種子與設定會畫出相同的圖',
    randomSeed: '隨機',
    sampler: '取樣器',
    batchCount: '生成張數',
    generate: '開始生成',
    cancel: '取消',
    generating: '生成中…',
  },
  sizes: {
    square: '正方形',
    landscape: '橫式',
    portrait: '直式',
  },
  progress: {
    queued: '準備中…',
    running: '第 {image}/{images} 張，第 {step}/{steps} 步',
    completed: '完成！',
    cancelled: '已取消',
    failed: '生成失敗',
  },
  results: {
    title: '生成結果',
    empty: '還沒有圖片。輸入提示詞後按「開始生成」。',
    seed: '種子 {seed}',
    reuse: '套用這張的設定',
    download: '下載',
  },
  history: {
    title: '歷史紀錄',
    empty: '尚無紀錄',
    clear: '清除紀錄',
  },
  errors: {
    OUT_OF_MEMORY: '記憶體不足。請降低圖片尺寸或生成張數後再試一次。',
    MODEL_NOT_FOUND: '找不到選擇的模型，請重新選擇。',
    MODEL_INCOMPATIBLE: '這個模型與目前的引擎不相容。',
    ENGINE_CRASHED: '繪圖引擎意外停止，請再試一次。',
    ENGINE_UNAVAILABLE: '繪圖引擎尚未啟動。',
    INVALID_PARAMS: '設定有誤，請檢查標示紅色的欄位。',
    UNKNOWN: '發生未知錯誤。',
  } satisfies Record<EngineErrorCode | 'INVALID_PARAMS', string>,
  issues: {
    REQUIRED: '此欄位必填',
    OUT_OF_RANGE: '請輸入 {min} 到 {max} 之間的數字',
    NOT_MULTIPLE: '必須是 {multiple} 的倍數',
    NOT_INTEGER: '請輸入整數',
    UNSUPPORTED: '目前引擎不支援此選項',
  },
};

export type Messages = typeof zhTW;

/** 以 {name} 取代變數 */
export function format(template: string, vars: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

export function issueText(issue: ParamIssue): string {
  return format(zhTW.issues[issue.code], {
    min: issue.min ?? '',
    max: issue.max ?? '',
    multiple: issue.multiple ?? '',
  });
}

export function issuesByField(issues: ParamIssue[]): Partial<Record<ParamField, string>> {
  const out: Partial<Record<ParamField, string>> = {};
  for (const i of issues) out[i.field] ??= issueText(i);
  return out;
}

/** 取樣器的顯示名稱 */
export const samplerLabels: Record<string, string> = {
  euler_a: 'Euler a（推薦）',
  euler: 'Euler',
  'dpm++2m': 'DPM++ 2M',
  lcm: 'LCM（少步數模型用）',
};
