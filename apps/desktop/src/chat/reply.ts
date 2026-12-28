import { format, zhTW as t } from '../i18n/zh-TW';
import type { Understanding } from './understand';

/** 把理解的結果說給使用者聽，畫之前就能發現有沒有聽錯 */
export function replyText(u: Understanding, continued: boolean): string {
  const c = t.chat.reply;
  const lines: string[] = [];
  const list = (words: string[]) => [...new Set(words)].join('、');
  if (u.kind === 'none') lines.push(c.none);
  if (u.kind === 'again') lines.push(c.again);
  if (u.kind === 'new') lines.push(format(c.new, { items: list(u.scene.items.map((i) => i.zh)) }));
  if (u.kind === 'edit') {
    lines.push(continued ? c.edit : c.redraw);
    if (u.added.length) lines.push(format(c.added, { items: list(u.added) }));
  }
  if (u.kind !== 'none') {
    if (u.removed.length) lines.push(format(c.removed, { items: list(u.removed) }));
    if (u.style) lines.push(format(c.style, { name: t.styles.names[u.style] }));
    if (u.shape) lines.push(format(c.shape, { name: t.sizes[u.shape] }));
  }
  if (u.unknown.length) lines.push(format(c.unknown, { items: list(u.unknown) }));
  return lines.join('\n');
}
