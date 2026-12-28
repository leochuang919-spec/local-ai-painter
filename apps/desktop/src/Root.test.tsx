// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { EngineAdapter } from '@lap/engine-api';
import { MockEngine } from '@lap/mock-engine';
import { SdCppEngine } from '@lap/sdcpp-engine';
import { Root } from './Root';
import { App } from './App';
import { memoryHistory } from './history';
import { resolveEngine, type DesktopBridge } from './engine';
import { mockModelStore } from './models/store';

const bridge = (invoke: DesktopBridge['invoke']): DesktopBridge => ({ invoke, fetch: vi.fn(), listen: vi.fn().mockResolvedValue(() => {}) });

describe('resolveEngine', () => {
  it('uses the mock engine in the browser', async () => {
    const r = await resolveEngine('', null);
    expect(r.kind === 'ready' && r.engine).toBeInstanceOf(MockEngine);
  });

  it('starts the real engine on the desktop', async () => {
    const invoke = vi.fn().mockResolvedValue({
      baseUrl: 'http://127.0.0.1:5555',
      apiKey: 'k',
      backend: 'cpu',
      modelsDir: 'C:\\models',
      logFile: 'x.log',
    });
    const r = await resolveEngine('', bridge(invoke as DesktopBridge['invoke']));
    expect(invoke).toHaveBeenCalledWith('engine_start');
    expect(r).toMatchObject({ kind: 'ready', modelsDir: 'C:\\models' });
    expect(r.kind === 'ready' && r.engine).toBeInstanceOf(SdCppEngine);

    // 下載圖片交給後端存到「下載項目」
    invoke.mockResolvedValueOnce('/Users/me/Downloads/ai-9.png');
    const saved = r.kind === 'ready' && (await r.saveImage!({ dataUrl: 'data:image/png;base64,AA==', seed: 9 } as never));
    expect(invoke).toHaveBeenLastCalledWith('image_save', { dataUrl: 'data:image/png;base64,AA==', seed: 9 });
    expect(saved).toBe('/Users/me/Downloads/ai-9.png');
  });

  it('reports a missing engine binary', async () => {
    const invoke = vi.fn().mockRejectedValue('ENGINE_NOT_BUNDLED');
    const r = await resolveEngine('', bridge(invoke as DesktopBridge['invoke']));
    expect(r).toMatchObject({ kind: 'error', reason: 'not-bundled' });
  });
});

describe('Root', () => {
  it('shows a startup error and can fall back to the mock engine', async () => {
    const user = userEvent.setup();
    render(
      <Root
        search=""
        resolve={async () => ({ kind: 'error', reason: 'start-failed', detail: 'ENGINE_START_FAILED: boom' })}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('繪圖引擎啟動失敗');
    expect(screen.getByText('ENGINE_START_FAILED: boom')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /改用模擬引擎/ }));
    expect(await screen.findByText(/模擬引擎（開發預覽/)).toBeInTheDocument();
  });
});

