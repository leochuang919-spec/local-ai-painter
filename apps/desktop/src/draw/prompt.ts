import type { GeneratedImage, GenerationParams, ModelInfo } from '@lap/engine-api';
import { CATALOG, type CatalogEntry, type RecommendedSettings } from '../models/catalog';

/**
 * 組合提示詞：使用者只要寫「想畫什麼」，畫質詞與畫風詞在送出時自動補上。
 */

export type StyleId = 'none' | 'glow' | 'sunset' | 'night' | 'watercolor' | 'tv';

export interface StylePreset {
  id: StyleId;
  /** 加在提示詞後面的英文描述 */
  tags: string[];
}

export const STYLE_PRESETS: StylePreset[] = [
  {
    id: 'glow',
    tags: ['detailed illustration', 'beautiful detailed eyes', 'cinematic lighting', 'rim light', 'soft shading', 'depth of field'],
  },
  {
    id: 'sunset',
    tags: ['detailed illustration', 'golden hour', 'backlighting', 'warm sunlight', 'light particles', 'depth of field'],
  },
  {
    id: 'night',
    tags: ['detailed illustration', 'night', 'moonlight', 'city lights', 'dramatic lighting', 'depth of field'],
  },
  { id: 'watercolor', tags: ['watercolor', 'soft pastel colors', 'paper texture', 'delicate lines'] },
  { id: 'tv', tags: ['anime screencap', 'clean lineart', 'flat colors'] },
  { id: 'none', tags: [] },
];

export const DEFAULT_STYLE: StyleId = 'glow';

/** 沒有建議設定的模型使用的負面提示詞 */
export const DEFAULT_NEGATIVE =
  'nsfw, lowres, bad anatomy, bad hands, missing fingers, extra digit, fewer digits, text, error, cropped, worst quality, low quality, jpeg artifacts, signature, watermark, username, blurry';

/** 使用者在畫面上輸入的內容（與實際送給引擎的完整提示詞分開保存） */
export interface PromptInput {
  prompt: string;
  styleId: StyleId;
  autoQuality: boolean;
}

/** 歷史紀錄裡的圖片；舊紀錄沒有 input */
export type DrawnImage = GeneratedImage & { input?: PromptInput };

const splitTags = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/** 畫質詞 + 使用者的描述 + 畫風詞；使用者已經寫過的詞不重複加 */
export function composePrompt(input: PromptInput, rec?: RecommendedSettings): string {
  const text = input.prompt.trim().replace(/[,，\s]+$/, '');
  const style = STYLE_PRESETS.find((s) => s.id === input.styleId)?.tags ?? [];
  const used = new Set(splitTags(text).map((x) => x.toLowerCase()));
  const fresh = (tags: string[]) =>
    tags.filter((x) => {
      const k = x.toLowerCase();
      if (used.has(k)) return false;
      used.add(k);
      return true;
    });
  let quality = input.autoQuality ? splitTags(rec?.promptPrefix ?? '') : [];
  // 「動畫截圖」會和其他畫風互相抵消，選了別的畫風時拿掉
  if (style.length > 0 && input.styleId !== 'tv') quality = quality.filter((x) => x !== 'anime screencap');
  return [...fresh(quality), text, ...fresh(style)].filter(Boolean).join(', ');
}

/** 目前的模型都只看得懂英文；提示詞有中文時要提醒 */
export function hasChinese(text: string): boolean {
  return /[\u3400-\u9fff]/.test(text);
}

/** 用檔名找出引擎裡的模型對應到精選清單的哪一個 */
export function catalogFor(model: Pick<ModelInfo, 'id' | 'name'> | undefined): CatalogEntry | undefined {
  if (!model) return undefined;
  return CATALOG.find((m) => {
    const stem = m.file.replace(/\.[^.]+$/, '');
    return model.id.includes(stem) || model.name.includes(stem);
  });
}

export function defaultNegative(entry: CatalogEntry | undefined): string {
  return entry?.recommended?.negativePrompt ?? DEFAULT_NEGATIVE;
}

/** 提示詞裡有沒有這個詞（以逗號分隔比對） */
export function hasTag(prompt: string, tag: string): boolean {
  return splitTags(prompt).some((x) => x.toLowerCase() === tag.toLowerCase());
}

/** 加入或移除一個詞 */
export function toggleTag(prompt: string, tag: string): string {
  const tags = splitTags(prompt);
  return (
    hasTag(prompt, tag) ? tags.filter((x) => x.toLowerCase() !== tag.toLowerCase()) : [...tags, tag]
  ).join(', ');
}

/** 切換模型：套用新模型的建議設定；使用者自己改過的負面提示詞保留 */
export function applyModel(
  p: GenerationParams,
  next: ModelInfo,
  prev: ModelInfo | undefined,
  size: { w: number; h: number },
  samplers: string[],
): GenerationParams {
  const entry = catalogFor(next);
  const rec = entry?.recommended;
  const untouched = !p.negativePrompt.trim() || p.negativePrompt === defaultNegative(catalogFor(prev));
  return {
    ...p,
    modelId: next.id,
    width: rec?.width ?? size.w,
    height: rec?.height ?? size.h,
    steps: rec?.steps ?? 20,
    cfgScale: rec?.cfgScale ?? 7,
    sampler: rec && samplers.includes(rec.sampler) ? rec.sampler : (samplers.find((s) => s === 'euler_a') ?? p.sampler),
    negativePrompt: untouched ? defaultNegative(entry) : p.negativePrompt,
  };
}
