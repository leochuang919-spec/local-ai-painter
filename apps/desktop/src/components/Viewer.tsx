import { useEffect, useRef, useState } from 'react';
import type { DrawnImage } from '../draw/prompt';
import { format, zhTW as t } from '../i18n/zh-TW';
import { Icon } from './Icon';
import { imageKey, imageTitle } from './image';
import { SaveButton, type SaveImage } from './SaveButton';

interface Props {
  image: DrawnImage | null;
  onReuse: (img: DrawnImage) => void;
  onSave?: SaveImage;
}

/** 大張結果圖：左上放大、右上下載 */
export function Viewer({ image, onReuse, onSave }: Props) {
  const [zoom, setZoom] = useState(false);
  if (!image) {
    return (
      <div className="viewer viewer-empty">
        <p className="muted">{t.results.empty}</p>
      </div>
    );
  }
  const title = imageTitle(image);
  return (
    <figure className="viewer">
      <img className="viewer-img" src={image.dataUrl} alt={title} />
      <button
        type="button"
        className="icon-btn viewer-zoom"
        aria-label={t.results.zoom}
        title={t.results.zoom}
        onClick={() => setZoom(true)}
      >
        <Icon name="expand" />
      </button>
      <div className="viewer-save">
        <SaveButton key={imageKey(image)} img={image} onSave={onSave} icon />
      </div>
      <figcaption className="viewer-meta">
        <span className="muted small">
          {format(t.results.seed, { seed: image.seed })} · {image.width}×{image.height}
        </span>
        <button type="button" className="link" onClick={() => onReuse(image)}>
          {t.results.reuse}
        </button>
      </figcaption>
      {zoom && <Lightbox image={image} onClose={() => setZoom(false)} />}
    </figure>
  );
}

function Lightbox({ image, onClose }: { image: DrawnImage; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      // 視窗裡只有關閉按鈕可以聚焦
      if (e.key === 'Tab') e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus();
    };
    // 只在開啟與關閉時執行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={t.results.zoom} onClick={onClose}>
      <img src={image.dataUrl} alt={imageTitle(image)} />
      <button ref={close} type="button" className="icon-btn lightbox-close" aria-label={t.results.close} onClick={onClose}>
        <Icon name="close" />
      </button>
    </div>
  );
}
