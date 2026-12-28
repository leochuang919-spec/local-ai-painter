/**
 * 會同步的小份資料（設定、對話），存在 localStorage，並記下最後修改時間。
 * 兩台電腦的內容不同時，以較晚修改的為準。
 */
export type DocName = 'prefs' | 'chat';

export const DOC_KEYS: Record<DocName, string> = { prefs: 'lap.prefs.v1', chat: 'lap.chat.v1' };
export const DOC_NAMES = Object.keys(DOC_KEYS) as DocName[];

export interface StampedDoc {
  /** 最後修改時間（ISO 格式）；空字串代表還沒有自己改過 */
  at: string;
  value: unknown;
}

const OWNER_KEY = 'lap.owner';
const GUEST = 'guest';
const listeners = new Set<() => void>();

/** 使用者造成的變動才通知（用來安排同步） */
export function onDocsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function put(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // 空間不足時不會保留到下次，不影響目前使用
  }
}

/** 使用者改了內容；內容沒變時不更新時間 */
export function writeDoc(name: DocName, json: string): void {
  const key = DOC_KEYS[name];
  if (localStorage.getItem(key) === json) return;
  put(key, json);
  put(`${key}.at`, new Date().toISOString());
  listeners.forEach((fn) => fn());
}

export function readDoc(name: DocName): StampedDoc | null {
  const key = DOC_KEYS[name];
  try {
    const raw = localStorage.getItem(key);
    return raw ? { at: localStorage.getItem(`${key}.at`) ?? '', value: JSON.parse(raw) } : null;
  } catch {
    return null;
  }
}

/** 套用雲端的內容（不算使用者的修改） */
export function applyDoc(name: DocName, doc: StampedDoc): void {
  put(DOC_KEYS[name], JSON.stringify(doc.value));
  put(`${DOC_KEYS[name]}.at`, doc.at);
}

/**
 * 換帳號：收起上一個帳號的資料，拿出這個帳號的。
 * 第一次登入的帳號沿用目前的設定，但不會看到別人的對話。
 */
export function switchOwner(id: string | null): void {
  const to = id ?? GUEST;
  const from = localStorage.getItem(OWNER_KEY) ?? GUEST;
  if (from === to) return;
  for (const name of DOC_NAMES) {
    for (const key of [DOC_KEYS[name], `${DOC_KEYS[name]}.at`]) {
      const mine = localStorage.getItem(`${key}@${to}`);
      put(`${key}@${from}`, localStorage.getItem(key));
      put(`${key}@${to}`, null);
      if (name === 'prefs' && mine === null && !key.endsWith('.at')) continue;
      put(key, mine);
    }
  }
  put(OWNER_KEY, to);
}

/** 把登入前的對話搬進目前帳號；帳號已經有對話時不動 */
export function adoptGuestChat(): boolean {
  const key = DOC_KEYS.chat;
  const guest = localStorage.getItem(`${key}@${GUEST}`);
  if (!guest || localStorage.getItem(key)) return false;
  put(`${key}@${GUEST}`, null);
  put(`${key}.at@${GUEST}`, null);
  writeDoc('chat', guest);
  return true;
}
