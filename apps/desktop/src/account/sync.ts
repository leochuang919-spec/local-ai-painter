import { HISTORY_LIMIT, type StoredHistory } from '../history';
import { CloudError, toCloudError, type CloudErrorCode, type CloudStore } from './cloud';
import { applyDoc, DOC_NAMES, onDocsChanged, readDoc, type DocName } from './docs';

export interface SyncStatus {
  phase: 'idle' | 'syncing' | 'error';
  /** 上次成功的時間 */
  at?: Date;
  error?: CloudErrorCode;
  detail?: string;
}

/** 同步設定與對話，以較晚修改的為準。回傳有沒有換成雲端的內容。 */
export async function syncDoc(cloud: CloudStore, name: DocName, canPull: () => boolean = () => true): Promise<boolean> {
  const remote = await cloud.readDoc(name);
  // 等網路的期間使用者可能又改了，所以現在才讀
  const local = readDoc(name);
  const at = local?.at ?? '';
  if (remote && remote.at > at) {
    if (!canPull()) return false;
    applyDoc(name, remote);
    return true;
  }
  if (local && at > (remote?.at ?? '')) await cloud.writeDoc(name, local);
  return false;
}

export async function syncImages(cloud: CloudStore, history: StoredHistory): Promise<void> {
  const deletes = history.pendingDeletes();
  const items = await cloud.list();
  const live = new Map(items.filter((i) => i.state === 'live').map((i) => [i.key, i]));

  // 1. 這台電腦刪掉的，雲端也刪掉
  for (const key of deletes) {
    for (const item of items) if (item.key === key && item.state === 'live') await cloud.remove(item.id);
    live.delete(key);
    history.clearDelete(key);
  }

  // 2. 其他電腦刪掉的，這裡也刪掉
  for (const item of items) if (item.state === 'deleted' && !live.has(item.key)) history.removeFromCloud(item.key);

  // 3. 雲端已經有的，記下來不用再上傳
  for (const { key } of history.pending()) {
    const item = live.get(key);
    if (item) history.markUploaded(key, item.id);
  }

  // 4. 下載其他電腦畫的圖；這台電腦只放最近的
  const recent = [
    ...[...live.values()].filter((i) => !history.has(i.key)),
    ...history.load().map((img) => ({ createdAt: img.createdAt, id: null })),
  ]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, HISTORY_LIMIT);
  for (const item of recent) {
    if (!item.id) continue;
    try {
      history.addFromCloud(await cloud.download(item.id), item.id);
    } catch (e) {
      // 雲端錯誤才中止；單一檔案壞掉時跳過，不影響其他圖
      if (toCloudError(e).code !== 'UNKNOWN') throw e;
      console.warn('skip broken cloud image', item.id, e);
    }
  }

  // 5. 上傳放最後，雲端硬碟滿了也不影響下載。上傳途中被使用者刪除的圖，下次同步會從雲端刪掉。
  let broken: unknown;
  for (const { key, image } of history.pending()) {
    if (history.isDeleted(key)) continue;
    let id: string;
    try {
      id = await cloud.upload(key, image);
    } catch (e) {
      if (toCloudError(e).code !== 'UNKNOWN') throw e;
      // 模擬引擎畫的不是 PNG，只留在這台電腦
      if (!String(e).includes('NOT_PNG')) broken = e;
      continue;
    }
    history.markUploaded(key, id);
  }
  if (broken) throw new CloudError('UNKNOWN', String(broken));
}

const SOON = 3_000;
const REGULAR = 10 * 60_000;

/** 在背景安排同步：開啟時、畫好圖後、每 10 分鐘、重新連上網路時 */
export class SyncManager {
  private status: SyncStatus = { phase: 'idle' };
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private again = false;
  private closed = false;
  private busy = false;
  private chatPulled = new Set<() => void>();
  private cleanup: (() => void)[];
  private markReady = () => {};
  /** 第一次拿完雲端的設定與對話（或失敗）時完成 */
  readonly ready = new Promise<void>((resolve) => (this.markReady = resolve));

  constructor(
    private readonly cloud: CloudStore,
    private readonly history: StoredHistory,
  ) {
    const soon = () => this.schedule(SOON);
    const online = () => this.schedule(0);
    window.addEventListener('online', online);
    this.cleanup = [
      history.onLocalChange(soon),
      onDocsChanged(soon),
      () => window.removeEventListener('online', online),
    ];
  }

  getStatus = (): SyncStatus => this.status;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** 畫圖途中不替換對話 */
  setBusy(busy: boolean): void {
    this.busy = busy;
  }

  onChatPulled(fn: () => void): () => void {
    this.chatPulled.add(fn);
    return () => this.chatPulled.delete(fn);
  }

  chatChanged(): void {
    this.chatPulled.forEach((fn) => fn());
  }

  /** 立即同步；已經在同步時，完成後再同步一次 */
  now(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    clearTimeout(this.timer);
    this.running = this.loop().finally(() => {
      this.running = undefined;
      this.schedule(REGULAR);
    });
    return this.running;
  }

  close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    this.cleanup.forEach((fn) => fn());
    return this.running ?? Promise.resolve();
  }

  private schedule(ms: number) {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.now(), ms);
  }

  private async loop() {
    do {
      this.again = false;
      this.set({ phase: 'syncing', at: this.status.at });
      try {
        for (const name of DOC_NAMES) {
          // 換帳號後（closed）不可以再動這台電腦的設定與對話，那已經是別人的了
          if (this.closed) break;
          const pulled = await syncDoc(this.cloud, name, () => !this.closed && !(name === 'chat' && this.busy));
          if (pulled && name === 'chat') this.chatChanged();
        }
        this.markReady();
        if (!this.closed) await syncImages(this.cloud, this.history);
        this.set({ phase: 'idle', at: new Date() });
      } catch (e) {
        this.markReady();
        const err = toCloudError(e);
        this.set({ phase: 'error', at: this.status.at, error: err.code, detail: err.message });
      }
    } while (this.again && !this.closed);
  }

  private set(s: SyncStatus) {
    this.status = s;
    this.listeners.forEach((fn) => fn());
  }
}
