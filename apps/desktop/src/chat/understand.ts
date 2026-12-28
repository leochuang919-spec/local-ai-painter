import type { StyleId } from '../draw/prompt';
import { COLORABLE, COLORS, EYES, FILLERS, HAIR, HAIR_TERMS, TERMS, type Group } from './lexicon';

/**
 * 聽懂對話裡的中文：用詞庫把句子轉成模型看得懂的英文，並記住目前畫面有哪些東西。
 * 全部在本機執行。聽不懂的部分會列出來，不會假裝聽懂。
 */

export type Shape = 'square' | 'portrait' | 'landscape';

/** 畫面裡的一樣東西 */
export interface Item {
  /** 顯示給使用者看的說法 */
  zh: string;
  en: string;
  group?: Group;
  /** 去掉顏色的英文，用來判斷「紅色洋裝」和「洋裝」是同一件 */
  base?: string;
}

/** 目前這張圖的描述；每一句話都在它上面修改 */
export interface Scene {
  items: Item[];
  /** 不要出現的東西 */
  avoid: Item[];
  styleId: StyleId;
  shape: Shape;
}

export interface Understanding {
  scene: Scene;
  /** new：畫新的；edit：接著上一張改；again：同樣的描述再畫一次；none：沒聽懂 */
  kind: 'new' | 'edit' | 'again' | 'none';
  count: number;
  /** 改動太大（換場景、換主角、換尺寸），不適合拿上一張圖接著改 */
  fresh: boolean;
  added: string[];
  removed: string[];
  style?: StyleId;
  shape?: Shape;
  unknown: string[];
}

export const emptyScene = (styleId: StyleId): Scene => ({ items: [], avoid: [], styleId, shape: 'square' });

const STYLES: [RegExp, StyleId][] = [
  [/夕陽|黃昏|日落|傍晚|暖光/, 'sunset'],
  [/夜晚|晚上|夜色|夜景|深夜|半夜/, 'night'],
  [/水彩(畫|風)?/, 'watercolor'],
  [/電視動畫|卡通|動畫(風格|風)?/, 'tv'],
  [/精緻(光影)?|電影感/, 'glow'],
];
const SHAPES: [RegExp, Shape][] = [
  [/直式|直的|直向|手機桌布/, 'portrait'],
  [/橫式|橫的|橫向|電腦桌布/, 'landscape'],
  [/正方形|方形/, 'square'],
];
const RESET = /重新開始|從頭開始|從頭來|全部清掉|清空|換個主題|畫別的|畫新的|新的圖/;
const AGAIN = /不一樣的|重畫(一次|一張)?|重新畫(一次|一張)?|換一張|再(畫|來|生成|試)?(一|兩|二|三|四|[1-8])(張|次|遍)|再畫|再試/;
const START = /^(請|麻煩|可以|能不能)?(你)?(幫我|給我|我想要|我要)?(畫|生成|產生)(?!成|得|面|風)/;
const KEEP = /不變|保持|維持|照舊|不要(改|動|變|換)|別(改|動|變|換)/;
const NOT = /不要|不用|不想要|拿掉|去掉|移除|刪掉|刪除|拿走|沒有|別有|別/;
const CHANGE = /改|換|變/;
const DIGITS: Record<string, number> = { 一: 1, 兩: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8 };
const COUNT = /([一兩二三四五六七八]|[1-8])張/;

type Token =
  | { kind: 'term'; zh: string; en: string; group: Group }
  | { kind: 'color'; zh: string; name: string; en: string; hair: string }
  | { kind: 'hair' | 'eyes'; zh: string }
  | { kind: 'unknown'; zh: string };

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const starts = <T extends { zh: string }>(list: T[]) => list.find((x) => rest.startsWith(x.zh));
    const term = starts(TERMS);
    const color = starts(COLORS);
    const hair = starts(HAIR);
    const eyes = starts(EYES);
    const filler = starts(FILLERS);
    const best = Math.max(...[term, color, hair, eyes, filler].map((x) => x?.zh.length ?? 0));
    if (best === 0) {
      const last = out[out.length - 1];
      if (/[\s、]/.test(rest[0]!)) {
        // 空白與頓號只是分隔
      } else if (last?.kind === 'unknown') last.zh += rest[0];
      else out.push({ kind: 'unknown', zh: rest[0]! });
      i += 1;
      continue;
    }
    if (color?.zh.length === best) {
      // 「紅」這種單字只有後面緊接名詞才是顏色
      const next = text.slice(i + best);
      const followed = [...HAIR, ...EYES, ...TERMS.filter((t) => COLORABLE.has(t.group) || HAIR_TERMS.has(t.group))].some((x) => next.startsWith(x.zh));
      if (best > 1 || followed) out.push({ kind: 'color', zh: color.zh, name: color.name, en: color.en, hair: color.hair ?? color.en });
      else out.push({ kind: 'unknown', zh: color.zh });
    } else if (term?.zh.length === best) out.push({ kind: 'term', ...term });
    else if (hair?.zh.length === best) out.push({ kind: 'hair', zh: hair.zh });
    else if (eyes?.zh.length === best) out.push({ kind: 'eyes', zh: eyes.zh });
    i += best;
  }
  return out;
}

