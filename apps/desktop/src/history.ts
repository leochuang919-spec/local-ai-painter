import type { GeneratedImage } from '@lap/engine-api';

/**
 * 生成歷史紀錄。
 * 目前存放在瀏覽器的 localStorage（只保留最近的紀錄）；
 * 桌面版接上 Rust 後端後會改存 SQLite 與圖片檔。
 */
const KEY = 'lap.history.v1';
export const HISTORY_LIMIT = 50;

export interface HistoryStore {
  load(): GeneratedImage[];
  save(items: GeneratedImage[]): void;
}

export function localHistory(storage: Storage | undefined = globalThis.localStorage): HistoryStore {
  return {
    load() {
      try {
        const raw = storage?.getItem(KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? (parsed as GeneratedImage[]) : [];
      } catch {
        return [];
      }
    },
    save(items) {
      try {
        storage?.setItem(KEY, JSON.stringify(items.slice(0, HISTORY_LIMIT)));
      } catch {
        // 空間不足時略過，不影響生成
      }
    },
  };
}

export function memoryHistory(initial: GeneratedImage[] = []): HistoryStore {
  let items = initial;
  return {
    load: () => items,
    save: (next) => {
      items = next.slice(0, HISTORY_LIMIT);
    },
  };
}
