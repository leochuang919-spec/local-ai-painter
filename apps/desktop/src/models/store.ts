import { CATALOG } from './catalog';

export interface ModelStatus {
  id: string;
  installed: boolean;
  partialBytes: number;
  downloading: boolean;
}

export interface DownloadProgress {
  id: string;
  downloaded: number;
  total: number;
}

/** 模型下載與管理。桌面版由 Rust 後端實作；瀏覽器預覽用模擬版本。 */
export interface ModelStore {
  status(): Promise<ModelStatus[]>;
  /** 下載完成時 resolve；取消或失敗時 reject（錯誤訊息以代碼開頭，例如 CANCELLED） */
  download(id: string, onProgress: (p: DownloadProgress) => void): Promise<void>;
  cancel(id: string): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface StoreBridge {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  listen<T>(event: string, handler: (e: { payload: T }) => void): Promise<() => void>;
}

export function desktopModelStore(bridge: StoreBridge): ModelStore {
  return {
    status: () => bridge.invoke<ModelStatus[]>('catalog_status'),
    async download(id, onProgress) {
      const unlisten = await bridge.listen<DownloadProgress>('model-download-progress', (e) => {
        if (e.payload.id === id) onProgress(e.payload);
      });
      try {
        await bridge.invoke('model_download', { id });
      } catch (e) {
        throw new Error(String(e));
      } finally {
        unlisten();
      }
    },
    cancel: (id) => bridge.invoke('model_cancel', { id }),
    remove: (id) => bridge.invoke('model_delete', { id }),
  };
}

/**
 * 模擬的模型管理（手機預覽用）：下載以約 4 秒模擬完成，不會真的下載。
 */
export function mockModelStore(opts: { installed?: string[]; durationMs?: number } = {}): ModelStore {
  const installed = new Set(opts.installed ?? CATALOG.map((m) => m.id));
  const partial = new Map<string, number>();
  const active = new Map<string, () => void>();
  const duration = opts.durationMs ?? 4000;

  return {
    async status() {
      return CATALOG.map((m) => ({
        id: m.id,
        installed: installed.has(m.id),
        partialBytes: partial.get(m.id) ?? 0,
        downloading: active.has(m.id),
      }));
    },
    download(id, onProgress) {
      const m = CATALOG.find((x) => x.id === id);
      if (!m) return Promise.reject(new Error(`UNKNOWN_MODEL: ${id}`));
      return new Promise<void>((resolve, reject) => {
        const steps = 20;
        let i = Math.round(((partial.get(id) ?? 0) / m.sizeBytes) * steps);
        const timer = setInterval(() => {
          i += 1;
          const downloaded = Math.min(m.sizeBytes, Math.round((m.sizeBytes * i) / steps));
          partial.set(id, downloaded);
          onProgress({ id, downloaded, total: m.sizeBytes });
          if (i >= steps) {
            clearInterval(timer);
            active.delete(id);
            partial.delete(id);
            installed.add(id);
            resolve();
          }
        }, duration / steps);
        active.set(id, () => {
          clearInterval(timer);
          active.delete(id);
          reject(new Error('CANCELLED'));
        });
      });
    },
    async cancel(id) {
      active.get(id)?.();
    },
    async remove(id) {
      installed.delete(id);
      partial.delete(id);
    },
  };
}

/** 把後端錯誤轉成介面用的代碼 */
export function downloadErrorCode(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.split(/[:\s]/)[0] ?? 'UNKNOWN';
}
