import catalogJson from '../../../../catalog/models.json';
import type { ModelFamily } from '@lap/engine-api';

/** 精選模型清單（與 Rust 後端共用同一個 catalog/models.json） */
export interface CatalogEntry {
  id: string;
  name: string;
  family: ModelFamily;
  /** 畫風分類，供模型卡片篩選 */
  style: 'anime' | 'general';
  file: string;
  sizeBytes: number;
  license: string;
  licenseUrl: string;
  description: string;
  usageNotice: string;
  minRamGB: number;
  recommendedFor: 'cpu' | 'gpu';
  /** 模型作者或我們測試過的建議設定（顯示在模型卡上） */
  recommended?: RecommendedSettings;
}

export interface RecommendedSettings {
  sampler: string;
  steps: number;
  cfgScale: number;
  width: number;
  height: number;
  /** 建議放在提示詞最前面的文字 */
  promptPrefix: string;
  negativePrompt: string;
}

export const CATALOG: CatalogEntry[] = catalogJson.models as CatalogEntry[];

export function formatGB(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}
