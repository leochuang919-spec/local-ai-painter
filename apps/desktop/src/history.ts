import type { DrawnImage } from './draw/prompt';

/**
 * 生成歷史紀錄。
 * 目前存放在瀏覽器的 localStorage（只保留最近的紀錄）；
 * 桌面版接上 Rust 後端後會改存 SQLite 與圖片檔。
 */
const KEY = 'lap.history.v1';
export const HISTORY_LIMIT = 50;

export interface HistoryStore {
  load(): DrawnImage[];
  save(items: DrawnImage[]): void;
}

export function localHistory(storage: Storage | undefined = globalThis.localStorage): HistoryStore {
  return {
    load() {
      try {
        const raw = storage?.getItem(KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? (parsed as DrawnImage[]) : [];
      } catch {
        return [];
      }
    },
    save(items) {
      // 空間不足時從最舊的開始捨棄，確保新畫好的圖一定留得住
      for (let keep = Math.min(items.length, HISTORY_LIMIT); keep >= 0; keep--) {
        try {
          storage?.setItem(KEY, JSON.stringify(items.slice(0, keep)));
          return;
        } catch {
          // 再少留一張試試
        }
      }
    },
  };
}

export function memoryHistory(initial: DrawnImage[] = []): HistoryStore {
  let items = initial;
  return {
    load: () => items,
    save: (next) => {
      items = next.slice(0, HISTORY_LIMIT);
    },
  };
}
