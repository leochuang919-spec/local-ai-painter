import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_PARAMS,
  validateParams,
  type EngineAdapter,
  type EngineCapabilities,
  type EngineError,
  type GenerationJob,
  type GenerationParams,
  type JobProgress,
  type ModelInfo,
} from '@lap/engine-api';
import { ChatPage, type RunResult } from './chat/ChatPage';
import { GenerateForm, SIZE_PRESETS } from './components/GenerateForm';
import { AccountPage } from './account/AccountPage';
import type { AccountControl } from './account/session';
import { Icon } from './components/Icon';
import { ImageGrid } from './components/ImageGrid';
import { ProgressBar } from './components/ProgressBar';
import { RecentStrip } from './components/RecentStrip';
import type { SaveImage } from './components/SaveButton';
import { SettingsPanel } from './components/SettingsPanel';
import { Viewer } from './components/Viewer';
import {
  applyModel,
  catalogFor,
  composePrompt,
  DEFAULT_STYLE,
  STYLE_PRESETS,
  type DrawnImage,
  type PromptInput,
  type StyleId,
} from './draw/prompt';
import { localHistory, type HistoryStore } from './history';
import { issuesByField, zhTW as t } from './i18n/zh-TW';
import { ModelsPage } from './models/ModelsPage';
import type { ModelStore } from './models/store';
import { loadPrefs, savePrefs } from './prefs';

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
  /** 帳號與同步；沒有時不顯示「帳號」頁 */
  account?: AccountControl;
  initialView?: View;
}

export type View = 'chat' | 'draw' | 'models' | 'history' | 'account';

/** 第一次使用時選哪個模型：有建議設定的動漫模型優先 */
function pickModel(models: ModelInfo[]): ModelInfo | undefined {
  const saved = loadPrefs().modelId;
  return models.find((m) => m.id === saved) ?? models.find((m) => catalogFor(m)?.recommended) ?? models[0];
}

function initialStyle(): StyleId {
  const saved = loadPrefs().styleId;
  return STYLE_PRESETS.some((s) => s.id === saved) ? saved! : DEFAULT_STYLE;
}

