import { useEffect, useState } from 'react';
import { App } from './App';
import { createEngine, saveGpuMode, type EngineResolution, type GpuMode, type ResolveOptions } from './engine';
import { zhTW as t } from './i18n/zh-TW';
import { Welcome } from './models/Welcome';
import { recommend } from './hardware/recommend';

const WELCOME_KEY = 'lap.welcomeDone.v1';

/** 啟動畫面：先準備引擎，失敗時顯示原因，並可改用模擬引擎 */
export function Root({
  resolve,
  search,
}: {
  resolve: (opts?: ResolveOptions) => Promise<EngineResolution>;
  search: string;
}) {
  const [state, setState] = useState<EngineResolution | null>(null);
  const [welcome, setWelcome] = useState(false);

  useEffect(() => {
    let alive = true;
    void resolve().then(async (r) => {
      if (!alive) return;
      // 第一次使用且沒有任何模型時，顯示首次啟動引導
      if (r.kind === 'ready' && r.modelStore && !localStorage.getItem(WELCOME_KEY)) {
        const list = await r.modelStore.status().catch(() => []);
        if (alive && !list.some((m) => m.installed)) setWelcome(true);
      }
      if (alive) setState(r);
    });
    return () => {
      alive = false;
    };
  }, [resolve]);

  if (!state) {
    return (
      <div className="startup">
        <h1>{t.appTitle}</h1>
        <p>{t.startup.starting}</p>
      </div>
    );
  }

  if (state.kind === 'error') {
    return (
      <div className="startup">
        <h1>{t.appTitle}</h1>
        <p role="alert" className="error">
          {state.reason === 'not-bundled' ? t.startup.notBundled : t.startup.failed}
        </p>
        <details>
          <summary>{t.startup.details}</summary>
          <pre className="log">{state.detail}</pre>
        </details>
        <div className="row">
          <button type="button" className="primary" onClick={() => {
              setState(null);
              void resolve().then(setState);
            }}>
            {t.startup.retry}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => setState({ kind: 'ready', engine: createEngine(search) })}
          >
            {t.startup.useMock}
          </button>
        </div>
      </div>
    );
  }

  const hardware = state.hardware ?? null;
  const recheck = async () => {
    const now = await state.checkBackend?.().catch(() => null);
    if (now && now.backend !== state.backend) {
      setState((s) =>
        s && s.kind === 'ready'
          ? { ...s, backend: now.backend, gpuEngine: now.backend !== 'cpu', fallbackReason: now.fallbackReason }
          : s,
      );
    }
  };
  const switchGpu = (mode: GpuMode) => {
    saveGpuMode(mode);
    setState(null);
    void resolve({ mode, restart: true }).then(setState);
  };
  const rec = recommend(hardware, { gpuEngine: Boolean(state.gpuEngine) });

  if (welcome && state.modelStore) {
    const engine = state.engine;
    return (
      <Welcome
        store={state.modelStore}
        hardware={hardware}
        recommendation={rec}
        onChanged={() => void engine.refreshModels?.().catch(() => undefined)}
        onDone={() => {
          localStorage.setItem(WELCOME_KEY, '1');
          setWelcome(false);
        }}
      />
    );
  }

  return (
    <App
      engine={state.engine}
      modelsDir={state.modelsDir}
      modelStore={state.modelStore}
      hardware={hardware}
      recommendation={rec}
      gpu={
        state.gpuMode
          ? {
              mode: state.gpuMode,
              backend: state.backend ?? 'cpu',
              fallbackReason: state.fallbackReason ?? null,
              onChange: switchGpu,
              onGenerated: () => void recheck(),
            }
          : undefined
      }
    />
  );
}
