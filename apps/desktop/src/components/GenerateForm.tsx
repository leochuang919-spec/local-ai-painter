import type { ReactNode } from 'react';
import type {
  EngineCapabilities,
  GenerationParams,
  ModelFamily,
  ModelInfo,
  ParamIssue,
} from '@lap/engine-api';
import { issuesByField, samplerLabels, zhTW as t } from '../i18n/zh-TW';

interface Props {
  caps: EngineCapabilities;
  models: ModelInfo[];
  params: GenerationParams;
  onChange: (p: GenerationParams) => void;
  issues: ParamIssue[];
  running: boolean;
  onGenerate: () => void;
  onCancel: () => void;
  /** 放在模型選單下方的 LoRA 區塊 */
  loraSlot?: ReactNode;
}

type SizePreset = { w: number; h: number; kind: keyof typeof t.sizes };

/** 各模型家族建議的尺寸（SD 1.5 以 512 訓練，SDXL 以 1024 訓練） */
export const SIZE_PRESETS: Record<ModelFamily, SizePreset[]> = {
  sd1: [
    { w: 512, h: 512, kind: 'square' },
    { w: 768, h: 512, kind: 'landscape' },
    { w: 512, h: 768, kind: 'portrait' },
  ],
  sdxl: [
    { w: 1024, h: 1024, kind: 'square' },
    { w: 1216, h: 832, kind: 'landscape' },
    { w: 832, h: 1216, kind: 'portrait' },
  ],
  unknown: [{ w: 512, h: 512, kind: 'square' }],
};

const MAX_SEED = 2 ** 32 - 1;

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

export function GenerateForm(props: Props) {
  const { caps, models, params, onChange, issues, running, onGenerate, onCancel } = props;
  const err = issuesByField(issues);
  const family = models.find((m) => m.id === params.modelId)?.family ?? 'unknown';
  const presets = SIZE_PRESETS[family];
  const sizeKey = `${params.width}x${params.height}`;
  const set = <K extends keyof GenerationParams>(k: K, v: GenerationParams[K]) =>
    onChange({ ...params, [k]: v });

  const changeModel = (id: string) => {
    const fam = models.find((m) => m.id === id)?.family ?? 'unknown';
    const first = SIZE_PRESETS[fam][0];
    onChange({ ...params, modelId: id, width: first?.w ?? 512, height: first?.h ?? 512 });
  };

  const fieldError = (k: keyof GenerationParams) =>
    err[k] ? (
      <span className="field-error" id={`${k}-error`}>
        {err[k]}
      </span>
    ) : null;
  const a11y = (k: keyof GenerationParams) => ({
    id: k,
    'aria-invalid': err[k] ? true : undefined,
    'aria-describedby': err[k] ? `${k}-error` : undefined,
  });

  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        onGenerate();
      }}
    >
      <Field id="modelId" label={t.form.model}>
        <select
          value={params.modelId}
          onChange={(e) => changeModel(e.target.value)}
          {...a11y('modelId')}
        >
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        {fieldError('modelId')}
      </Field>

      {props.loraSlot}

      <Field id="prompt" label={t.form.prompt}>
        <textarea
          rows={3}
          value={params.prompt}
          placeholder={t.form.promptPlaceholder}
          onChange={(e) => set('prompt', e.target.value)}
          {...a11y('prompt')}
        />
        {fieldError('prompt')}
      </Field>

      <Field id="negativePrompt" label={t.form.negativePrompt}>
        <textarea
          rows={2}
          value={params.negativePrompt}
          id="negativePrompt"
          placeholder={t.form.negativePlaceholder}
          onChange={(e) => set('negativePrompt', e.target.value)}
        />
      </Field>

      <Field id="width" label={t.form.size}>
        <select
          value={sizeKey}
          onChange={(e) => {
            const [w, h] = e.target.value.split('x').map(Number);
            onChange({ ...params, width: w ?? 512, height: h ?? 512 });
          }}
          {...a11y('width')}
        >
          {!presets.some((p) => `${p.w}x${p.h}` === sizeKey) && (
            <option value={sizeKey}>
              {params.width} × {params.height}
            </option>
          )}
          {presets.map((p) => (
            <option key={`${p.w}x${p.h}`} value={`${p.w}x${p.h}`}>
              {t.sizes[p.kind]} {p.w} × {p.h}
            </option>
          ))}
        </select>
        {fieldError('width') ?? fieldError('height')}
      </Field>

      <div className="two-col">
        <Field id="steps" label={t.form.steps}>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={150}
            value={Number.isNaN(params.steps) ? '' : params.steps}
            onChange={(e) => set('steps', e.target.valueAsNumber)}
            {...a11y('steps')}
          />
          <small className="muted">{t.form.stepsHint}</small>
          {fieldError('steps')}
        </Field>
        <Field id="cfgScale" label={t.form.cfgScale}>
          <input
            type="number"
            inputMode="decimal"
            step={0.5}
            min={1}
            max={30}
            value={Number.isNaN(params.cfgScale) ? '' : params.cfgScale}
            onChange={(e) => set('cfgScale', e.target.valueAsNumber)}
            {...a11y('cfgScale')}
          />
          <small className="muted">{t.form.cfgHint}</small>
          {fieldError('cfgScale')}
        </Field>
      </div>

      <Field id="seed" label={t.form.seed}>
        <div className="row">
          <input
            type="number"
            inputMode="numeric"
            min={-1}
            max={MAX_SEED}
            value={Number.isNaN(params.seed) ? '' : params.seed}
            onChange={(e) => set('seed', e.target.valueAsNumber)}
            {...a11y('seed')}
          />
          <button type="button" className="secondary" onClick={() => set('seed', -1)}>
            {t.form.randomSeed}
          </button>
        </div>
        <small className="muted">{t.form.seedHint}</small>
        {fieldError('seed')}
      </Field>

      <div className="two-col">
        <Field id="sampler" label={t.form.sampler}>
          <select
            value={params.sampler}
            onChange={(e) => set('sampler', e.target.value)}
            {...a11y('sampler')}
          >
            {caps.samplers.map((s) => (
              <option key={s} value={s}>
                {samplerLabels[s] ?? s}
              </option>
            ))}
          </select>
          {fieldError('sampler')}
        </Field>
        <Field id="batchCount" label={t.form.batchCount}>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={caps.maxBatchCount}
            value={Number.isNaN(params.batchCount) ? '' : params.batchCount}
            onChange={(e) => set('batchCount', e.target.valueAsNumber)}
            {...a11y('batchCount')}
          />
          {fieldError('batchCount')}
        </Field>
      </div>

      {running ? (
        <button type="button" className="danger" onClick={onCancel}>
          {t.form.cancel}
        </button>
      ) : (
        <button type="submit" className="primary">
          {t.form.generate}
        </button>
      )}
    </form>
  );
}