/** 一個子句裡提到的東西，已把顏色和名詞配對好 */
function itemsIn(text: string): { items: Item[]; unknown: string[] } {
  const tokens = tokenize(text);
  const items: Item[] = [];
  const unknown: string[] = [];
  const used = new Set<number>();
  const noun = (k: number) => {
    const t = tokens[k];
    return t && !used.has(k) && (t.kind === 'hair' || t.kind === 'eyes' || (t.kind === 'term' && COLORABLE.has(t.group)));
  };
  const paint = (c: Extract<Token, { kind: 'color' }>, k: number) => {
    const n = tokens[k]!;
    used.add(k);
    if (n.kind === 'hair') items.push({ zh: `${c.name}頭髮`, en: `${c.hair} hair`, group: 'hairColor' });
    else if (n.kind === 'eyes') items.push({ zh: `${c.name}眼睛`, en: `${c.en} eyes`, group: 'eyeColor' });
    else if (n.kind === 'term') items.push({ zh: `${c.name}${n.zh}`, en: `${c.en} ${n.en}`, group: n.group, base: n.en });
  };
  tokens.forEach((t, i) => {
    if (t.kind !== 'color') return;
    used.add(i);
    const after = tokens[i + 1];
    if (after?.kind === 'term' && HAIR_TERMS.has(after.group)) {
      // 「銀色長髮」：顏色算頭髮的，長髮本身也要留著
      items.push({ zh: `${t.name}頭髮`, en: `${t.hair} hair`, group: 'hairColor' });
      return;
    }
    // 「銀色的頭髮」在後面，「頭髮改成銀色」在前面
    if (noun(i + 1)) paint(t, i + 1);
    else if (noun(i - 1)) paint(t, i - 1);
    else unknown.push(t.zh);
  });
  tokens.forEach((t, i) => {
    if (used.has(i)) return;
    // 單獨的「背景」「頭髮」「眼睛」只是在說改哪裡
    if (t.kind === 'term') {
      if (t.group !== 'background') items.push({ zh: t.zh.replace(/在$/, '著'), en: t.en, group: t.group, base: t.en });
    } else if (t.kind === 'unknown') unknown.push(t.zh);
  });
  return { items, unknown };
}

/** 新的一句話會取代同一組的舊東西；場景類只有說「改成」才取代，否則是加上去 */
const REPLACES = new Set<Group>(['subject', 'hairColor', 'hairLength', 'hairStyle', 'eyeColor', 'eyes', 'face', 'pose', 'framing', 'top', 'background', 'season']);
const same = (a: Item, b: Item) => a.en === b.en || (a.base !== undefined && a.base === b.base);

