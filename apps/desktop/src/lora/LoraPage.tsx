import { useState } from 'react';
import { format, zhTW as t } from '../i18n/zh-TW';
import type { LoraFile, LoraStore } from './store';
import './lora.css';

interface Props {
  store: LoraStore;
  files: LoraFile[];
  /** 匯入或刪除後呼叫（讓引擎重新掃描） */
  onChanged: () => Promise<void>;
}

function errorText(e: unknown): string {
  const code = (e instanceof Error ? e.message : String(e)).split(':')[0]!;
  return t.lora.errors[code] ?? t.lora.errors.UNKNOWN!;
}

export const TRAINING_URL =
  'https://colab.research.google.com/github/leochuang919-spec/local-ai-painter/blob/main/training/train_lora.ipynb';

/** 說明如何用自己的圖片訓練 LoRA */
function TrainingGuide() {
  const [copied, setCopied] = useState(false);
  return (
    <details className="recommended">
      <summary>{t.lora.train.title}</summary>
      <p>{t.lora.train.intro}</p>
      <p className="tip">{t.lora.train.privacy}</p>
      <ol>
        {t.lora.train.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <p>
        <a href={TRAINING_URL} target="_blank" rel="noreferrer">
          {TRAINING_URL}
        </a>
      </p>
      <button
        type="button"
        className="secondary"
        onClick={() => void navigator.clipboard.writeText(TRAINING_URL).then(() => setCopied(true), () => setCopied(false))}
      >
        {copied ? t.lora.train.copied : t.lora.train.copy}
      </button>
    </details>
  );
}

/** LoRA 管理頁：匯入、查看、刪除 */
export function LoraPage({ store, files, onChanged }: Props) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await action();
      await onChanged();
      if (text) setMessage({ error: false, text });
    } catch (e) {
      setMessage({ error: true, text: errorText(e) });
    }
    setBusy(false);
  };

  return (
    <div className="lora-page">
      <p className="muted">{t.lora.intro}</p>
      <label className="lora-import">
        <strong>{busy ? t.lora.importing : t.lora.import}</strong>
        <input
          type="file"
          accept=".safetensors"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            // 清空後，重選同一個檔案才會再觸發
            e.target.value = '';
            if (file) void run(async () => format(t.lora.imported, { name: (await store.import(file)).name }));
          }}
        />
        <span className="muted small">{t.lora.importHint}</span>
      </label>
      <TrainingGuide />
      {message && (
        <p role={message.error ? 'alert' : 'status'} className={message.error ? 'error' : 'tip'}>
          {message.text}
        </p>
      )}
      {files.length === 0 && <p>{t.lora.empty}</p>}
      <ul className="model-list">
        {files.map((f) => (
          <li key={f.file} className="model-card" aria-label={f.name}>
            <strong>{f.name}</strong>
            <p className="muted small meta">
              <span>{format(t.lora.size, { mb: (f.sizeBytes / 1024 ** 2).toFixed(0) })}</span>
              <span>{t.lora.families[f.family]}</span>
              {f.trigger && <span>{format(t.lora.trigger, { trigger: f.trigger })}</span>}
            </p>
            <div className="row">
              {confirm === f.file ? (
                <>
                  <span>{t.models.confirmRemove}</span>
                  <button
                    type="button"
                    className="danger small-btn"
                    disabled={busy}
                    onClick={() => {
                      setConfirm(null);
                      void run(async () => {
                        await store.remove(f.file);
                        return null;
                      });
                    }}
                  >
                    {t.models.confirmRemoveYes}
                  </button>
                  <button type="button" className="secondary small-btn" onClick={() => setConfirm(null)}>
                    {t.models.keep}
                  </button>
                </>
              ) : (
                <button type="button" className="link" onClick={() => setConfirm(f.file)}>
                  {t.models.remove}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
