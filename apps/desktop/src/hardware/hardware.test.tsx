// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MockEngine } from '@lap/mock-engine';
import { bestGpu, gpuCapable, mockHardware, recommend, type HardwareInfo } from './recommend';
import { HardwareCard } from './HardwareCard';
import { App, pickModel } from '../App';
import { memoryHistory } from '../history';
import { ModelsPage } from '../models/ModelsPage';
import { mockModelStore } from '../models/store';
import { resolveEngine, type DesktopBridge } from '../engine';

const GB = 1024;
const hw = (over: Partial<HardwareInfo> = {}): HardwareInfo => ({
  ...mockHardware(null),
  gpus: [],
  ...over,
});

describe('recommend（依硬體建議設定）', () => {
  it('一般電腦（16 GB、沒有獨立顯示卡）：SD1.5、512×512、20 步', () => {
    const r = recommend(hw(), { gpuEngine: false });
    expect(r).toMatchObject({ tier: 'cpu', modelId: 'sd15', width: 512, height: 512, steps: 20, useGpu: false });
    expect(r.notes).toContain('cpuSlow');
  });

  it('記憶體少：縮小尺寸並提醒', () => {
    expect(recommend(hw({ totalRamMb: 7 * GB }), { gpuEngine: false })).toMatchObject({
      tier: 'cpu-low',
      width: 384,
      notes: ['lowRam'],
    });
    const low = recommend(mockHardware('low'), { gpuEngine: false });
    expect(low).toMatchObject({ tier: 'cpu-low', width: 256, steps: 15 });
    expect(low.notes).toEqual(['noAvx2', 'veryLowRam']);
  });

  it('有強顯示卡、而且引擎支援顯示卡：建議 SDXL 1024×1024', () => {
    const strong = mockHardware('gpu');
    expect(recommend(strong, { gpuEngine: true })).toMatchObject({
      tier: 'gpu-high',
      modelId: 'sdxl',
      width: 1024,
      useGpu: true,
    });
    // 記憶體只有 8 GB 時，即使顯示卡夠強也先用 SD1.5
    expect(recommend({ ...strong, totalRamMb: 8 * GB }, { gpuEngine: true })).toMatchObject({ tier: 'gpu', modelId: 'sd15' });
  });

  it('引擎還不支援顯示卡時，用 CPU 設定並告知之後會支援', () => {
    const r = recommend(mockHardware('gpu'), { gpuEngine: false });
    expect(r).toMatchObject({ tier: 'cpu', useGpu: false });
    expect(r.notes).toContain('gpuLater');
  });

  it('顯示卡太小、或沒有 Vulkan 時不用顯示卡', () => {
    const small = hw({ gpus: [{ name: 'NVIDIA GeForce GT 1030', vendor: 'nvidia', vramMb: 2 * GB }] });
    expect(gpuCapable(small)).toBe(false);
    const noVk = hw({ vulkanRuntime: false, gpus: [{ name: 'AMD Radeon RX 6600', vendor: 'amd', vramMb: 8 * GB }] });
    expect(gpuCapable(noVk)).toBe(false);
    expect(recommend(noVk, { gpuEngine: true }).notes).toContain('noVulkan');
  });

  it('選顯示記憶體最大的顯示卡', () => {
    expect(bestGpu(mockHardware('gpu'))?.name).toBe('NVIDIA GeForce RTX 3060');
    expect(bestGpu(hw())).toBeNull();
  });

  it('偵測失敗時用保守設定', () => {
    expect(recommend(null, { gpuEngine: true })).toMatchObject({ tier: 'cpu', width: 512, useGpu: false });
  });
});

