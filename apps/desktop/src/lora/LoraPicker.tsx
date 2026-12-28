import { LIMITS, type GenerationParams, type LoraSelection, type ModelFamily } from '@lap/engine-api';
import { format, zhTW as t } from '../i18n/zh-TW';
import { addTrigger, DEFAULT_STRENGTH, isCompatible, type LoraFile } from './store';
import './lora.css';

interface Props {
  files: LoraFile[];
  family: ModelFamily;
  params: GenerationParams;
  onChange: (p: GenerationParams) => void;
  onManage: () => void;
}

/** 生成表單裡的 LoRA 區塊：勾選要套用的 LoRA 並調整強度 */
export function LoraPicker({ files, family, params, onChange, onManage }: Props) {
  const selected = params.loras ?? [];
  const update = (loras: LoraSelection[]) => onChange({ ...params, loras });

  return (
    <fieldset className="lora-picker">
      <legend>{t.lora.pickerTitle}</legend>
      {files.length === 0 && <p className="muted small">{t.lora.pickerEmpty}</p>}
      {files.map((f) => {
        const current = selected.find((s) => s.id === f.file);
        const ok = isCompatible(f, family);
        return (
          <div key={f.file} className="lora-row">
            <label className="check">
              <input
                type="checkbox"
                checked={Boolean(current)}
                disabled={!ok && !current}
                onChange={(e) =>
                  update(
                    e.target.checked
                      ? [...selected, { id: f.file, strength: DEFAULT_STRENGTH }]
                      : selected.filter((s) => s.id !== f.file),
                  )
                }
              />
              {f.name}
            </label>
            {!ok && <p className="muted small">{t.lora.incompatible}</p>}
            {current && ok && (
              <>
                <label className="lora-strength small">
                  <span>{format(t.lora.strength, { value: current.strength.toFixed(2) })}</span>
                  <input
                    type="range"
                    aria-label={format(t.lora.strengthLabel, { name: f.name })}
                    min={LIMITS.loraStrength.min}
                    max={1.5}
                    step={0.05}
                    value={current.strength}
                    onChange={(e) =>
                      update(
                        selected.map((s) => (s.id === f.file ? { ...s, strength: e.target.valueAsNumber } : s)),
                      )
                    }
                  />
                </label>
                {f.trigger && (
                  <button type="button" className="link" onClick={() => onChange({ ...params, prompt: addTrigger(params.prompt, f.trigger!) })}>
                    {format(t.lora.addTrigger, { trigger: f.trigger })}
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}
      <button type="button" className="link" onClick={onManage}>
        {t.lora.manage}
      </button>
    </fieldset>
  );
}
