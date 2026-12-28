import type { StyleId } from './draw/prompt';

/** 記住使用者的選擇（存在這台電腦上），下次打開不用重選 */
export interface Prefs {
  modelId?: string;
  styleId?: StyleId;
  autoQuality?: boolean;
  /** 上次使用的畫圖方式 */
  view?: 'chat' | 'draw';
  /** 收藏的模型 */
  favorites?: string[];
}

const KEY = 'lap.prefs.v1';

export function loadPrefs(): Prefs {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Prefs) : {};
  } catch {
    return {};
  }
}

export function savePrefs(patch: Prefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadPrefs(), ...patch }));
  } catch {
    // 無法儲存時只是下次要重選，不影響使用
  }
}