describe('HardwareCard', () => {
  it('顯示處理器、記憶體、顯示卡與建議', () => {
    const h = mockHardware('gpu');
    render(<HardwareCard hardware={h} rec={recommend(h, { gpuEngine: false })} />);
    const card = screen.getByRole('region', { name: '你的電腦' });
    expect(within(card).getByText(/i5-10400.*6 核心/)).toBeInTheDocument();
    expect(within(card).getByText('32 GB')).toBeInTheDocument();
    expect(within(card).getByText(/RTX 3060（顯示記憶體 12 GB）/)).toBeInTheDocument();
    expect(within(card).getByText('建議設定：Stable Diffusion 1.5，512×512，20 步')).toBeInTheDocument();
    expect(within(card).getByText(/偵測到可以加速的顯示卡/)).toBeInTheDocument();
  });

  it('偵測不到硬體時說明會用一般設定', () => {
    render(<HardwareCard hardware={null} rec={recommend(null, { gpuEngine: false })} />);
    expect(screen.getByText(/無法偵測你的電腦硬體/)).toBeInTheDocument();
  });
});

describe('套用建議', () => {
  it('pickModel 依 catalog 檔名找出推薦模型', () => {
    const models = [
      { id: 'v1-5-pruned-emaonly', name: 'v1-5-pruned-emaonly', family: 'sd1' as const },
      { id: 'sd_xl_base_1.0', name: 'sd_xl_base_1.0', family: 'sdxl' as const },
    ];
    expect(pickModel(models, 'sdxl')).toBe('sd_xl_base_1.0');
    expect(pickModel(models, 'sd15')).toBe('v1-5-pruned-emaonly');
    expect(pickModel(models.slice(0, 1), 'sdxl')).toBe('v1-5-pruned-emaonly');
    expect(pickModel([], 'sdxl')).toBe('');
  });

  it('App 一開始就套用建議的尺寸與步數', async () => {
    const h = mockHardware('low');
    render(
      <App
        engine={new MockEngine({ stepDelayMs: 0 })}
        history={memoryHistory()}
        hardware={h}
        recommendation={recommend(h, { gpuEngine: false })}
      />,
    );
    expect(await screen.findByText('已依你的電腦自動設定：256×256、15 步')).toBeInTheDocument();
    expect(screen.getByLabelText('步數')).toHaveValue(15);
  });

  it('模型頁標示推薦模型，並提醒記憶體不夠的模型', async () => {
    render(<ModelsPage store={mockModelStore({ installed: [] })} recommendedId="sd15" totalRamMb={8 * GB} />);
    const sd15 = screen.getByRole('listitem', { name: 'Stable Diffusion 1.5' });
    const sdxl = screen.getByRole('listitem', { name: 'Stable Diffusion XL 1.0' });
    expect(within(sd15).getByText('推薦給你的電腦')).toBeInTheDocument();
    expect(within(sd15).queryByText(/可能不夠/)).not.toBeInTheDocument();
    expect(within(sdxl).queryByText('推薦給你的電腦')).not.toBeInTheDocument();
    expect(within(sdxl).getByText('你的電腦記憶體（8 GB）可能不夠，建議 16 GB 以上。')).toBeInTheDocument();
  });
});

describe('resolveEngine 硬體偵測', () => {
  const engineInfo = { baseUrl: 'http://127.0.0.1:5555', apiKey: 'k', backend: 'cpu', modelsDir: 'm', logFile: 'l' };
  const bridge = (invoke: DesktopBridge['invoke']): DesktopBridge => ({
    invoke,
    fetch: vi.fn(),
    listen: vi.fn().mockResolvedValue(() => {}),
  });

  it('桌面版同時啟動引擎與偵測硬體', async () => {
    const h = mockHardware('gpu');
    const invoke = vi.fn(async (cmd: string) => (cmd === 'hardware_info' ? h : engineInfo));
    const r = await resolveEngine('', bridge(invoke as DesktopBridge['invoke']));
    expect(invoke).toHaveBeenCalledWith('hardware_info');
    expect(r).toMatchObject({ kind: 'ready', hardware: h, gpuEngine: false });
  });

  it('硬體偵測失敗不影響啟動', async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'hardware_info') throw new Error('boom');
      return engineInfo;
    });
    const r = await resolveEngine('', bridge(invoke as DesktopBridge['invoke']));
    expect(r).toMatchObject({ kind: 'ready', hardware: null });
  });

  it('手機預覽可用 ?hw= 模擬不同電腦', async () => {
    const r = await resolveEngine('?hw=low', null);
    expect(r.kind === 'ready' && r.hardware?.totalRamMb).toBe(4 * GB);
  });
});
