import type { DrawnImage } from '../draw/prompt';
import { format, zhTW as t } from '../i18n/zh-TW';
import { Icon } from './Icon';
import { imageKey, imageTitle } from './image';

const RECENT = 12;

interface Props {
  images: DrawnImage[];
  selected: DrawnImage | null;
  onSelect: (img: DrawnImage) => void;
  onHistory: () => void;
}

/** 最上方的近期作品縮圖列 */
export function RecentStrip({ images, selected, onSelect, onHistory }: Props) {
  if (images.length === 0) return null;
  const current = selected && imageKey(selected);
  return (
    <div className="strip-row">
      <ul className="strip" aria-label={t.recent.label}>
        {images.slice(0, RECENT).map((img) => (
          <li key={imageKey(img)}>
            <button
              type="button"
              className="thumb"
              aria-label={format(t.recent.open, { title: imageTitle(img), seed: img.seed })}
              aria-pressed={imageKey(img) === current}
              onClick={() => onSelect(img)}
            >
              <img src={img.dataUrl} alt="" />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="tile" aria-label={t.recent.all} title={t.recent.all} onClick={onHistory}>
        <Icon name="history" />
      </button>
    </div>
  );
}
