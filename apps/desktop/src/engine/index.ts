import type { EngineAdapter, EngineErrorCode, GeneratedImage, ModelInfo } from '@lap/engine-api';
import { MockEngine } from '@lap/mock-engine';
import { SdCppEngine, type FetchLike } from '@lap/sdcpp-engine';
import googleConfig from '../../../../catalog/google.json';
import { desktopAccount, mockAccount, type AccountProvider } from '../account/provider';
import { CATALOG } from '../models/catalog';
import { desktopModelStore, mockModelStore, type ModelStore } from '../models/store';

const ERROR_CODES: EngineErrorCode[] = [
  'OUT_OF_MEMORY',
  'MODEL_NOT_FOUND',
  'MODEL_INCOMPATIBLE',
  'ENGINE_CRASHED',
  'ENGINE_UNAVAILABLE',
  'UNKNOWN',
];

/**
 * 建立模擬引擎。網址參數（方便測試）：
 * - ?delay=200           每一步延遲 200 毫秒，模擬 CPU 慢速出圖
 * - ?fail=OUT_OF_MEMORY  注入錯誤情境
 */
export function createEngine(search: string, models?: ModelInfo[]): EngineAdapter {
  const q = new URLSearchParams(search);
  const delay = Number(q.get('delay'));
  const fail = q.get('fail') as EngineErrorCode | null;
  return new MockEngine({
    stepDelayMs: Number.isFinite(delay) && delay >= 0 && q.has('delay') ? delay : 60,
    failWith: fail && ERROR_CODES.includes(fail) ? fail : undefined,
    failAtStep: Number(q.get('failAt')) || 3,
    models,
  });
}

/** Rust 後端 engine_start 回傳的連線資訊 */
export interface EngineInfo {
  baseUrl: string;
  apiKey: string;
  backend: 'cpu' | 'vulkan' | 'cuda' | 'metal';
  modelsDir: string;
  logFile: string;
}

export interface DesktopBridge {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  listen<T>(event: string, handler: (e: { payload: T }) => void): Promise<() => void>;
  fetch: FetchLike;
}

export type EngineResolution =
  | {
      kind: 'ready';
      engine: EngineAdapter;
      modelsDir?: string;
      modelStore?: ModelStore;
      /** 讀取引擎紀錄（出錯時顯示） */
      readLog?: () => Promise<string>;
      /** 把圖片存到「下載項目」，回傳完整路徑 */
      saveImage?: (img: GeneratedImage) => Promise<string>;
      /** 帳號登入；還沒設定 Google 用戶端 ID 時沒有這項 */
      account?: AccountProvider;
    }
  | { kind: 'error'; reason: 'not-bundled' | 'start-failed'; detail: string };

export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** 載入 Tauri 的 API（只在桌面版執行時載入） */
export async function loadDesktopBridge(): Promise<DesktopBridge> {
  const [{ invoke }, { listen }, http] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/event'),
    import('@tauri-apps/plugin-http'),
  ]);
  return { invoke, listen, fetch: http.fetch as FetchLike };
}

/**
 * 選擇引擎：桌面版啟動 stable-diffusion.cpp；瀏覽器（手機預覽）使用模擬引擎與模擬的模型下載。
 */
export async function resolveEngine(
  search: string,
  bridge?: DesktopBridge | null,
): Promise<EngineResolution> {
  if (!bridge) {
    // 手機預覽：?welcome=1 模擬「還沒有任何模型」的首次啟動
    const fresh = new URLSearchParams(search).has('welcome');
    return {
      kind: 'ready',
      // 預覽的模型清單和精選清單一致，畫面才會和桌面版一樣
      engine: createEngine(
        search,
        fresh ? undefined : CATALOG.map((m) => ({ id: m.file, name: m.file, family: m.family, sizeBytes: m.sizeBytes, license: m.license })),
      ),
      modelStore: mockModelStore(fresh ? { installed: [] } : {}),
      account: mockAccount(),
    };
  }
  try {
    const info = await bridge.invoke<EngineInfo>('engine_start');
    return {
      kind: 'ready',
      engine: new SdCppEngine({
        baseUrl: info.baseUrl,
        apiKey: info.apiKey,
        backend: info.backend,
        fetch: bridge.fetch,
      }),
      modelsDir: info.modelsDir,
      modelStore: desktopModelStore(bridge),
      readLog: () => bridge.invoke<string>('engine_log'),
      saveImage: (img) => bridge.invoke<string>('image_save', { dataUrl: img.dataUrl, seed: img.seed }),
      account: googleConfig.clientId ? desktopAccount(bridge) : undefined,
    };
  } catch (e) {
    const detail = String(e);
    return {
      kind: 'error',
      reason: detail.includes('ENGINE_NOT_BUNDLED') ? 'not-bundled' : 'start-failed',
      detail,
    };
  }
}
