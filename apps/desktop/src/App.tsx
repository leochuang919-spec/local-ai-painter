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
import { ImageGrid } from './components/ImageGrid';
import { localHistory, type HistoryStore } from './history';
import { format, zhTW as t } from './i18n/zh-TW';
import { ModelsPage } from './models/ModelsPage';
import type { ModelStore } from './models/store';
import { CATALOG } from './models/catalog';
import { HardwareCard, type GpuControl } from './hardware/HardwareCard';
import type { HardwareInfo, Recommendation } from './hardware/recommend';

export interface AppProps {
  engine: EngineAdapter;
  history?: HistoryStore;
  /** 真實引擎的模型資料夾；沒有模型時告訴使用者要放在哪裡 */
  modelsDir?: string;
  /** 模型下載與管理；沒有時不顯示「模型」頁 */
  modelStore?: ModelStore;
  /** 偵測到的硬體與建議設定；有建議時，第一次開啟會自動套用尺寸與步數 */
  hardware?: HardwareInfo | null;
  recommendation?: Recommendation;
  /** 顯示卡加速設定（桌面版與預覽） */
  gpu?: GpuControl;
}

/** 從引擎的模型清單中找出推薦的模型（依 catalog 的檔名比對） */
export function pickModel(models: ModelInfo[], recommendedId?: string): string {
  const file = CATALOG.find((c) => c.id === recommendedId)?.file.replace(/\.[^.]+$/, '').toLowerCase();
  const match = file && models.find((m) => `${m.id} ${m.name}`.toLowerCase().includes(file));
  return (match || models[0])?.id ?? '';
}

export function App({ engine, history: historyStore, modelsDir, modelStore, hardware, recommendation, gpu }: AppProps) {
  const [view, setView] = useState<'draw' | 'models'>('draw');
  const store = useMemo(() => historyStore ?? localHistory(), [historyStore]);
  const [caps, setCaps] = useState<EngineCapabilities | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [params, setParams] = useState<GenerationParams>(() => ({
    ...DEFAULT_PARAMS,
    ...(recommendation
      ? { width: recommendation.width, height: recommendation.height, steps: recommendation.steps }
      : {}),
    modelId: '',
  }));
  const [submitted, setSubmitted] = useState(false);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [error, setError] = useState<EngineError | null>(null);
  const [results, setResults] = useState<GeneratedImage[]>([]);
  const [history, setHistory] = useState<GeneratedImage[]>(() => store.load());
  const jobRef = useRef<GenerationJob | null>(null);
  const [loadError, setLoadError] = useState<EngineError | null>(null);

  const refreshModels = async () => {
    try {
      const m = await engine.listModels();
      setModels(m);
      setParams((p) =>
        m.some((x) => x.id === p.modelId) ? p : { ...p, modelId: pickModel(m, recommendation?.modelId) },
      );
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
        setParams((p) => (p.modelId ? p : { ...p, modelId: pickModel(m, recommendation?.modelId) }));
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
    setResults([]);
    const job = engine.generate(params, setProgress);
    jobRef.current = job;
    const result = await job.result;
    jobRef.current = null;
    if (result.error) setError(result.error);
    if (gpu?.backend === 'vulkan') gpu.onGenerated?.();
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
            {recommendation && <HardwareCard hardware={hardware ?? null} rec={recommendation} gpu={gpu} />}
            <ModelsPage
              store={modelStore}
              onChanged={() => void afterModelsChanged()}
              recommendedId={recommendation?.modelId}
              totalRamMb={hardware?.totalRamMb}
            />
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
          {gpu?.fallbackReason && <p className="warn small">{t.gpu.fallback}</p>}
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
          {caps && recommendation && (
            <p className="muted small applied">
              {format(t.hardware.applied, { w: recommendation.width, h: recommendation.height, steps: recommendation.steps })}
            </p>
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
            <p role="alert" className="error">
              {t.errors[error.code]}
            </p>
          )}
          <ImageGrid
            images={results}
            empty={t.results.empty}
            onReuse={(img) => setParams(img.params)}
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
