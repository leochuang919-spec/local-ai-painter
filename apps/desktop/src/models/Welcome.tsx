import { useCallback, useEffect, useState } from 'react';
import { zhTW as t } from '../i18n/zh-TW';
import { ModelsPage } from './ModelsPage';
import type { ModelStore } from './store';

interface Props {
  store: ModelStore;
  onChanged?: () => void;
  onDone: () => void;
}

/** 首次啟動引導：說明軟體 → 下載第一個模型 → 開始畫圖 */
export function Welcome({ store, onChanged, onDone }: Props) {
  const [hasModel, setHasModel] = useState(false);

  const check = useCallback(async () => {
    setHasModel((await store.status()).some((s) => s.installed));
  }, [store]);

  useEffect(() => {
    void check();
  }, [check]);

  return (
    <div className="welcome">
      <h1>{t.welcome.title}</h1>
      <ul>
        {t.welcome.points.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <p className="tip">{t.welcome.tip}</p>
      <ModelsPage
        store={store}
        onChanged={() => {
          onChanged?.();
          void check();
        }}
      />
      <div className="row">
        <button type="button" className="primary" disabled={!hasModel} onClick={onDone}>
          {t.welcome.start}
        </button>
        <button type="button" className="link" onClick={onDone}>
          {t.welcome.skip}
        </button>
      </div>
    </div>
  );
}
