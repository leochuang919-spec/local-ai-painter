import type { ReactNode } from 'react';
import type { EngineCapabilities, GenerationParams, ParamField } from '@lap/engine-api';
import { samplerLabels, zhTW as t } from '../i18n/zh-TW';
import { Icon } from './Icon';

const MAX_SEED = 2 ** 32 - 1;

interface Props {
  caps: EngineCapabilities;
  params: GenerationParams;
  onChange: (p: GenerationParams) => void;
  errors: Partial<Record<ParamField, string>>;
  autoQuality: boolean;
  onAutoQuality: (v: boolean) => void;
  onReset: () => void;
  onClose: () => void;
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <small className="muted">{hint}</small>}
      {error && (
        <span className="field-error" id={`${id}-error`}>
          {error}
        </span>
      )}
    </div>
  );
}

/** 進階設定：從底部的設定按鈕打開。選模型時會自動填好，一般不用改。 */
export function SettingsPanel({ caps, params, onChange, errors, autoQuality, onAutoQuality, onReset, onClose }: Props) {
  const set = <K extends keyof GenerationParams>(k: K, v: GenerationParams[K]) => onChange({ ...params, [k]: v });
  const a11y = (k: ParamField) => ({
    id: k,
    'aria-invalid': errors[k] ? true : undefined,
    'aria-describedby': errors[k] ? `${k}-error` : undefined,
  });
  const number = (k: 'steps' | 'cfgScale' | 'seed', min: number, max: number, step = 1) => (
    <input
      type="number"
      inputMode={step < 1 ? 'decimal' : 'numeric'}
      min={min}
      max={max}
      step={step}
      value={Number.isNaN(params[k]) ? '' : params[k]}
      onChange={(e) => set(k, e.target.valueAsNumber)}
      {...a11y(k)}
    />
  );

  return (
    <section className="sheet" id="settings-panel" aria-label={t.settings.title}>
      <div className="row-between">
        <h2>{t.settings.title}</h2>
        <button type="button" className="icon-btn" aria-label={t.settings.close} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <p className="muted small">{t.settings.intro}</p>
      <label className="check">
        <input type="checkbox" checked={autoQuality} onChange={(e) => onAutoQuality(e.target.checked)} />
        {t.settings.autoQuality}
      </label>
      <div className="two-col">
        <Field id="steps" label={t.form.steps} hint={t.form.stepsHint} error={errors.steps}>
          {number('steps', 1, 150)}
        </Field>
        <Field id="cfgScale" label={t.form.cfgScale} hint={t.form.cfgHint} error={errors.cfgScale}>
          {number('cfgScale', 1, 30, 0.5)}
        </Field>
      </div>
      <Field id="seed" label={t.form.seed} hint={t.form.seedHint} error={errors.seed}>
        <div className="row nowrap">
          {number('seed', -1, MAX_SEED)}
          <button type="button" className="secondary" onClick={() => set('seed', -1)}>
            {t.form.randomSeed}
          </button>
        </div>
      </Field>
      <Field id="sampler" label={t.form.sampler} error={errors.sampler}>
        <select value={params.sampler} onChange={(e) => set('sampler', e.target.value)} {...a11y('sampler')}>
          {caps.samplers.map((s) => (
            <option key={s} value={s}>
              {samplerLabels[s] ?? s}
            </option>
          ))}
        </select>
      </Field>
      <button type="button" className="link align-start" onClick={onReset}>
        {t.settings.reset}
      </button>
    </section>
  );
}
