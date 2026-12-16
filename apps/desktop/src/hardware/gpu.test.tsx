// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MockEngine } from '@lap/mock-engine';
import { HardwareCard } from './HardwareCard';
import { mockHardware, recommend } from './recommend';
import { App } from '../App';
import { Root } from '../Root';
import { memoryHistory } from '../history';
import { mockModelStore } from '../models/store';
import { loadGpuMode, resolveEngine, saveGpuMode, type DesktopBridge, type EngineResolution } from '../engine';

const bridge = (invoke: DesktopBridge['invoke']): DesktopBridge => ({
  invoke,
  fetch: vi.fn(),
  listen: vi.fn().mockResolvedValue(() => {}),
});
const info = (backend: string, fallbackReason: string | null = null) => ({
  baseUrl: 'http://127.0.0.1:5555',
  apiKey: 'k',
  backend,
  modelsDir: 'm',
  logFile: 'l',
  fallbackReason,
});

beforeEach(() => localStorage.clear());

describe('顯示卡加速設定', () => {
  it('記住使用者選的模式', () => {
    expect(loadGpuMode()).toBe('auto');
    saveGpuMode('cpu');
    expect(loadGpuMode()).toBe('cpu');
    localStorage.setItem('lap.gpuMode.v1', 'weird');
    expect(loadGpuMode()).toBe('auto');
  });

  it('桌面版把模式傳給引擎，切換時用 engine_restart', async () => {
    const invoke = vi.fn(async (cmd: string) => (cmd === 'hardware_info' ? mockHardware('gpu') : info('vulkan')));
    const r = await resolveEngine('', bridge(invoke as DesktopBridge['invoke']), { mode: 'gpu' });
    expect(invoke).toHaveBeenCalledWith('engine_start', { mode: 'gpu' });
    expect(r).toMatchObject({ kind: 'ready', backend: 'vulkan', gpuEngine: true, gpuMode: 'gpu', fallbackReason: null });

    await resolveEngine('', bridge(invoke as DesktopBridge['invoke']), { mode: 'cpu', restart: true });
    expect(invoke).toHaveBeenCalledWith('engine_restart', { mode: 'cpu' });
  });

  it('顯示卡版失敗、改用 CPU 時回報原因', async () => {
    const invoke = vi.fn(async (cmd: string) =>
      cmd === 'hardware_info' ? mockHardware('gpu') : info('cpu', 'vulkan: 引擎提早結束'),
    );
    const r = await resolveEngine('', bridge(invoke as DesktopBridge['invoke']));
    expect(r).toMatchObject({ backend: 'cpu', gpuEngine: false, fallbackReason: 'vulkan: 引擎提早結束' });
  });

  it('手機預覽：有好顯示卡時模擬使用顯示卡', async () => {
    expect(await resolveEngine('?hw=gpu', null)).toMatchObject({ backend: 'vulkan', gpuEngine: true });
    expect(await resolveEngine('?hw=gpu', null, { mode: 'cpu' })).toMatchObject({ backend: 'cpu', gpuEngine: false });
    expect(await resolveEngine('', null)).toMatchObject({ backend: 'cpu' });
  });

  it('HardwareCard 顯示目前使用的方式，並可切換', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const h = mockHardware('gpu');
    render(
      <HardwareCard
        hardware={h}
        rec={recommend(h, { gpuEngine: true })}
        gpu={{ mode: 'auto', backend: 'vulkan', fallbackReason: null, onChange }}
      />,
    );
    expect(screen.getByText(/目前使用：顯示卡（Vulkan）/)).toBeInTheDocument();
    expect(screen.getByText('建議設定：Stable Diffusion XL 1.0，1024×1024，25 步')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('顯示卡加速'), '只用 CPU');
    expect(onChange).toHaveBeenCalledWith('cpu');
  });

  it('改用 CPU 時在繪圖頁提醒', async () => {
    render(
      <App
        engine={new MockEngine({ stepDelayMs: 0 })}
        history={memoryHistory()}
        gpu={{ mode: 'gpu', backend: 'cpu', fallbackReason: 'vulkan: boom', onChange: vi.fn() }}
      />,
    );
    expect(await screen.findByText(/顯示卡加速啟動失敗，已自動改用 CPU/)).toBeInTheDocument();
  });

  it('Root：切換模式會儲存並重新啟動引擎', async () => {
    localStorage.setItem('lap.welcomeDone.v1', '1');
    const user = userEvent.setup();
    const resolve = vi.fn(
      async (opts: { mode?: 'auto' | 'gpu' | 'cpu'; restart?: boolean } = {}): Promise<EngineResolution> => ({
        kind: 'ready',
        engine: new MockEngine({ stepDelayMs: 0 }),
        modelStore: mockModelStore(),
        hardware: mockHardware('gpu'),
        gpuEngine: opts.mode !== 'cpu',
        backend: opts.mode === 'cpu' ? 'cpu' : 'vulkan',
        gpuMode: opts.mode ?? 'auto',
      }),
    );
    render(<Root search="" resolve={resolve} />);
    await user.click(await screen.findByRole('button', { name: '模型' }));
    await user.selectOptions(screen.getByLabelText('顯示卡加速'), '只用 CPU');
    expect(resolve).toHaveBeenLastCalledWith({ mode: 'cpu', restart: true });
    expect(loadGpuMode()).toBe('cpu');
    await user.click(await screen.findByRole('button', { name: '模型' }));
    const card = screen.getByRole('region', { name: '你的電腦' });
    expect(within(card).getByText(/目前使用：處理器（CPU）/)).toBeInTheDocument();
  });
});

describe('畫完圖後確認顯示卡', () => {
  it('顯示卡版其實沒找到顯示卡時，畫完圖後改顯示 CPU 並提醒', async () => {
    localStorage.setItem('lap.welcomeDone.v1', '1');
    const user = userEvent.setup();
    const checkBackend = vi.fn(async () => ({ backend: 'cpu', fallbackReason: 'vulkan: 沒有找到可用的顯示卡' }));
    render(
      <Root
        search=""
        resolve={async () => ({
          kind: 'ready',
          engine: new MockEngine({ stepDelayMs: 0 }),
          modelStore: mockModelStore(),
          hardware: mockHardware('gpu'),
          gpuEngine: true,
          backend: 'vulkan',
          gpuMode: 'auto',
          checkBackend,
        })}
      />,
    );
    await user.type(await screen.findByLabelText('提示詞'), '貓');
    await user.click(screen.getByRole('button', { name: '開始生成' }));
    expect(await screen.findByText(/顯示卡加速啟動失敗，已自動改用 CPU/)).toBeInTheDocument();
    expect(checkBackend).toHaveBeenCalled();
  });
});
