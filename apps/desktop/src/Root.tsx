import { useEffect, useRef, useState } from 'react';
import { openSession, type AccountControl, type Session } from './account/session';
import { App, type View } from './App';
import { createEngine, type EngineResolution } from './engine';
import { zhTW as t } from './i18n/zh-TW';
import { Welcome } from './models/Welcome';

const WELCOME_KEY = 'lap.welcomeDone.v1';

/** 啟動畫面：先準備引擎，失敗時顯示原因，並可改用模擬引擎 */
export function Root({ resolve, search }: { resolve: () => Promise<EngineResolution>; search: string }) {
  const [state, setState] = useState<EngineResolution | null>(null);
  const [welcome, setWelcome] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [firstView, setFirstView] = useState<View>();
  const provider = state?.kind === 'ready' ? state.account : undefined;
  const sessionRef = useRef<Session | null>(null);

  // 引擎準備好後，打開目前帳號的歷史紀錄
  const ready = state?.kind === 'ready';
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void openSession(provider).then((s) => {
      if (!alive) return s.close();
      sessionRef.current = s;
      setSession(s);
    });
    return () => {
      alive = false;
      sessionRef.current?.close();
      sessionRef.current = null;
    };
  }, [ready, provider]);

  /** 登入或登出後，換成另一個帳號的紀錄 */
  const switchAccount = async () => {
    // 先停掉上一個帳號的同步，才不會寫錯帳號
    sessionRef.current?.close();
    const next = await openSession(provider);
    sessionRef.current = next;
    setFirstView('account');
    setSession(next);
  };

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

  if (!state || (state.kind === 'ready' && !session)) {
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

  if (welcome && state.modelStore) {
    const engine = state.engine;
    return (
      <Welcome
        store={state.modelStore}
        onChanged={() => void engine.refreshModels?.().catch(() => undefined)}
        onDone={() => {
          localStorage.setItem(WELCOME_KEY, '1');
          setWelcome(false);
        }}
      />
    );
  }

  const account: AccountControl | undefined = provider && {
    user: session!.user,
    sync: session!.sync,
    guestCount: session!.guestCount,
    importGuest: session!.importGuest,
    signIn: async () => {
      await provider.signIn();
      await switchAccount();
    },
    cancelSignIn: () => provider.cancelSignIn(),
    signOut: async () => {
      await provider.signOut();
      await switchAccount();
    },
  };

  return (
    <App
      // 換帳號時整個重來，不會混到上一個帳號的圖
      key={session!.user?.id ?? 'guest'}
      engine={state.engine}
      history={session!.history}
      modelsDir={state.modelsDir}
      modelStore={state.modelStore}
      readLog={state.readLog}
      saveImage={state.saveImage}
      account={account}
      initialView={firstView}
    />
  );
}
