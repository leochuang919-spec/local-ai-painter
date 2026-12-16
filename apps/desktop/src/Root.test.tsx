// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { EngineAdapter } from '@lap/engine-api';
import { MockEngine } from '@lap/mock-engine';
import { SdCppEngine } from '@lap/sdcpp-engine';
import { Root } from './Root';
import { App } from './App';
import { memoryHistory } from './history';
import { resolveEngine, type DesktopBridge } from './engine';

const bridge = (invoke: DesktopBridge['invoke']): DesktopBridge => ({ invoke, fetch: vi.fn() });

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
    expect(screen.getByLabelText('模型')).toHaveValue('mock-sd15');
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
});
