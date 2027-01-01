import { imageKey } from './components/image';
import type { DrawnImage } from './draw/prompt';

/**
 * 生成歷史紀錄。
 * 存在 IndexedDB（圖片空間比 localStorage 大很多），每個帳號分開存放；
 * 沒登入時的擁有者是 GUEST。介面用的 load／save 都是同步的：開啟時先全部讀進記憶體，寫入在背景進行。
 */
const OLD_KEY = 'lap.history.v1';
export const HISTORY_LIMIT = 100;
export const GUEST = 'guest';

export interface HistoryStore {
  load(): DrawnImage[];
  /** 存下新的圖。清單裡少了某張圖不代表刪除，刪除要用 remove。 */
  save(items: DrawnImage[]): void;
  /** 使用者刪除圖片（有帳號時，雲端與其他電腦也會刪除） */
  remove(items: DrawnImage[]): void;
  /** 同步帶來變動時通知介面 */
  subscribe?(fn: (items: DrawnImage[]) => void): () => void;
}

/** 舊版的紀錄（localStorage，約 5 MB）；IndexedDB 無法使用時也用它 */
export function localHistory(storage: Storage | undefined = globalThis.localStorage): HistoryStore {
  const store: HistoryStore = {
    load() {
      try {
        const raw = storage?.getItem(OLD_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? (parsed as DrawnImage[]) : [];
      } catch {
        return [];
      }
    },
    save(items) {
      // 空間不足時從最舊的開始捨棄，確保新畫好的圖一定留得住
      for (let keep = Math.min(items.length, HISTORY_LIMIT); keep >= 0; keep--) {
        try {
          storage?.setItem(OLD_KEY, JSON.stringify(items.slice(0, keep)));
          return;
        } catch {
          // 再少留一張試試
        }
      }
    },
    remove: (gone) => store.save(without(store.load(), gone)),
  };
  return store;
}

function without(items: DrawnImage[], gone: DrawnImage[]): DrawnImage[] {
  const keys = new Set(gone.map(imageKey));
  return items.filter((img) => !keys.has(imageKey(img)));
}

export function memoryHistory(initial: DrawnImage[] = []): HistoryStore {
  let items = initial;
  return {
    load: () => items,
    save: (next) => {
      items = next.slice(0, HISTORY_LIMIT);
    },
    remove: (gone) => {
      items = without(items, gone);
    },
  };
}

interface Row {
  owner: string;
  key: string;
  image: DrawnImage;
  /** 已上傳到雲端的檔案；沒有代表還沒上傳 */
  fileId?: string;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

function openDb(): Promise<IDBDatabase> {
  const req = indexedDB.open('lap', 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('images', { keyPath: ['owner', 'key'] }).createIndex('owner', 'owner');
    req.result.createObjectStore('deleted', { keyPath: ['owner', 'key'] }).createIndex('owner', 'owner');
  };
  return result(req);
}

const newestFirst = (a: Row, b: Row) => (a.image.createdAt < b.image.createdAt ? 1 : a.image.createdAt > b.image.createdAt ? -1 : 0);

/** 存在 IndexedDB 的歷史紀錄；同步（sync.ts）也透過它讀寫 */
export class StoredHistory implements HistoryStore {
  private listeners = new Set<(items: DrawnImage[]) => void>();
  private changed = new Set<() => void>();
  /** 已經移出這台電腦的圖；介面手上的清單可能還有，存檔時不要又加回來 */
  private gone = new Set<string>();
  private writes: Promise<void> = Promise.resolve();
  private writeError?: unknown;

  private constructor(
    private readonly db: IDBDatabase,
    private readonly owner: string,
    private rows: Row[],
    private deleted: Set<string>,
  ) {}

  static async open(owner: string): Promise<StoredHistory> {
    const db = await openDb();
    const tx = db.transaction(['images', 'deleted']);
    const [rows, deleted] = await Promise.all([
      result(tx.objectStore('images').index('owner').getAll(owner)) as Promise<Row[]>,
      result(tx.objectStore('deleted').index('owner').getAll(owner)) as Promise<{ key: string }[]>,
    ]);
    // 同一批圖的時間相同，種子由小到大排
    rows.sort((a, b) => newestFirst(a, b) || a.image.seed - b.image.seed);
    const history = new StoredHistory(db, owner, rows, new Set(deleted.map((d) => d.key)));
    if (owner === GUEST) await history.migrate();
    return history;
  }

  load(): DrawnImage[] {
    return this.rows.map((r) => r.image);
  }

  save(items: DrawnImage[]): void {
    const known = new Set(this.rows.map((r) => r.key));
    const added: Row[] = [];
    for (const image of items) {
      const key = imageKey(image);
      if (known.has(key) || this.gone.has(key) || this.deleted.has(key)) continue;
      known.add(key);
      added.push({ owner: this.owner, key, image });
    }
    if (added.length === 0) return;
    this.rows = [...added, ...this.rows].sort(newestFirst);
    const pruned = this.prune();
    this.write((images) => {
      added.filter((r) => !pruned.includes(r.key)).forEach((r) => images.put(r));
      pruned.forEach((k) => images.delete([this.owner, k]));
    });
    this.changed.forEach((fn) => fn());
  }

  remove(items: DrawnImage[]): void {
    const keys = items.map(imageKey);
    const gone = new Set(keys);
    this.rows = this.rows.filter((r) => !gone.has(r.key));
    keys.forEach((k) => (this.owner === GUEST ? this.gone : this.deleted).add(k));
    this.write((images, deleted) => {
      for (const key of keys) {
        images.delete([this.owner, key]);
        if (this.owner !== GUEST) deleted.put({ owner: this.owner, key });
      }
    });
    this.changed.forEach((fn) => fn());
  }

  subscribe(fn: (items: DrawnImage[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ── 以下給同步使用 ──

  /** 使用者新增或刪除圖片時通知（同步造成的變動不通知） */
  onLocalChange(fn: () => void): () => void {
    this.changed.add(fn);
    return () => this.changed.delete(fn);
  }

  has(key: string): boolean {
    return this.rows.some((r) => r.key === key);
  }

  /** 還沒上傳的圖，從最舊的開始 */
  pending(): Pick<Row, 'key' | 'image'>[] {
    return this.rows.filter((r) => !r.fileId).reverse();
  }

  /** 使用者刪除了，但還沒通知雲端 */
  pendingDeletes(): string[] {
    return [...this.deleted];
  }

  isDeleted(key: string): boolean {
    return this.deleted.has(key);
  }

  clearDelete(key: string): void {
    this.deleted.delete(key);
    this.gone.add(key);
    this.write((_, deleted) => deleted.delete([this.owner, key]));
  }

  markUploaded(key: string, fileId: string): void {
    const row = this.rows.find((r) => r.key === key);
    if (!row) return;
    row.fileId = fileId;
    const pruned = this.prune();
    this.write((images) => {
      if (!pruned.includes(key)) images.put(row);
      pruned.forEach((k) => images.delete([this.owner, k]));
    });
    if (pruned.length > 0) this.notify();
  }

  /** 加入從雲端下載的圖 */
  addFromCloud(image: DrawnImage, fileId: string): void {
    const key = imageKey(image);
    if (this.has(key) || this.deleted.has(key)) return;
    this.gone.delete(key);
    const row: Row = { owner: this.owner, key, image, fileId };
    const at = this.rows.findIndex((r) => newestFirst(row, r) < 0);
    this.rows = at < 0 ? [...this.rows, row] : [...this.rows.slice(0, at), row, ...this.rows.slice(at)];
    const pruned = this.prune();
    this.write((images) => {
      if (!pruned.includes(key)) images.put(row);
      pruned.forEach((k) => images.delete([this.owner, k]));
    });
    this.notify();
  }

  /** 其他電腦刪除了這張圖 */
  removeFromCloud(key: string): void {
    if (!this.has(key)) return;
    this.rows = this.rows.filter((r) => r.key !== key);
    this.gone.add(key);
    this.write((images) => images.delete([this.owner, key]));
    this.notify();
  }

  /** 等背景寫入完成；有任何一次寫入失敗就丟出錯誤 */
  async flush(): Promise<void> {
    await this.writes;
    if (this.writeError) throw this.writeError;
  }

  /** 放進登入前畫的圖，並更新畫面 */
  importImages(images: DrawnImage[]): void {
    this.save(images);
    this.notify();
  }

  async close(): Promise<void> {
    await this.writes;
    this.db.close();
  }

  /** 超過上限時移除最舊的圖。有帳號時只移除已經在雲端的，還沒上傳的一定留著。 */
  private prune(): string[] {
    const out: string[] = [];
    for (let i = this.rows.length - 1; i >= 0 && this.rows.length - out.length > HISTORY_LIMIT; i--) {
      const row = this.rows[i]!;
      if (this.owner === GUEST || row.fileId) out.push(row.key);
    }
    if (out.length > 0) {
      out.forEach((k) => this.gone.add(k));
      this.rows = this.rows.filter((r) => !out.includes(r.key));
    }
    return out;
  }

  private notify() {
    const items = this.load();
    this.listeners.forEach((fn) => fn(items));
  }

  private write(fn: (images: IDBObjectStore, deleted: IDBObjectStore) => void): void {
    this.writes = this.writes.then(async () => {
      try {
        const tx = this.db.transaction(['images', 'deleted'], 'readwrite');
        fn(tx.objectStore('images'), tx.objectStore('deleted'));
        await done(tx);
      } catch (e) {
        // 寫不進硬碟時，這次開啟期間仍看得到圖
        this.writeError = e;
        console.error('history write failed', e);
      }
    });
  }

  /** 把舊版存在 localStorage 的圖搬過來，確定寫入後才刪掉舊的 */
  private async migrate(): Promise<void> {
    const old = localHistory().load().filter((img) => !this.has(imageKey(img)));
    this.save(old);
    await this.writes;
    if (!this.writeError) localStorage.removeItem(OLD_KEY);
  }
}
