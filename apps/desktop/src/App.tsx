import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_PARAMS,
  validateParams,
  type EngineAdapter,
  type EngineCapabilities,
  type EngineError,
  type GeneratedImage,
  type GenerationJob,
  type GenerationParams,
  type JobProgress,
  type ModelInfo,
} from '@lap/engine-api';
import { GenerateForm } from './components/GenerateForm';
import { ProgressBar } from './components/ProgressBar';
import { ImageGrid, type SaveImage } from './components/ImageGrid';
import { localHistory, type HistoryStore } from './history';
import { zhTW as t } from './i18n/zh-TW';
import { ModelsPage } from './models/ModelsPage';
import type { ModelStore } from './models/store';

export interface AppProps {
  engine: EngineAdapter;
  history?: HistoryStore;
  /** 真實引擎的模型資料夾；沒有模型時告訴使用者要放在哪裡 */
  modelsDir?: string;
  /** 模型下載與管理；沒有時不顯示「模型」頁 */
  modelStore?: ModelStore;
  /** 讀取引擎紀錄；生成失敗時附在技術細節裡 */
  readLog?: () => Promise<string>;
  /** 把圖片存到「下載項目」（桌面版）；沒有時用瀏覽器的下載連結 */
  saveImage?: SaveImage;
}

export function App({ engine, history: historyStore, modelsDir, modelStore, readLog, saveImage }: AppProps) {
  const [view, setView] = useState<'draw' | 'models'>('draw');
  const store = useMemo(() => historyStore ?? localHistory(), [historyStore]);
  const [caps, setCaps] = useState<EngineCapabilities | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [params, setParams] = useState<GenerationParams>({ ...DEFAULT_PARAMS, modelId: '' });
  const [submitted, setSubmitted] = useState(false);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [error, setError] = useState<EngineError | null>(null);
  const [results, setResults] = useState<GeneratedImage[]>([]);
  const [history, setHistory] = useState<GeneratedImage[]>(() => store.load());
  const jobRef = useRef<GenerationJob | null>(null);
  const [loadError, setLoadError] = useState<EngineError | null>(null);
  const [engineLog, setEngineLog] = useState<string>('');

  const refreshModels = async () => {
    try {
      const m = await engine.listModels();
      setModels(m);
      setParams((p) => (m.some((x) => x.id === p.modelId) ? p : { ...p, modelId: m[0]?.id ?? '' }));
    } catch (e) {
      setLoadError(toEngineError(e));
    }
  };

  useEffect(() => {
    let alive = true;
    Promise.all([engine.getCapabilities(), engine.listModels()]).then(
      ([c, m]) => {
        if (!alive) return;
        setCaps(c);
        setModels(m);
        setParams((p) => (p.modelId ? p : { ...p, modelId: m[0]?.id ?? '' }));
      },
      (e: unknown) => alive && setLoadError(toEngineError(e)),
    );
    return () => {
      alive = false;
      jobRef.current?.cancel();
    };
  }, [engine]);

  const afterModelsChanged = async () => {
    try {
      await engine.refreshModels?.();
    } catch {
      // 重新掃描失敗時仍嘗試讀取清單
    }
    await refreshModels();
  };

  const issues = useMemo(() => (caps ? validateParams(params, caps) : []), [params, caps]);
  const running = progress?.status === 'queued' || progress?.status === 'running';

  const start = async () => {
    setSubmitted(true);
    if (!caps || issues.length > 0 || running) return;
    setError(null);
    setEngineLog('');
    setResults([]);
    const job = engine.generate(params, setProgress);
    jobRef.current = job;
    const result = await job.result;
    jobRef.current = null;
    if (result.error) {
      setError(result.error);
      if (readLog) setEngineLog(await readLog().catch((e: unknown) => String(e)));
    }
    if (result.images.length > 0) {
      setResults(result.images);
      setHistory((prev) => {
        const next = [...result.images, ...prev];
        store.save(next);
        return next;
      });
    }
  };

  const clearHistory = () => {
    setHistory([]);
    store.save([]);
  };

  return (
    <div className="app">
      <header className="app-header">
        <h1>{t.appTitle}</h1>
        <span className={`badge badge-${engine.kind}`}>{t.engineBadge[engine.kind]}</span>
        {modelStore && (
          <nav className="tabs" aria-label={t.nav.label}>
            <button
              type="button"
              aria-current={view === 'draw' ? 'page' : undefined}
              onClick={() => setView('draw')}
            >
              {t.nav.draw}
            </button>
            <button
              type="button"
              aria-current={view === 'models' ? 'page' : undefined}
              onClick={() => setView('models')}
            >
              {t.nav.models}
            </button>
          </nav>
        )}
      </header>

      {view === 'models' && modelStore && (
        <main className="single">
          <section className="panel">
            <h2>{t.models.title}</h2>
            <ModelsPage store={modelStore} onChanged={() => void afterModelsChanged()} />
          </section>
        </main>
      )}

      <main className="layout" hidden={view !== 'draw'}>
        <section className="panel">
          {loadError && (
            <>
              <p role="alert" className="error">
                {t.errors[loadError.code]}
              </p>
              {loadError.detail && (
                <details>
                  <summary>{t.startup.details}</summary>
                  <pre className="log">{loadError.detail}</pre>
                </details>
              )}
            </>
          )}
          {caps && models.length === 0 && (
            <div className="notice">
              <strong>{t.models.noneTitle}</strong>
              <p>{t.models.noneBody}</p>
              {modelsDir && (
                <p>
                  {t.models.folder}：<code>{modelsDir}</code>
                </p>
              )}
              <div className="row">
                {modelStore && (
                  <button type="button" className="primary" onClick={() => setView('models')}>
                    {t.models.goDownload}
                  </button>
                )}
                <button type="button" className="secondary" onClick={() => void refreshModels()}>
                  {t.models.refresh}
                </button>
              </div>
            </div>
          )}
          {caps ? (
            <GenerateForm
              caps={caps}
              models={models}
              params={params}
              onChange={setParams}
              issues={submitted ? issues : []}
              running={running}
              onGenerate={start}
              onCancel={() => jobRef.current?.cancel()}
            />
          ) : (
            !loadError && <p>{t.progress.queued}</p>
          )}
        </section>

        <section className="panel">
          <h2>{t.results.title}</h2>
          {progress && <ProgressBar progress={progress} />}
          {error && (
            <>
              <p role="alert" className="error">
                {t.errors[error.code]}
              </p>
              {(error.detail || engineLog) && (
                <details>
                  <summary>{t.startup.details}</summary>
                  <pre className="log">{[error.detail, engineLog].filter(Boolean).join('\n\n')}</pre>
                </details>
              )}
            </>
          )}
          <ImageGrid
            images={results}
            empty={t.results.empty}
            onReuse={(img) => setParams(img.params)}
            onSave={saveImage}
          />
        </section>

        <section className="panel">
          <div className="row-between">
            <h2>{t.history.title}</h2>
            {history.length > 0 && (
              <button type="button" className="link" onClick={clearHistory}>
                {t.history.clear}
              </button>
            )}
          </div>
          <ImageGrid
            images={history}
            empty={t.history.empty}
            small
            onReuse={(img) => setParams(img.params)}
            onSave={saveImage}
          />
        </section>
      </main>
    </div>
  );
}

function toEngineError(e: unknown): EngineError {
  if (e && typeof e === 'object' && 'code' in e) return e as EngineError;
  return { code: 'ENGINE_UNAVAILABLE', detail: String(e) };
}