describe('App with no models', () => {
  it('tells the user where to put model files and refreshes the list', async () => {
    const user = userEvent.setup();
    const base = new MockEngine({ stepDelayMs: 0 });
    let models: Awaited<ReturnType<EngineAdapter['listModels']>> = [];
    const engine: EngineAdapter = {
      kind: 'sdcpp',
      getCapabilities: () => base.getCapabilities(),
      listModels: async () => models,
      generate: (p, cb) => base.generate(p, cb),
    };
    render(<App engine={engine} history={memoryHistory()} modelsDir="C:\Users\me\models" />);
    expect(await screen.findByText('還沒有安裝任何模型')).toBeInTheDocument();
    expect(screen.getByText('C:\\Users\\me\\models')).toBeInTheDocument();

    models = [{ id: 'mock-sd15', name: 'SD 1.5', family: 'sd1' }];
    await user.click(screen.getByRole('button', { name: '重新整理' }));
    expect(screen.queryByText('還沒有安裝任何模型')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'SD 1.5' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows an error when the engine cannot be reached', async () => {
    const engine: EngineAdapter = {
      kind: 'sdcpp',
      getCapabilities: async () => {
        throw Object.assign(new Error('x'), { code: 'ENGINE_UNAVAILABLE' });
      },
      listModels: async () => [],
      generate: () => {
        throw new Error('unused');
      },
    };
    render(<App engine={engine} history={memoryHistory()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('繪圖引擎尚未啟動');
  });

  it('shows technical details for engine errors', async () => {
    const engine: EngineAdapter = {
      kind: 'sdcpp',
      getCapabilities: async () => {
        throw Object.assign(new Error('x'), { code: 'UNKNOWN', detail: 'HTTP 403: Request origin is not allowed' });
      },
      listModels: async () => [],
      generate: () => {
        throw new Error('unused');
      },
    };
    render(<App engine={engine} history={memoryHistory()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('發生未知錯誤');
    expect(screen.getByText('HTTP 403: Request origin is not allowed')).toBeInTheDocument();
  });
});

describe('首次啟動引導', () => {
  it('第一次使用且沒有模型時顯示引導，略過後記住不再顯示', async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const resolve = async () => ({
      kind: 'ready' as const,
      engine: new MockEngine({ stepDelayMs: 0 }),
      modelStore: mockModelStore({ installed: [] }),
    });
    const { unmount } = render(<Root search="" resolve={resolve} />);
    expect(await screen.findByRole('heading', { name: '歡迎使用本機 AI 繪圖' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '先略過' }));
    expect(await screen.findByRole('button', { name: '開始生成' })).toBeInTheDocument();
    unmount();

    render(<Root search="" resolve={resolve} />);
    expect(await screen.findByRole('button', { name: '開始生成' })).toBeInTheDocument();
    expect(screen.queryByText('歡迎使用本機 AI 繪圖')).not.toBeInTheDocument();
  });

  it('已經有模型時不顯示引導', async () => {
    localStorage.clear();
    render(
      <Root
        search=""
        resolve={async () => ({
          kind: 'ready',
          engine: new MockEngine({ stepDelayMs: 0 }),
          modelStore: mockModelStore({ installed: ['sd15'] }),
        })}
      />,
    );
    expect(await screen.findByRole('button', { name: '開始生成' })).toBeInTheDocument();
    expect(screen.queryByText('歡迎使用本機 AI 繪圖')).not.toBeInTheDocument();
  });
});

describe('App 模型頁', () => {
  it('從主選單切到模型頁，下載完成後通知引擎重新掃描', async () => {
    const user = userEvent.setup();
    const engine = new MockEngine({ stepDelayMs: 0 });
    const refresh = vi.fn(async () => {});
    Object.assign(engine, { refreshModels: refresh });
    render(
      <App engine={engine} history={memoryHistory()} modelStore={mockModelStore({ installed: [], durationMs: 40 })} />,
    );
    await user.click(screen.getByRole('button', { name: '模型' }));
    expect(screen.getByRole('button', { name: '模型' })).toHaveAttribute('aria-current', 'page');
    const card = await screen.findByRole('listitem', { name: /Stable Diffusion 1\.5/ });
    await user.click(within(card).getByRole('button', { name: '下載' }));
    await user.click(within(card).getByRole('checkbox'));
    await user.click(within(card).getByRole('button', { name: '開始下載' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: '繪圖' }));
    expect(screen.getByRole('button', { name: '開始生成' })).toBeVisible();
  });
});

describe('生成失敗時顯示引擎紀錄', () => {
  it('附上錯誤細節與引擎紀錄的最後一段', async () => {
    const user = userEvent.setup();
    const engine = new MockEngine({ stepDelayMs: 0, failWith: 'ENGINE_CRASHED', failAtStep: 1 });
    const readLog = vi.fn(async () => '引擎已結束：signal 6\nggml_metal_init: error');
    render(<App engine={engine} history={memoryHistory()} readLog={readLog} />);
    await user.type(await screen.findByLabelText('提示詞'), '貓');
    await user.click(screen.getByRole('button', { name: '開始生成' }));
    expect(await screen.findByText(/ggml_metal_init: error/)).toBeInTheDocument();
    expect(readLog).toHaveBeenCalledTimes(1);
  });
});
