import type { LoraSelection, ModelFamily } from '@lap/engine-api';

/** 已匯入的 LoRA（用一批圖片訓練出來的小檔案） */
export interface LoraFile {
  /** 檔名，同時是引擎使用的 id */
  file: string;
  name: string;
  sizeBytes: number;
  family: ModelFamily;
  /** 訓練時設定的觸發詞；提示詞要寫這個詞才會畫出角色或畫風 */
  trigger?: string | null;
}

/** LoRA 管理。桌面版由 Rust 後端實作；瀏覽器預覽用模擬版本。 */
export interface LoraStore {
  list(): Promise<LoraFile[]>;
  /** 失敗時 reject，錯誤訊息以代碼開頭（例如 NOT_LORA） */
  import(file: File): Promise<LoraFile>;
  remove(file: string): Promise<void>;
}

export interface LoraBridge {
  invoke<T>(
    cmd: string,
    args?: Record<string, unknown> | Uint8Array,
    options?: { headers: Record<string, string> },
  ): Promise<T>;
}

/** 一般 LoRA 是 10 到 300 MB；超過這個大小多半是選到完整模型 */
export const MAX_LORA_BYTES = 1024 ** 3;

export const DEFAULT_STRENGTH = 0.8;

export function desktopLoraStore(bridge: LoraBridge): LoraStore {
  return {
    list: () => bridge.invoke<LoraFile[]>('lora_list'),
    async import(file) {
      if (file.size > MAX_LORA_BYTES) throw new Error('TOO_LARGE');
      const bytes = new Uint8Array(await file.arrayBuffer());
      return bridge.invoke<LoraFile>('lora_import', bytes, {
        headers: { 'x-file-name': encodeURIComponent(file.name) },
      });
    },
    remove: (file) => bridge.invoke('lora_delete', { file }),
  };
}

/** 模擬的 LoRA 管理（手機預覽用）：不會真的讀取檔案內容 */
export function mockLoraStore(initial?: LoraFile[]): LoraStore {
  let files: LoraFile[] = initial ?? [
    { file: 'mock-character.safetensors', name: '模擬角色', sizeBytes: 37_861_176, family: 'sd1', trigger: 'mychar' },
    { file: 'mock-style-xl.safetensors', name: '模擬 SDXL 畫風', sizeBytes: 228_455_604, family: 'sdxl' },
  ];
  return {
    list: async () => files,
    async import(file) {
      if (!file.name.toLowerCase().endsWith('.safetensors')) throw new Error('NOT_SAFETENSORS');
      const added: LoraFile = {
        file: file.name,
        name: file.name.replace(/\.safetensors$/i, ''),
        sizeBytes: file.size,
        family: 'sd1',
      };
      files = [...files.filter((f) => f.file !== added.file), added];
      return added;
    },
    async remove(file) {
      files = files.filter((f) => f.file !== file);
    },
  };
}

/** 兩邊的種類都已知且不同時，才視為不相容 */
export function isCompatible(lora: LoraFile, model: ModelFamily): boolean {
  return lora.family === 'unknown' || model === 'unknown' || lora.family === model;
}

/** 只留下已安裝且適用於目前模型的 LoRA；其餘交給引擎會讓整張圖失敗 */
export function usableLoras(
  selected: LoraSelection[] | undefined,
  files: LoraFile[],
  model: ModelFamily,
): LoraSelection[] {
  return (selected ?? []).filter((s) => files.some((f) => f.file === s.id && isCompatible(f, model)));
}

/** 在提示詞最前面加上觸發詞（已經有的話不重複加） */
export function addTrigger(prompt: string, trigger: string): string {
  if (prompt.split(',').some((w) => w.trim() === trigger)) return prompt;
  return prompt.trim() ? `${trigger}, ${prompt}` : trigger;
}

/** 加上所有會套用的 LoRA 的觸發詞；對話頁看不到提示詞，所以要自動加 */
export function addTriggers(prompt: string, used: LoraSelection[], files: LoraFile[]): string {
  const triggers = used.map((s) => files.find((f) => f.file === s.id)?.trigger);
  return triggers.reduceRight<string>((p, t) => (t ? addTrigger(p, t) : p), prompt);
}
