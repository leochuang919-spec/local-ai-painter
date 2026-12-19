import { useCallback, useEffect, useState } from 'react';
import { format, samplerLabels, zhTW as t } from '../i18n/zh-TW';
import { CATALOG, formatGB, type CatalogEntry, type RecommendedSettings } from './catalog';
import { downloadErrorCode, type DownloadProgress, type ModelStatus, type ModelStore } from './store';

interface Props {
  store: ModelStore;
  /** 模型安裝或刪除後呼叫（讓引擎重新掃描模型） */
  onChanged?: () => void;
}

export function errorText(code: string): string {
  const key = code.startsWith('HTTP_') ? 'HTTP' : code;
  return t.models.errors[key] ?? t.models.errors.UNKNOWN!;
}

/** 模型卡上的「建議設定」：取樣器、步數、尺寸，以及可以一鍵複製的提示詞 */
export function RecommendedBox({ r }: { r: RecommendedSettings }) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
    } catch {
      setCopied(null);
    }
  };
  const rows: [string, string, string][] = [
    ['prompt', t.models.rec.prompt, r.promptPrefix.trim()],
    ['negative', t.models.rec.negative, r.negativePrompt],
  ];
  return (
    <details className="recommended">
      <summary>{t.models.rec.title}</summary>
      <p className="small">
        {format(t.models.rec.settings, {
          sampler: samplerLabels[r.sampler] ?? r.sampler,
          steps: r.steps,
          cfg: r.cfgScale,
          w: r.width,
          h: r.height,
        })}
      </p>
      {rows.map(([key, label, text]) => (
        <div key={key} className="rec-row">
          <div className="row-between">
            <span className="small">{label}</span>
            <button type="button" className="link small" onClick={() => void copy(key, text)}>
              {copied === key ? t.models.rec.copied : t.models.rec.copy}
            </button>
          </div>
          <code>{text}</code>
        </div>
      ))}
      <p className="muted small">{t.models.rec.tip}</p>
    </details>
  );
}

export function ModelsPage({ store, onChanged }: Props) {
  const [status, setStatus] = useState<Record<string, ModelStatus>>({});
  const [progress, setProgress] = useState<Record<string, DownloadProgress>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const list = await store.status();
    setStatus(Object.fromEntries(list.map((s) => [s.id, s])));
  }, [store]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const start = async (m: CatalogEntry) => {
    setConsent(null);
    setAgreed(false);
    setErrors(({ [m.id]: _, ...rest }) => rest);
    setStatus((s) => ({ ...s, [m.id]: { ...s[m.id]!, downloading: true } }));
    try {
      await store.download(m.id, (p) => setProgress((prev) => ({ ...prev, [m.id]: p })));
      onChanged?.();
    } catch (e) {
      setErrors((prev) => ({ ...prev, [m.id]: downloadErrorCode(e) }));
    }
    setProgress(({ [m.id]: _, ...rest }) => rest);
    await reload();
  };

  const remove = async (id: string) => {
    setConfirmRemove(null);
    await store.remove(id);
    onChanged?.();
    await reload();
  };

  return (
    <div className="models-page">
      <p className="muted">{t.models.intro}</p>
      <ul className="model-list">
        {CATALOG.map((m) => {
          const s = status[m.id];
          const p = progress[m.id];
          const err = errors[m.id];
          const downloading = s?.downloading || Boolean(p);
          const partial = p?.downloaded ?? s?.partialBytes ?? 0;
          const pct = Math.floor((partial / m.sizeBytes) * 100);
          return (
            <li key={m.id} className="model-card" aria-label={m.name}>
              <div className="row-between">
                <strong>{m.name}</strong>
                <span className={`badge ${m.recommendedFor === 'cpu' ? 'badge-ok' : ''}`}>
                  {m.recommendedFor === 'cpu' ? t.models.recommendedCpu : t.models.recommendedGpu}
                </span>
              </div>
              <p>{m.description}</p>
              <p className="muted small meta">
                <span>{format(t.models.size, { size: formatGB(m.sizeBytes) })}</span>
                <span>{format(t.models.minRam, { gb: m.minRamGB })}</span>
                <span>
                  {t.models.license}
                  <a href={m.licenseUrl} target="_blank" rel="noreferrer">
                    {m.license}
                  </a>
                </span>
              </p>
              {m.recommended && <RecommendedBox r={m.recommended} />}

              {err && (
                <p role="alert" className="error">
                  {errorText(err)}
                </p>
              )}

              {(downloading || partial > 0) && !s?.installed && (
                <div className="progress">
                  <div
                    className="progress-track"
                    role="progressbar"
                    aria-label={format(t.models.progressLabel, { name: m.name })}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                  >
                    <div className="progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="progress-label">
                    {format(t.models.progress, {
                      done: formatGB(partial),
                      total: formatGB(m.sizeBytes),
                      pct,
                    })}
                  </span>
                </div>
              )}

              <div className="row">
                {s?.installed ? (
                  confirmRemove === m.id ? (
                    <>
                      <span>{t.models.confirmRemove}</span>
                      <button type="button" className="danger small-btn" onClick={() => void remove(m.id)}>
                        {t.models.confirmRemoveYes}
                      </button>
                      <button type="button" className="secondary small-btn" onClick={() => setConfirmRemove(null)}>
                        {t.models.keep}
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="badge badge-ok">✓ {t.models.installed}</span>
                      <button type="button" className="link" onClick={() => setConfirmRemove(m.id)}>
                        {t.models.remove}
                      </button>
                    </>
                  )
                ) : downloading ? (
                  <button type="button" className="secondary" onClick={() => void store.cancel(m.id)}>
                    {t.models.cancel}
                  </button>
                ) : consent === m.id ? (
                  <div className="consent">
                    <p className="small">{m.usageNotice}</p>
                    <a href={m.licenseUrl} target="_blank" rel="noreferrer" className="small">
                      {t.models.readLicense}
                    </a>
                    <label className="check">
                      <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                      {format(t.models.agree, { license: m.license })}
                    </label>
                    <button type="button" className="primary" disabled={!agreed} onClick={() => void start(m)}>
                      {t.models.startDownload}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      setConsent(m.id);
                      setAgreed(false);
                    }}
                  >
                    {partial > 0 ? t.models.resume : t.models.download}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
