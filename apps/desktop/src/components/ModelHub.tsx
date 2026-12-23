import { useState } from 'react';
import type { ModelInfo } from '@lap/engine-api';
import aamAnime from '../assets/models/aam-anime.webp';
import counterfeit from '../assets/models/counterfeit-v25.webp';
import { catalogFor } from '../draw/prompt';
import { format, zhTW as t } from '../i18n/zh-TW';
import { CATALOG } from '../models/catalog';
import { loadPrefs, savePrefs } from '../prefs';
import { Icon } from './Icon';

/** 縮圖都是這個專案自己用該模型畫出來的圖 */
const THUMBS: Record<string, string> = { 'aam-anime': aamAnime, 'counterfeit-v25': counterfeit };

type Filter = 'all' | 'anime' | 'general' | 'favorite';
const FILTERS: Filter[] = ['all', 'anime', 'general', 'favorite'];

interface Item {
  key: string;
  name: string;
  /** 沒有時代表還沒下載 */
  model?: ModelInfo;
  style: 'anime' | 'general';
  thumb?: string;
}

interface Props {
  models: ModelInfo[];
  selectedId: string;
  onSelect: (id: string) => void;
  /** 前往模型頁下載；沒有時不顯示未下載的模型 */
  onDownload?: () => void;
  error?: string;
}

/** 模型卡片列：分類、收藏、搜尋 */
export function ModelHub({ models, selectedId, onSelect, onDownload, error }: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [favorites, setFavorites] = useState<string[]>(() => loadPrefs().favorites ?? []);

  const installed: Item[] = models.map((m) => {
    const c = catalogFor(m);
    return { key: c?.id ?? m.id, name: c?.name ?? m.name, model: m, style: c?.style ?? 'general', thumb: c && THUMBS[c.id] };
  });
  const missing: Item[] = onDownload
    ? CATALOG.filter((c) => !installed.some((i) => i.key === c.id)).map((c) => ({
        key: c.id,
        name: c.name,
        style: c.style,
        thumb: THUMBS[c.id],
      }))
    : [];
  const q = query.trim().toLowerCase();
  // 動漫模型排前面；同一類裡已下載的在前
  const sorted = [...installed, ...missing].sort((a, b) => Number(b.style === 'anime') - Number(a.style === 'anime'));
  const items = sorted.filter(
    (i) =>
      (filter === 'all' || (filter === 'favorite' ? favorites.includes(i.key) : i.style === filter)) &&
      i.name.toLowerCase().includes(q),
  );

  const toggleFavorite = (key: string) => {
    const next = favorites.includes(key) ? favorites.filter((k) => k !== key) : [...favorites, key];
    setFavorites(next);
    savePrefs({ favorites: next });
  };

  return (
    <section className="block" aria-labelledby="hub-title">
      <div className="row-between">
        <h2 id="hub-title">{t.hub.title}</h2>
        {onDownload && (
          <button type="button" className="link" onClick={onDownload}>
            {t.hub.manage}
          </button>
        )}
      </div>
      <div className="hub-tools">
        {FILTERS.map((f) => (
          <button key={f} type="button" className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {t.hub.filters[f]}
          </button>
        ))}
        <input
          type="search"
          className="hub-search"
          aria-label={t.hub.search}
          placeholder={t.hub.search}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {items.length === 0 && <p className="muted small">{filter === 'favorite' && !q ? t.hub.noFavorites : t.hub.nothing}</p>}
      <ul className="hub-list" aria-label={t.hub.title}>
        {items.map((i) => {
          const fav = favorites.includes(i.key);
          return (
            <li key={i.key} className="hub-item">
              <button
                type="button"
                className="hub-card"
                aria-pressed={i.model ? i.model.id === selectedId : undefined}
                aria-label={i.model ? i.name : format(t.hub.needDownload, { name: i.name })}
                onClick={() => (i.model ? onSelect(i.model.id) : onDownload?.())}
              >
                <span className="hub-thumb">
                  {i.thumb ? <img src={i.thumb} alt="" /> : <span className="hub-letter">{i.name.slice(0, 1)}</span>}
                  {!i.model && <span className="hub-tag">{t.models.download}</span>}
                </span>
                <span className="hub-name">{i.name}</span>
              </button>
              <button
                type="button"
                className="hub-fav"
                aria-pressed={fav}
                aria-label={format(t.hub.favorite, { name: i.name })}
                onClick={() => toggleFavorite(i.key)}
              >
                <Icon name="star" filled={fav} />
              </button>
            </li>
          );
        })}
      </ul>
      {error && <span className="field-error">{error}</span>}
    </section>
  );
}
