import type { EngineAdapter, EngineErrorCode } from '@lap/engine-api';
import { MockEngine } from '@lap/mock-engine';
import { SdCppEngine, type FetchLike } from '@lap/sdcpp-engine';
import { desktopModelStore, mockModelStore, type ModelStore } from '../models/store';
import { mockHardware, type HardwareInfo } from '../hardware/recommend';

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
export function createEngine(search: string): EngineAdapter {
  const q = new URLSearchParams(search);
  const delay = Number(q.get('delay'));
  const fail = q.get('fail') as EngineErrorCode | null;
  return new MockEngine({
    stepDelayMs: Number.isFinite(delay) && delay >= 0 && q.has('delay') ? delay : 60,
    failWith: fail && ERROR_CODES.includes(fail) ? fail : undefined,
    failAtStep: Number(q.get('failAt')) || 3,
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
      /** 偵測到的硬體；偵測失敗時為 null */
      hardware?: HardwareInfo | null;
      /** 引擎是否使用顯示卡加速 */
      gpuEngine?: boolean;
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
    // 手機預覽：?welcome=1 模擬「還沒有任何模型」的首次啟動；?hw=gpu、?hw=low 模擬不同電腦
    const q = new URLSearchParams(search);
    return {
      kind: 'ready',
      engine: createEngine(search),
      modelStore: mockModelStore(q.has('welcome') ? { installed: [] } : {}),
      hardware: mockHardware(q.get('hw')),
      gpuEngine: false,
    };
  }
  try {
    const [info, hardware] = await Promise.all([
      bridge.invoke<EngineInfo>('engine_start'),
      bridge.invoke<HardwareInfo>('hardware_info').catch(() => null),
    ]);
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
      hardware,
      gpuEngine: info.backend !== 'cpu',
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
