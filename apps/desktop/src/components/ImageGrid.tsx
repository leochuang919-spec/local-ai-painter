import type { DrawnImage } from '../draw/prompt';
import { format, zhTW as t } from '../i18n/zh-TW';
import { imageKey, imageTitle } from './image';
import { SaveButton, type SaveImage } from './SaveButton';

interface Props {
  images: DrawnImage[];
  empty: string;
  onOpen: (img: DrawnImage) => void;
  onReuse: (img: DrawnImage) => void;
  onSave?: SaveImage;
}

/** 歷史紀錄的圖片格 */
export function ImageGrid({ images, empty, onOpen, onReuse, onSave }: Props) {
  if (images.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="grid">
      {images.map((img) => (
        <li key={imageKey(img)} className="card">
          <button type="button" className="card-image" onClick={() => onOpen(img)}>
            <img src={img.dataUrl} alt={imageTitle(img)} loading="lazy" />
          </button>
          <div className="card-meta">
            <span>{format(t.results.seed, { seed: img.seed })}</span>
            <button type="button" className="link" onClick={() => onReuse(img)}>
              {t.results.reuseShort}
            </button>
            <SaveButton img={img} onSave={onSave} />
          </div>
        </li>
      ))}
    </ul>
  );
}
