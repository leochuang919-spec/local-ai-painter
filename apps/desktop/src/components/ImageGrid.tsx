import { useState } from 'react';
import type { GeneratedImage } from '@lap/engine-api';
import { format, zhTW as t } from '../i18n/zh-TW';

/** 把圖片存到電腦（桌面版存到「下載項目」），回傳存好的完整路徑 */
export type SaveImage = (img: GeneratedImage) => Promise<string>;

interface Props {
  images: GeneratedImage[];
  empty: string;
  small?: boolean;
  onReuse: (img: GeneratedImage) => void;
  /** 桌面版提供；沒有時（瀏覽器）改用一般的下載連結 */
  onSave?: SaveImage;
}

type SaveState = { status: 'saving' } | { status: 'saved'; path: string } | { status: 'failed' };

export function ImageGrid({ images, empty, small, onReuse, onSave }: Props) {
  const [saves, setSaves] = useState<Record<string, SaveState>>({});
  if (images.length === 0) return <p className="muted">{empty}</p>;

  const save = async (key: string, img: GeneratedImage) => {
    setSaves((s) => ({ ...s, [key]: { status: 'saving' } }));
    try {
      const path = await onSave!(img);
      setSaves((s) => ({ ...s, [key]: { status: 'saved', path } }));
    } catch {
      setSaves((s) => ({ ...s, [key]: { status: 'failed' } }));
    }
  };

  return (
    <ul className={small ? 'grid grid-small' : 'grid'}>
      {images.map((img, i) => {
        const key = `${img.createdAt}-${img.seed}-${i}`;
        const st = saves[key];
        return (
          <li key={key} className="card">
            <img src={img.dataUrl} alt={img.params.prompt} width={img.width} height={img.height} />
            <div className="card-meta">
              <span>{format(t.results.seed, { seed: img.seed })}</span>
              <button type="button" className="link" onClick={() => onReuse(img)}>
                {small ? t.results.reuseShort : t.results.reuse}
              </button>
              {onSave ? (
                <button
                  type="button"
                  className="link"
                  disabled={st?.status === 'saving'}
                  onClick={() => void save(key, img)}
                >
                  {st?.status === 'saving' ? t.results.saving : t.results.download}
                </button>
              ) : (
                <a className="link" href={img.dataUrl} download={fileName(img)}>
                  {t.results.download}
                </a>
              )}
            </div>
            {st?.status === 'saved' && (
              <p className="small saved" role="status" title={st.path}>
                {format(t.results.saved, { name: baseName(st.path) })}
              </p>
            )}
            {st?.status === 'failed' && (
              <p className="small error" role="alert">
                {t.results.saveFailed}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function fileName(img: GeneratedImage): string {
  return `ai-${img.seed}.${img.dataUrl.startsWith('data:image/png') ? 'png' : 'svg'}`;
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
