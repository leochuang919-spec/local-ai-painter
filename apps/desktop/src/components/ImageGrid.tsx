import type { GeneratedImage } from '@lap/engine-api';
import { format, zhTW as t } from '../i18n/zh-TW';

interface Props {
  images: GeneratedImage[];
  empty: string;
  small?: boolean;
  onReuse: (img: GeneratedImage) => void;
}

export function ImageGrid({ images, empty, small, onReuse }: Props) {
  if (images.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className={small ? 'grid grid-small' : 'grid'}>
      {images.map((img, i) => (
        <li key={`${img.createdAt}-${img.seed}-${i}`} className="card">
          <img src={img.dataUrl} alt={img.params.prompt} width={img.width} height={img.height} />
          <div className="card-meta">
            <span>{format(t.results.seed, { seed: img.seed })}</span>
            <button type="button" className="link" onClick={() => onReuse(img)}>
              {t.results.reuse}
            </button>
            {!small && (
              <a className="link" href={img.dataUrl} download={`ai-${img.seed}.${img.dataUrl.startsWith('data:image/png') ? 'png' : 'svg'}`}>
                {t.results.download}
              </a>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
