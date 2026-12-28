import { DOC_KEYS, writeDoc } from './account/docs';
import type { StyleId } from './draw/prompt';

/** 記住使用者的選擇，下次打開不用重選；登入帳號後會同步到其他電腦 */
export interface Prefs {
  modelId?: string;
  styleId?: StyleId;
  autoQuality?: boolean;
  /** 上次使用的畫圖方式 */
  view?: 'chat' | 'draw';
  /** 收藏的模型 */
  favorites?: string[];
}

const KEY = DOC_KEYS.prefs;

export function loadPrefs(): Prefs {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Prefs) : {};
  } catch {
    return {};
  }
}

export function savePrefs(patch: Prefs): void {
  writeDoc('prefs', JSON.stringify({ ...loadPrefs(), ...patch }));
}