export function understand(text: string, before: Scene, hasImage: boolean): Understanding {
  let rest = text.trim();
  const reset = RESET.test(rest);
  rest = rest.replace(RESET, '，');
  // 「幫我畫一隻貓」是新的圖；「再畫一張」不是
  const startsNew = START.test(rest) && !/^(請)?(你)?(幫我)?(再|重)/.test(rest);
  const again = AGAIN.test(rest);
  const countMatch = rest.match(COUNT)?.[1] ?? (again ? rest.match(/再.?([一兩二三四1-8])/)?.[1] : undefined);
  const count = countMatch ? (DIGITS[countMatch] ?? Number(countMatch)) : 1;
  rest = rest.replace(AGAIN, '，').replace(COUNT, '');

  const parts: { items: Item[]; not: boolean; change: boolean; from?: Item[] }[] = [];
  const unknown: string[] = [];
  let style: StyleId | undefined;
  let shape: Shape | undefined;

  for (const raw of rest.split(/[，。,；;！!？?\n]+|但是|但/)) {
    let clause = raw.trim();
    if (!clause || KEEP.test(clause)) continue;
    if (!/[\u3400-\u9fff]/.test(clause)) {
      // 直接打英文時照樣使用
      parts.push({ items: [{ zh: clause, en: clause }], not: false, change: false });
      continue;
    }
    for (const [re, id] of STYLES) if (re.test(clause)) ((style = id), (clause = clause.replace(re, '')));
    for (const [re, id] of SHAPES) if (re.test(clause)) ((shape = id), (clause = clause.replace(re, '')));
    // 「沒有人」是一種畫面，不是拿掉東西
    const empty = TERMS.find((t) => t.en.startsWith('no humans') && clause.includes(t.zh));
    if (empty) {
      parts.push({ items: [{ zh: empty.zh, en: empty.en, group: empty.group, base: empty.en }], not: false, change: true });
      clause = clause.replace(empty.zh, '');
    }
    // 「帽子換成皇冠」：前面的換掉，後面的加上
    const swap = clause.match(/^(.*?)(?:改|換|變)(?:成|為|作)?(.+)$/);
    if (swap && !NOT.test(clause)) {
      const to = itemsIn(swap[2]!);
      if (to.items.length > 0) {
        const from = itemsIn(swap[1]!);
        parts.push({ items: to.items, not: false, change: true, from: from.items });
        unknown.push(...from.unknown, ...to.unknown);
        continue;
      }
    }
    const at = clause.search(NOT);
    const pieces: [string, boolean][] = at < 0 ? [[clause, false]] : [[clause.slice(0, at), false], [clause.slice(at).replace(NOT, ''), true]];
    for (const [piece, not] of pieces) {
      const found = itemsIn(piece);
      // 「把帽子拿掉」：要拿掉的東西在前面
      if (!not && at > 0 && !itemsIn(pieces[1]![0]).items.length) parts.push({ items: found.items, not: true, change: false });
      else parts.push({ items: found.items, not, change: CHANGE.test(clause) });
      unknown.push(...found.unknown);
    }
  }

  const mentioned = parts.some((p) => p.items.length > 0) || style !== undefined || shape !== undefined;
  const hasSubject = parts.some((p) => !p.not && p.items.some((i) => i.group === 'subject' || i.group === 'animal'));
  const isNew = reset || before.items.length === 0 || (startsNew && hasSubject);
  const base = isNew ? { ...before, items: [], avoid: [] } : before;

  let items = [...base.items];
  let avoid = [...base.avoid];
  const added: string[] = [];
  const removed: string[] = [];
  let fresh = false;

  for (const p of parts) {
    const from = (p.from ?? []).filter((f) => p.from!.length === 1 || p.items.some((it) => it.group === f.group));
    items = items.filter((x) => !from.some((f) => same(x, f)));
    if (from.some((f) => f.group === 'subject' || f.group === 'animal')) fresh = true;
    for (const it of p.items) {
      if (p.not) {
        items = items.filter((x) => !same(x, it));
        removed.push(it.zh);
        if (!avoid.some((x) => same(x, it))) avoid.push(it);
        continue;
      }
      avoid = avoid.filter((x) => !same(x, it));
      if (items.some((x) => x.en === it.en)) continue;
      // 只取代「這句話之前」就有的東西，同一句提到的可以並存
      const replace = it.group && (p.change || REPLACES.has(it.group));
      items = items.filter((x) => !(same(x, it) || (replace && x.group === it.group && base.items.includes(x))));
      items.push(it);
      added.push(it.zh);
      if (it.group === 'subject' || it.group === 'animal' || it.group === 'place' || it.group === 'framing') fresh = true;
    }
  }

  const scene: Scene = { items, avoid, styleId: style ?? base.styleId, shape: shape ?? base.shape };
  if (scene.shape !== before.shape) fresh = true;

  let kind: Understanding['kind'];
  if (items.length === 0 || (!mentioned && !again)) kind = 'none';
  else if (isNew || !hasImage) kind = 'new';
  else if (!mentioned) kind = 'again';
  else kind = 'edit';

  return { scene: kind === 'none' && !reset ? before : scene, kind, count, fresh, added, removed, style, shape, unknown: unknown.filter((x) => x.trim()) };
}

export const sceneText = (items: Item[]) => items.map((i) => i.en).join(', ');
