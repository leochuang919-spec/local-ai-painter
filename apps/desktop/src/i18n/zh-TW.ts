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
  nav: {
    draw: '繪圖',
    models: '模型',
    label: '主選單',
  },
  models: {
    noneTitle: '還沒有安裝任何模型',
    noneBody: '到「模型」頁一鍵下載，或把模型檔（.safetensors、.gguf）放到下面資料夾裡的 checkpoints 資料夾，再按「重新整理」。',
    goDownload: '前往下載模型',
    refresh: '重新整理',
    folder: '模型資料夾',
    title: '模型管理',
    intro: '模型就是 AI 畫圖的「大腦」。下載一次後就存在你的電腦裡，之後不需要網路也能畫圖。',
    recommendedCpu: '推薦：一般電腦',
    recommendedGpu: '需要較好的顯示卡',
    size: '檔案大小 {size}',
    minRam: '建議記憶體 {gb} GB 以上',
    license: '授權：',
    installed: '已安裝',
    download: '下載',
    resume: '繼續下載',
    cancel: '暫停',
    remove: '刪除',
    confirmRemove: '確定刪除？',
    confirmRemoveYes: '確定刪除',
    keep: '保留',
    progress: '{done} / {total}（{pct}%）',
    progressLabel: '{name} 下載進度',
    agree: '我已閱讀並同意 {license} 授權條款',
    readLicense: '閱讀授權條款',
    startDownload: '開始下載',
    rec: {
      title: '建議設定（畫得更好看）',
      settings: '取樣器 {sampler}、步數 {steps}、提示詞強度（CFG）{cfg}、尺寸 {w}×{h}',
      prompt: '提示詞開頭加上：',
      negative: '負面提示詞（不想出現的東西）：',
      copy: '複製',
      copied: '已複製 ✓',
      tip: '二次元模型用英文短詞描述效果最好，例如：1girl, long hair, school uniform, smile, cherry blossoms。步數加到 25～30 細節會多一點，但會更慢。',
    },
    errors: {
      CANCELLED: '已暫停，之後可以按「繼續下載」從中斷的地方接著下載。',
      NOT_ENOUGH_SPACE: '硬碟空間不足，請先清出空間再下載。',
      HASH_MISMATCH: '檔案驗證失敗（可能下載過程出錯），已刪除，請重新下載。',
      INCOMPLETE: '檔案沒有下載完整，請按「繼續下載」。',
      NETWORK: '網路連線失敗，請確認網路正常後按「繼續下載」。',
      HTTP: '下載來源暫時無法使用，請稍後再試。',
      ALREADY_DOWNLOADING: '這個模型正在下載中。',
      UNKNOWN: '下載失敗，請稍後再試。',
    } as Record<string, string>,
  },
  lora: {
    nav: 'LoRA',
    title: 'LoRA：讓 AI 學會角色或畫風',
    intro:
      'LoRA 是用一批圖片訓練出來的小檔案，套用後 AI 就會畫那個角色或那種畫風。可以匯入自己訓練的，或別人分享的。',
    import: '匯入 LoRA 檔案',
    importing: '匯入中…',
    importHint: '請選 .safetensors 檔。檔案只會複製到這台電腦，不會上傳。',
    imported: '已匯入「{name}」，到「繪圖」頁勾選就能使用。',
    empty: '還沒有匯入任何 LoRA。',
    train: {
      title: '用自己的圖片訓練',
      intro: '訓練需要 NVIDIA 顯示卡，一般電腦跑不動，所以改借用 Google 的免費電腦（Google Colab），需要登入 Google 帳號。',
      privacy: '注意：訓練用的圖片會上傳到 Google 的電腦，不再只留在你的電腦。不想外流的圖片請不要使用。',
      steps: [
        '準備 15 到 30 張同一個角色或同一種畫風的圖片，角度和背景盡量不同。',
        '用瀏覽器打開下面的網址，照著畫面說明按 ▶、選圖片。',
        '訓練完會自動下載一個 .safetensors 檔，回到這裡匯入。',
      ],
      copy: '複製網址',
      copied: '已複製 ✓',
    },
    size: '檔案大小 {mb} MB',
    trigger: '觸發詞：{trigger}',
    families: {
      sd1: '適用 SD 1.5 類模型（包含本軟體的動漫模型）',
      sdxl: '適用 SDXL 類模型',
      unknown: '無法判斷適用哪種模型',
    },
    pickerTitle: 'LoRA（角色或畫風）',
    pickerEmpty: '還沒有 LoRA。匯入後就能在這裡套用。',
    manage: '匯入或管理 LoRA',
    incompatible: '這個 LoRA 不適用目前的模型，生成時會略過。',
    strength: '強度 {value}',
    strengthLabel: '{name} 的強度',
    addTrigger: '在提示詞加上觸發詞「{trigger}」',
    errors: {
      NOT_SAFETENSORS: '這不是 .safetensors 檔，或檔案已損壞。',
      NOT_LORA: '這個檔案不是 LoRA。完整模型請放到「模型」頁顯示的資料夾。',
      INCOMPLETE_FILE: '檔案不完整，可能下載到一半，請重新下載。',
      TOO_LARGE: '檔案太大，看起來不是 LoRA，而是完整模型。',
      BAD_NAME: '檔名無法使用，請改名後再試一次。',
      IO: '無法儲存或刪除檔案，請確認硬碟空間足夠。',
      UNKNOWN: '操作失敗，請再試一次。',
    } as Record<string, string>,
  },
  welcome: {
    title: '歡迎使用本機 AI 繪圖',
    points: [
      '完全免費，不需要點數或訂閱。',
      '圖片在你自己的電腦上產生，不會上傳到網路。',
      '開始前，需要先下載一個 AI 模型（只要下載一次）。',
    ],
    tip: '不確定選哪個？想畫一般圖片選「Stable Diffusion 1.5」，想畫二次元動漫選「AAM AnyLoRA Anime Mix」，一般電腦都能使用。',
    start: '開始畫圖',
    skip: '先略過',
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
    reuseShort: '套用設定',
    download: '下載',
    saving: '儲存中…',
    saved: '已存到「下載項目」：{name}',
    saveFailed: '儲存失敗，請再試一次。',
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
