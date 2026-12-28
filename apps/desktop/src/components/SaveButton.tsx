import { useState } from 'react';
import type { GeneratedImage } from '@lap/engine-api';
import { format, zhTW as t } from '../i18n/zh-TW';
import { Icon } from './Icon';

/** 把圖片存到電腦（桌面版存到「下載項目」），回傳存好的完整路徑 */
export type SaveImage = (img: GeneratedImage) => Promise<string>;

type SaveState = { status: 'idle' | 'saving' | 'failed' } | { status: 'saved'; path: string };

interface Props {
  img: GeneratedImage;
  /** 桌面版提供；沒有時（瀏覽器）改用一般的下載連結 */
  onSave?: SaveImage;
  /** 顯示成圖示（大圖右上角）；預設是文字連結 */
  icon?: boolean;
}

/** 下載按鈕與存檔結果。換一張圖時請給不同的 key，狀態才會重設。 */
export function SaveButton({ img, onSave, icon }: Props) {
  const [state, setState] = useState<SaveState>({ status: 'idle' });
  const saving = state.status === 'saving';
  const cls = icon ? 'icon-btn' : 'link';
  const label = saving ? t.results.saving : t.results.download;
  const content = icon ? <Icon name="download" /> : label;

  const save = async () => {
    setState({ status: 'saving' });
    try {
      setState({ status: 'saved', path: await onSave!(img) });
    } catch {
      setState({ status: 'failed' });
    }
  };

  return (
    <>
      {onSave ? (
        <button type="button" className={cls} aria-label={label} title={label} disabled={saving} onClick={() => void save()}>
          {content}
        </button>
      ) : (
        <a className={cls} aria-label={label} title={label} href={img.dataUrl} download={fileName(img)}>
          {content}
        </a>
      )}
      {state.status === 'saved' && (
        <p className="small saved" role="status" title={state.path}>
          {format(t.results.saved, { name: baseName(state.path) })}
        </p>
      )}
      {state.status === 'failed' && (
        <p className="small error" role="alert">
          {t.results.saveFailed}
        </p>
      )}
    </>
  );
}

function fileName(img: GeneratedImage): string {
  return `ai-${img.seed}.${img.dataUrl.startsWith('data:image/png') ? 'png' : 'svg'}`;
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
