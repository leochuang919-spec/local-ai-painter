import { useState, type ReactNode } from 'react';
import type { GenerationParams, ModelFamily, ModelInfo, ParamField } from '@lap/engine-api';
import { catalogFor, defaultNegative, hasChinese, STYLE_PRESETS, type StyleId } from '../draw/prompt';
import { zhTW as t } from '../i18n/zh-TW';
import { Icon } from './Icon';
import { ModelHub } from './ModelHub';
import { TagPicker } from './TagPicker';

interface Props {
  models: ModelInfo[];
  params: GenerationParams;
  onChange: (p: GenerationParams) => void;
  onModel: (id: string) => void;
  styleId: StyleId;
  onStyle: (id: StyleId) => void;
  errors: Partial<Record<ParamField, string>>;
  onDownloadModels?: () => void;
  /** 放在模型卡片下方的 LoRA 區塊 */
  loraSlot?: ReactNode;
}

type SizePreset = { w: number; h: number; kind: keyof typeof t.sizes };

/** 各模型家族建議的尺寸（SD 1.5 以 512 訓練，SDXL 以 1024 訓練） */
export const SIZE_PRESETS: Record<ModelFamily, SizePreset[]> = {
  sd1: [
    { w: 512, h: 512, kind: 'square' },
    { w: 512, h: 768, kind: 'portrait' },
    { w: 768, h: 512, kind: 'landscape' },
  ],
  sdxl: [
    { w: 1024, h: 1024, kind: 'square' },
    { w: 832, h: 1216, kind: 'portrait' },
    { w: 1216, h: 832, kind: 'landscape' },
  ],
  unknown: [{ w: 512, h: 512, kind: 'square' }],
};

export function GenerateForm({ models, params, onChange, onModel, styleId, onStyle, errors, onDownloadModels, loraSlot }: Props) {
  const [negativeOpen, setNegativeOpen] = useState(false);
  const model = models.find((m) => m.id === params.modelId);
  const preset = defaultNegative(catalogFor(model));
  const presets = SIZE_PRESETS[model?.family ?? 'unknown'];
  const isPreset = presets.some((p) => p.w === params.width && p.h === params.height);
  const sizes = isPreset ? presets : [...presets, { w: params.width, h: params.height, kind: 'custom' as const }];

  return (
    <div className="form">
      <section className="block">
        <label className="block-title" htmlFor="prompt">
          {t.form.prompt}
        </label>
        <textarea
          id="prompt"
          rows={4}
          value={params.prompt}
          placeholder={t.form.promptPlaceholder}
          aria-invalid={errors.prompt ? true : undefined}
          aria-describedby={errors.prompt ? 'prompt-error' : undefined}
          onChange={(e) => onChange({ ...params, prompt: e.target.value })}
        />
        {errors.prompt && (
          <span className="field-error" id="prompt-error">
            {errors.prompt}
          </span>
        )}
        {hasChinese(params.prompt) && (
          <p className="warn small" role="status">
            {t.form.chineseWarning}
          </p>
        )}
        <TagPicker prompt={params.prompt} onChange={(prompt) => onChange({ ...params, prompt })} />
      </section>

      <section className="block" aria-labelledby="style-title">
        <h2 id="style-title">{t.styles.title}</h2>
        <div className="chips">
          {STYLE_PRESETS.map((s) => (
            <button key={s.id} type="button" className="chip" aria-pressed={styleId === s.id} onClick={() => onStyle(s.id)}>
              {t.styles.names[s.id]}
            </button>
          ))}
        </div>
      </section>

      <ModelHub
        models={models}
        selectedId={params.modelId}
        onSelect={onModel}
        onDownload={onDownloadModels}
        error={errors.modelId}
      />

      {loraSlot}

      <section className="block" aria-labelledby="size-title">
        <h2 id="size-title">{t.form.size}</h2>
        <div className="chips">
          {sizes.map((p) => (
            <button
              key={`${p.w}x${p.h}`}
              type="button"
              className="chip"
              aria-pressed={p.w === params.width && p.h === params.height}
              onClick={() => onChange({ ...params, width: p.w, height: p.h })}
            >
              {t.sizes[p.kind]} {p.w}×{p.h}
            </button>
          ))}
        </div>
        {(errors.width ?? errors.height) && <span className="field-error">{errors.width ?? errors.height}</span>}
      </section>

      <section className="block negative">
        <div className="row-between">
          <button
            type="button"
            className="block-title fold"
            aria-expanded={negativeOpen}
            aria-controls="negative-body"
            onClick={() => setNegativeOpen(!negativeOpen)}
          >
            {t.form.negativeTitle}
            <Icon name="chevron" />
          </button>
          {params.negativePrompt !== preset && (
            <button type="button" className="link" onClick={() => onChange({ ...params, negativePrompt: preset })}>
              {t.form.negativeReset}
            </button>
          )}
        </div>
        <div id="negative-body" hidden={!negativeOpen}>
          <p className="muted small">{t.form.negativeHelp}</p>
          <textarea
            rows={5}
            aria-label={t.form.negativePrompt}
            value={params.negativePrompt}
            placeholder={t.form.negativePlaceholder}
            onChange={(e) => onChange({ ...params, negativePrompt: e.target.value })}
          />
        </div>
      </section>
      <p className="muted small">{t.form.privacy}</p>
    </div>
  );
}
