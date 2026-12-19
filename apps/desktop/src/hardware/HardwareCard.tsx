import { format, zhTW as t } from '../i18n/zh-TW';
import { CATALOG } from '../models/catalog';
import { formatRam, type HardwareInfo, type Recommendation } from './recommend';
import type { GpuMode } from '../engine';

export interface GpuControl {
  mode: GpuMode;
  /** 實際使用的運算方式 */
  backend: string;
  fallbackReason: string | null;
  onChange: (mode: GpuMode) => void;
  /** 畫完圖後重新確認實際用的運算方式 */
  onGenerated?: () => void;
}

export function modelName(id: string): string {
  return CATALOG.find((m) => m.id === id)?.name ?? id;
}

/** 顯示偵測到的硬體與建議設定 */
export function HardwareCard({
  hardware,
  rec,
  gpu,
}: {
  hardware: HardwareInfo | null;
  rec: Recommendation;
  gpu?: GpuControl;
}) {
  const cores = hardware?.physicalCores ?? hardware?.logicalCores;
  return (
    <section className="hardware-card" aria-label={t.hardware.title}>
      <strong>{t.hardware.title}</strong>
      {hardware ? (
        <dl className="hw-list">
          <dt>{t.hardware.cpu}</dt>
          <dd>
            {hardware.cpuName || t.hardware.unknownCpu}
            {cores ? `（${format(t.hardware.cores, { cores })}）` : ''}
          </dd>
          <dt>{t.hardware.ram}</dt>
          <dd>{formatRam(hardware.totalRamMb)}</dd>
          <dt>{t.hardware.gpu}</dt>
          <dd>
            {hardware.gpus.length === 0
              ? t.hardware.noGpu
              : hardware.gpus
                  .map((g) =>
                    g.vramMb && g.vramMb >= 1024
                      ? `${g.name}（${format(t.hardware.vram, { size: formatRam(g.vramMb) })}）`
                      : g.name,
                  )
                  .join('、')}
          </dd>
        </dl>
      ) : (
        <p className="muted">{t.hardware.unknown}</p>
      )}
      <p>{t.hardware.tiers[rec.tier]}</p>
      <p className="muted small">
        {format(t.hardware.settings, { model: modelName(rec.modelId), w: rec.width, h: rec.height, steps: rec.steps })}
      </p>
      {gpu && (
        <div className="gpu-control">
          <label htmlFor="gpu-mode">{t.gpu.title}</label>
          <select
            id="gpu-mode"
            value={gpu.mode}
            onChange={(e) => gpu.onChange(e.target.value as GpuMode)}
          >
            {(['auto', 'gpu', 'cpu'] as const).map((m) => (
              <option key={m} value={m}>
                {t.gpu.modes[m]}
              </option>
            ))}
          </select>
          <span className="muted small">
            {format(t.gpu.using, { backend: t.gpu.backends[gpu.backend] ?? gpu.backend })}　{t.gpu.help}
          </span>
        </div>
      )}
      {gpu?.fallbackReason && (
        <details className="warn small">
          <summary>{t.gpu.fallback}</summary>
          <pre className="log">{gpu.fallbackReason}</pre>
        </details>
      )}
      {rec.notes.length > 0 && (
        <ul className="hw-notes small">
          {rec.notes.map((n) => (
            <li key={n}>{t.hardware.notes[n]}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
