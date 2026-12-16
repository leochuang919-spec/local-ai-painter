/** Rust 後端 hardware_info 回傳的硬體資訊 */
export interface GpuInfo {
  name: string;
  vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'other' | string;
  vramMb: number | null;
}

export interface HardwareInfo {
  os: string;
  arch: string;
  cpuName: string;
  physicalCores: number | null;
  logicalCores: number;
  totalRamMb: number;
  availableRamMb: number;
  avx2: boolean;
  gpus: GpuInfo[];
  vulkanRuntime: boolean;
}

/** 建議的注意事項（文字在 i18n 的 hardware.notes） */
export type HardwareNote = 'lowRam' | 'veryLowRam' | 'noAvx2' | 'gpuLater' | 'cpuSlow' | 'noVulkan';

export interface Recommendation {
  /** gpu-high：可用 SDXL；gpu：顯示卡跑 SD1.5；cpu：一般 CPU；cpu-low：記憶體不足 */
  tier: 'gpu-high' | 'gpu' | 'cpu' | 'cpu-low';
  modelId: 'sd15' | 'sdxl';
  width: number;
  height: number;
  steps: number;
  useGpu: boolean;
  notes: HardwareNote[];
}

const GB = 1024;

/** 最適合畫圖的顯示卡：顯示記憶體最大的那張（不知道大小的不算） */
export function bestGpu(hw: HardwareInfo): GpuInfo | null {
  return (
    hw.gpus
      .filter((g) => g.vendor !== 'other' && g.vendor !== 'apple' && (g.vramMb ?? 0) > 0)
      .sort((a, b) => (b.vramMb ?? 0) - (a.vramMb ?? 0))[0] ?? null
  );
}

/** 顯示卡能不能拿來加速（需要 Vulkan 與至少 4 GB 顯示記憶體） */
export function gpuCapable(hw: HardwareInfo): boolean {
  const g = bestGpu(hw);
  return Boolean(g && hw.vulkanRuntime && (g.vramMb ?? 0) >= 4 * GB);
}

/**
 * 依硬體建議模型與設定。
 * @param gpuEngine 目前的引擎是否支援顯示卡加速（沒有時一律用 CPU 的建議）
 */
export function recommend(hw: HardwareInfo | null, opts: { gpuEngine: boolean }): Recommendation {
  const notes: HardwareNote[] = [];
  if (!hw) {
    return { tier: 'cpu', modelId: 'sd15', width: 512, height: 512, steps: 20, useGpu: false, notes: ['cpuSlow'] };
  }
  const ram = hw.totalRamMb;
  const gpu = bestGpu(hw);

  if (gpuCapable(hw) && gpu) {
    if (opts.gpuEngine) {
      const vram = gpu.vramMb ?? 0;
      if (vram >= 8 * GB && ram >= 16 * GB) {
        return { tier: 'gpu-high', modelId: 'sdxl', width: 1024, height: 1024, steps: 25, useGpu: true, notes };
      }
      return { tier: 'gpu', modelId: 'sd15', width: 512, height: 512, steps: 25, useGpu: true, notes };
    }
    notes.push('gpuLater');
  } else if (gpu && !hw.vulkanRuntime) {
    notes.push('noVulkan');
  }

  if (!hw.avx2) notes.push('noAvx2');
  if (ram > 0 && ram < 6 * GB) {
    notes.push('veryLowRam');
    return { tier: 'cpu-low', modelId: 'sd15', width: 256, height: 256, steps: 15, useGpu: false, notes };
  }
  if (ram > 0 && ram < 8 * GB) {
    notes.push('lowRam');
    return { tier: 'cpu-low', modelId: 'sd15', width: 384, height: 384, steps: 15, useGpu: false, notes };
  }
  notes.push('cpuSlow');
  return { tier: 'cpu', modelId: 'sd15', width: 512, height: 512, steps: 20, useGpu: false, notes };
}

export function formatRam(mb: number): string {
  return `${Math.round(mb / 1024)} GB`;
}

/** 手機預覽用的模擬硬體。?hw=gpu（有顯示卡）、?hw=low（記憶體少） */
export function mockHardware(kind: string | null): HardwareInfo {
  const base: HardwareInfo = {
    os: 'windows',
    arch: 'x86_64',
    cpuName: 'Intel(R) Core(TM) i5-10400 CPU @ 2.90GHz',
    physicalCores: 6,
    logicalCores: 12,
    totalRamMb: 16 * GB,
    availableRamMb: 9 * GB,
    avx2: true,
    gpus: [{ name: 'Intel(R) UHD Graphics 630', vendor: 'intel', vramMb: 128 }],
    vulkanRuntime: true,
  };
  if (kind === 'gpu') {
    return {
      ...base,
      totalRamMb: 32 * GB,
      gpus: [{ name: 'NVIDIA GeForce RTX 3060', vendor: 'nvidia', vramMb: 12 * GB }, ...base.gpus],
    };
  }
  if (kind === 'low') {
    return {
      ...base,
      cpuName: 'Intel(R) Celeron(R) N4020 CPU @ 1.10GHz',
      physicalCores: 2,
      logicalCores: 2,
      totalRamMb: 4 * GB,
      availableRamMb: 2 * GB,
      avx2: false,
      gpus: [],
    };
  }
  return base;
}
