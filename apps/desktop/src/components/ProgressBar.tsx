import type { JobProgress } from '@lap/engine-api';
import { format, zhTW as t } from '../i18n/zh-TW';

export function ProgressBar({ progress: p }: { progress: JobProgress }) {
  const done = (p.imageIndex - 1) * p.totalSteps + p.step;
  const total = p.totalSteps * p.imageCount;
  const pct = p.status === 'completed' ? 100 : total > 0 ? Math.round((done / total) * 100) : 0;
  const label =
    p.status === 'running'
      ? format(t.progress.running, {
          image: p.imageIndex,
          images: p.imageCount,
          step: p.step,
          steps: p.totalSteps,
        })
      : t.progress[p.status];

  return (
    <div className="progress">
      <div
        className="progress-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={label}
      >
        <div className={`progress-fill status-${p.status}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="progress-label">{label}</span>
    </div>
  );
}