export function App({ engine, history: historyStore, modelsDir, modelStore, readLog, saveImage, account, initialView }: AppProps) {
  const [view, setView] = useState<View>(() => initialView ?? (loadPrefs().view === 'chat' ? 'chat' : 'draw'));
  const store = useMemo(() => historyStore ?? localHistory(), [historyStore]);
  const [caps, setCaps] = useState<EngineCapabilities | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [params, setParams] = useState<GenerationParams>({ ...DEFAULT_PARAMS, modelId: '' });
  const [styleId, setStyleId] = useState<StyleId>(initialStyle);
  const [autoQuality, setAutoQuality] = useState(() => loadPrefs().autoQuality ?? true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [error, setError] = useState<EngineError | null>(null);
  const [history, setHistory] = useState<DrawnImage[]>(() => store.load());
  const [current, setCurrent] = useState<DrawnImage | null>(() => history[0] ?? null);
  const [confirmClear, setConfirmClear] = useState(false);
  const stageRef = useRef<HTMLElement>(null);
  const jobRef = useRef<GenerationJob | null>(null);
  const [loadError, setLoadError] = useState<EngineError | null>(null);
  const [engineLog, setEngineLog] = useState<string>('');

  /** 換模型並套用它的建議設定 */
  const withModel = (p: GenerationParams, next: ModelInfo, list: ModelInfo[], samplers: string[]) => {
    const size = SIZE_PRESETS[next.family][0]!;
    return applyModel(p, next, list.find((m) => m.id === p.modelId), size, samplers);
  };

  const refreshModels = async () => {
    try {
      const m = await engine.listModels();
      setModels(m);
      setParams((p) => {
        if (m.some((x) => x.id === p.modelId)) return p;
        const next = pickModel(m);
        return next ? withModel(p, next, models, caps?.samplers ?? []) : { ...p, modelId: '' };
      });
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
        setParams((p) => {
          const next = pickModel(m);
          return p.modelId || !next ? p : withModel(p, next, m, c.samplers);
        });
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

  // 其他電腦畫的圖同步進來時更新清單；訂閱前先讀一次，避免漏掉剛同步好的圖
  useEffect(() => {
    if (!store.subscribe) return;
    const update = (items: DrawnImage[]) => {
      setHistory(items);
      setCurrent((c) => c ?? items[0] ?? null);
    };
    update(store.load());
    return store.subscribe(update);
  }, [store]);

  const issues = useMemo(() => (caps ? validateParams(params, caps) : []), [params, caps]);
  const errors = submitted ? issuesByField(issues) : {};
  const running = progress?.status === 'queued' || progress?.status === 'running';
  const model = models.find((m) => m.id === params.modelId);

  // 其他電腦的新對話同步進來時，重新載入對話頁；畫圖途中先不換
  const sync = account?.sync;
  const [chatVersion, setChatVersion] = useState(0);
  useEffect(() => sync?.onChatPulled(() => setChatVersion((v) => v + 1)), [sync]);
  useEffect(() => sync?.setBusy(running), [sync, running]);

  const chooseModel = (id: string) => {
    const next = models.find((m) => m.id === id);
    if (!next || !caps) return;
    setParams((p) => withModel(p, next, models, caps.samplers));
    savePrefs({ modelId: id });
  };

  const chooseStyle = (id: StyleId) => {
    setStyleId(id);
    savePrefs({ styleId: id });
  };

  const changeAutoQuality = (v: boolean) => {
    setAutoQuality(v);
    savePrefs({ autoQuality: v });
  };

  const start = async () => {
    setSubmitted(true);
    if (!caps || running) return;
    if (issues.length > 0) {
      if (issues.some((i) => ['steps', 'cfgScale', 'seed', 'sampler'].includes(i.field))) setSettingsOpen(true);
      return;
    }
    setSettingsOpen(false);
    // 手機版生成按鈕在最下面，捲回大圖才看得到進度
    stageRef.current?.scrollIntoView?.({ block: 'nearest' });
    await run(params, { prompt: params.prompt, styleId, autoQuality });
  };

  /** 真正送出生成；繪圖頁和對話頁共用 */
  const run = async (p: GenerationParams, input: PromptInput): Promise<RunResult> => {
    setError(null);
    setEngineLog('');
    const prompt = composePrompt(input, catalogFor(model)?.recommended);
    const job = engine.generate({ ...p, prompt }, setProgress);
    jobRef.current = job;
    const result = await job.result;
    jobRef.current = null;
    if (result.error) {
      setError(result.error);
      if (readLog) setEngineLog(await readLog().catch((e: unknown) => String(e)));
    }
    // 接著改用的原圖不存進歷史紀錄，否則每張圖都會多佔一倍空間
    const images: DrawnImage[] = result.images.map((img) => ({
      ...img,
      params: { ...img.params, initImage: undefined, strength: undefined },
      input,
    }));
    if (images.length > 0) {
      setCurrent(images[0]!);
      setHistory((prev) => {
        const next = [...images, ...prev];
        store.save(next);
        return next;
      });
    }
    return { images, error: result.error };
  };

  const show = (v: View) => {
    setView(v);
    if (v === 'chat' || v === 'draw') savePrefs({ view: v });
  };

  const open = (img: DrawnImage) => {
    setCurrent(img);
    setView('draw');
  };

  const reuse = (img: DrawnImage) => {
    // 舊紀錄沒有分開保存，提示詞已經是完整的，所以不再自動加詞
    const input = img.input ?? { prompt: img.params.prompt, styleId: 'none', autoQuality: false };
    setParams((p) => ({
      ...img.params,
      prompt: input.prompt,
      // 那張圖用的模型已經刪除時，沿用目前的模型
      modelId: models.some((m) => m.id === img.params.modelId) ? img.params.modelId : p.modelId,
    }));
    setStyleId(input.styleId);
    setAutoQuality(input.autoQuality);
    open(img);
  };

  const clearHistory = () => {
    setConfirmClear(false);
    store.remove(history);
    setHistory([]);
    setCurrent(null);
  };

  const tabs: View[] = ['chat', 'draw', ...(modelStore ? (['models'] as const) : []), 'history', ...(account ? (['account'] as const) : [])];

  return (
    <div className="app">
      <header className="app-header">
        <h1>{t.appTitle}</h1>
        <span className={`badge badge-${engine.kind}`}>{t.engineBadge[engine.kind]}</span>
        <nav className="tabs" aria-label={t.nav.label}>
          {tabs.map((v) => (
            <button key={v} type="button" aria-current={view === v ? 'page' : undefined} onClick={() => show(v)}>
              {t.nav[v]}
            </button>
          ))}
        </nav>
      </header>

      {view === 'models' && modelStore && (
        <main className="single">
          <h2>{t.models.title}</h2>
          <ModelsPage store={modelStore} onChanged={() => void afterModelsChanged()} />
        </main>
      )}

      {view === 'history' && (
        <main className="single wide">
          <div className="row-between">
            <h2>{t.history.title}</h2>
            {history.length > 0 && !confirmClear && (
              <button type="button" className="link" onClick={() => setConfirmClear(true)}>
                {t.history.clear}
              </button>
            )}
          </div>
          {confirmClear && (
            <div className="notice row">
              <span>{account?.user ? t.history.clearConfirmCloud : t.history.clearConfirm}</span>
              <button type="button" className="danger small-btn" onClick={clearHistory}>
                {t.history.clearYes}
              </button>
              <button type="button" className="secondary small-btn" onClick={() => setConfirmClear(false)}>
                {t.history.clearNo}
              </button>
            </div>
          )}
          {history.length > 0 && <p className="muted small">{t.history.note}</p>}
          <ImageGrid images={history} empty={t.history.empty} onOpen={open} onReuse={reuse} onSave={saveImage} />
        </main>
      )}

      {view === 'account' && account && (
        <main className="single">
          <h2>{t.account.title}</h2>
          <AccountPage account={account} busy={running} />
        </main>
      )}

      {/* 切到別頁時仍保留，畫到一半的圖才會回到對話裡 */}
      <main hidden={view !== 'chat'}>
        {caps ? (
          <ChatPage
            key={chatVersion}
            caps={caps}
            models={models}
            params={params}
            autoQuality={autoQuality}
            images={history}
            running={running}
            progress={progress}
            onRun={run}
            onCancel={() => jobRef.current?.cancel()}
            onReuse={reuse}
            onSave={saveImage}
            onDownloadModels={modelStore && (() => setView('models'))}
          />
        ) : (
          <p className="single">{loadError ? t.errors[loadError.code] : t.progress.queued}</p>
        )}
      </main>

      <main className="draw" hidden={view !== 'draw'}>
        <RecentStrip images={history} selected={current} onSelect={setCurrent} onHistory={() => setView('history')} />

        <section ref={stageRef} className="stage" aria-label={t.results.title}>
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
          <Viewer image={current} onReuse={reuse} onSave={saveImage} />
        </section>

        <div className="controls">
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
              models={models}
              params={params}
              onChange={setParams}
              onModel={chooseModel}
              styleId={styleId}
              onStyle={chooseStyle}
              errors={errors}
              onDownloadModels={modelStore && (() => setView('models'))}
            />
          ) : (
            !loadError && <p>{t.progress.queued}</p>
          )}
        </div>
      </main>

      {caps && view === 'draw' && (
        <div className="dock">
          {settingsOpen && (
            <SettingsPanel
              caps={caps}
              params={params}
              onChange={setParams}
              errors={errors}
              autoQuality={autoQuality}
              onAutoQuality={changeAutoQuality}
              onReset={() => model && chooseModel(model.id)}
              onClose={() => setSettingsOpen(false)}
            />
          )}
          <div className="dock-bar">
            <label className="tile count" title={t.form.batchCount}>
              <Icon name="layers" />
              <select
                aria-label={t.form.batchCount}
                value={params.batchCount}
                onChange={(e) => setParams({ ...params, batchCount: Number(e.target.value) })}
              >
                {Array.from({ length: caps.maxBatchCount }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </select>
            </label>
            {running ? (
              <button type="button" className="danger go" onClick={() => jobRef.current?.cancel()}>
                {t.form.cancel}
              </button>
            ) : (
              <button type="button" className="primary go" onClick={() => void start()}>
                {t.form.generate}
              </button>
            )}
            <button
              type="button"
              className="tile tile-outline"
              aria-label={t.settings.open}
              title={t.settings.open}
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen(!settingsOpen)}
            >
              <Icon name="gear" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function toEngineError(e: unknown): EngineError {
  if (e && typeof e === 'object' && 'code' in e) return e as EngineError;
  return { code: 'ENGINE_UNAVAILABLE', detail: String(e) };
}
