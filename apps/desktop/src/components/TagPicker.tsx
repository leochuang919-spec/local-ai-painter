import { useState } from 'react';
import { hasTag, toggleTag } from '../draw/prompt';
import { TAG_GROUPS, type TagGroupId } from '../draw/tags';
import { zhTW as t } from '../i18n/zh-TW';

/** 用中文按鈕選，寫進提示詞的是模型看得懂的英文 */
export function TagPicker({ prompt, onChange }: { prompt: string; onChange: (p: string) => void }) {
  const [open, setOpen] = useState<TagGroupId>('who');
  const group = TAG_GROUPS.find((g) => g.id === open)!;
  return (
    <div className="tags">
      <div className="tag-groups" role="group" aria-label={t.tagPicker.label}>
        {TAG_GROUPS.map((g) => (
          <button key={g.id} type="button" className="tag-tab" aria-pressed={g.id === open} onClick={() => setOpen(g.id)}>
            {t.tagPicker.groups[g.id]}
          </button>
        ))}
      </div>
      <div className="tag-list">
        {group.tags.map((tag) => (
          <button
            key={tag}
            type="button"
            className="chip"
            title={tag}
            aria-pressed={hasTag(prompt, tag)}
            onClick={() => onChange(toggleTag(prompt, tag))}
          >
            {t.tagPicker.tags[tag]}
          </button>
        ))}
      </div>
    </div>
  );
}
