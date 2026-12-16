import { useEffect, useState } from 'react';
import { App } from './App';
import { createEngine, type EngineResolution } from './engine';
import { zhTW as t } from './i18n/zh-TW';

/** 啟動畫面：先準備引擎，失敗時顯示原因，並可改用模擬引擎 */
export function Root({ resolve, search }: { resolve: () => Promise<EngineResolution>; search: string }) {
  const [state, setState] = useState<EngineResolution | null>(null);

  useEffect(() => {
    let alive = true;
    void resolve().then((r) => alive && setState(r));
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

  return <App engine={state.engine} modelsDir={state.modelsDir} />;
}
