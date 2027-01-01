// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { PNG } from 'pngjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PARAMS } from '@lap/engine-api';
import { loadChat, saveChat } from '../chat/store';
import type { DrawnImage } from '../draw/prompt';
import { HISTORY_LIMIT, localHistory, StoredHistory } from '../history';
import { loadPrefs, savePrefs } from '../prefs';
import { DriveCloud } from './drive';
import { FakeDrive } from './fakeDrive';
import { imageToPng, pngToImage, toBase64 } from './png';
import type { AccountInfo, AccountProvider } from './provider';
import { openSession, type Session } from './session';

const NAMES = { folder: '本機 AI 繪圖', prefs: '設定.json', chat: '對話.json' };

function picture(n: number, prompt = `圖 ${n}`): DrawnImage {
  const png = new PNG({ width: 2, height: 2 });
  png.data.fill(n % 256);
  return {
    dataUrl: `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`,
    seed: n,
    width: 2,
    height: 2,
    params: { ...DEFAULT_PARAMS, modelId: 'm', prompt: `best quality, ${prompt}`, seed: n },
    createdAt: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(),
    input: { prompt, styleId: 'glow', autoQuality: true },
  };
}

/** 一台電腦：自己的 IndexedDB 與 localStorage，切換過去後才輪到它使用 */
class Computer {
  private idb = new IDBFactory();
  private storage: Record<string, string> = {};
  session!: Session;
  user: AccountInfo | null = null;
  private static active?: Computer;

  constructor(private readonly drives: Record<string, FakeDrive>) {}

  use() {
    const prev = Computer.active;
    if (prev === this) return;
    if (prev) prev.storage = { ...localStorage };
    localStorage.clear();
    Object.entries(this.storage).forEach(([k, v]) => localStorage.setItem(k, v));
    globalThis.indexedDB = this.idb;
    Computer.active = this;
  }

  provider: AccountProvider = {
    current: async () => this.user,
    signIn: async () => this.user!,
    cancelSignIn: async () => {},
    signOut: async () => {},
    cloud: (id) =>
      new DriveCloud(async (req) => {
        if (this.user?.id !== id) throw 'SIGNED_OUT';
        return this.drives[id]!.fetch(req);
      }, NAMES),
  };

  async open(userId: string | null) {
    this.use();
    this.session?.close();
    this.user = userId ? { id: userId, email: `${userId}@example.com` } : null;
    this.session = await openSession(this.provider);
    await this.sync();
  }

  async sync() {
    this.use();
    await this.session.sync?.now();
    // now() 在同步途中呼叫時會多跑一輪，再等一次確保完成
    await this.session.sync?.now();
  }

  draw(...ns: number[]) {
    this.use();
    this.session.history.save([...ns.map((n) => picture(n)), ...this.session.history.load()]);
  }

  seeds() {
    return this.session.history.load().map((i) => i.seed);
  }

  static reset() {
    Computer.active = undefined;
  }
}

let drives: { amy: FakeDrive; bob: FakeDrive };
let home: Computer;
let school: Computer;

beforeEach(() => {
  localStorage.clear();
  Computer.reset();
  drives = { amy: new FakeDrive(), bob: new FakeDrive() };
  home = new Computer(drives);
  school = new Computer(drives);
});
afterEach(() => {
  home.session?.close();
  school.session?.close();
  vi.restoreAllMocks();
});

describe('PNG 附加資料', () => {
  it('提示詞存在圖檔裡，仍是正常的 PNG，還原後完全相同', () => {
    const img = picture(7, '銀髮女孩 🌸');
    const bytes = imageToPng(img);
    // pngjs 會檢查每個區塊的 CRC
    expect(PNG.sync.read(Buffer.from(bytes)).width).toBe(2);
    expect(pngToImage(bytes)).toEqual(img);
  });

  it('拒絕不是本軟體的圖', () => {
    expect(() => pngToImage(PNG.sync.write(new PNG({ width: 1, height: 1 })))).toThrow('NO_METADATA');
    expect(() => imageToPng({ ...picture(1), dataUrl: 'data:image/svg+xml;base64,AA==' })).toThrow('NOT_PNG');
    expect(toBase64(new Uint8Array(100_000)).length).toBe(133_336);
  });
});

describe('跨電腦同步', () => {
  it('換一台電腦登入後，圖片、對話與設定都接著用', async () => {
    await home.open('amy');
    home.draw(1);
    home.draw(3, 2);
    savePrefs({ favorites: ['aam'] });
    saveChat({ messages: [{ id: '1', role: 'user', text: '畫一隻貓' }] });
    await home.sync();

    await school.open('amy');
    expect(school.seeds()).toEqual([3, 2, 1]);
    expect(school.session.history.load()).toEqual(home.session.history.load());
    expect(loadPrefs().favorites).toEqual(['aam']);
    expect(loadChat().messages[0]!.text).toBe('畫一隻貓');

    // 反方向也要通
    school.draw(4);
    await school.sync();
    await home.sync();
    expect(home.seeds()).toEqual([4, 3, 2, 1]);
    expect(drives.amy.named(/\.png$/)).toHaveLength(4);
    expect(drives.amy.named(/^本機 AI 繪圖$/)).toHaveLength(1);
    const folder = drives.amy.named(/^本機 AI 繪圖$/)[0]!.id;
    expect(drives.amy.named(/\.(png|json)$/).every((f) => f.parents?.[0] === folder)).toBe(true);
  });

  it('關掉再打開，圖還在，也不會重複上傳', async () => {
    await home.open('amy');
    home.draw(2, 1);
    await home.sync();
    await home.open('amy');
    expect(home.seeds()).toEqual([2, 1]);
    expect(drives.amy.named(/\.png$/)).toHaveLength(2);
  });

  it('在軟體裡刪除，其他電腦也會刪除', async () => {
    await home.open('amy');
    home.draw(2, 1);
    await home.sync();
    await school.open('amy');
    home.use();
    home.session.history.remove(home.session.history.load().slice(0, 1));
    await home.sync();
    expect(drives.amy.named(/-2\.png$/)[0]!.trashed).toBe(true);
    await school.sync();
    expect(school.seeds()).toEqual([1]);
    await home.sync();
    expect(home.seeds()).toEqual([1]);
  });

  it('沒網路時刪除，下次同步才通知雲端，圖不會跑回來', async () => {
    await home.open('amy');
    home.draw(1);
    await home.sync();
    drives.amy.failNext = { match: /PATCH/, status: 500, body: 'x' };
    home.session.history.remove(home.session.history.load());
    await home.sync();
    await home.open('amy');
    expect(home.seeds()).toEqual([]);
    expect(drives.amy.named(/\.png$/)[0]!.trashed).toBe(true);
  });

  it('自己在雲端硬碟丟掉檔案或整個資料夾時，電腦上的圖保留', async () => {
    await home.open('amy');
    home.draw(1);
    await home.sync();
    drives.amy.files.forEach((f) => (f.trashed = true));
    await home.sync();
    expect(home.seeds()).toEqual([1]);
    // 之後的新圖放進新的資料夾
    home.draw(2);
    await home.sync();
    expect(drives.amy.named(/^本機 AI 繪圖$/)).toHaveLength(2);
    expect(drives.amy.named(/-2\.png$/)[0]!.trashed).toBe(false);
  });

  it('介面拿著舊清單存檔時，不會刪掉剛同步進來的圖', async () => {
    await school.open('amy');
    const stale = school.session.history.load();
    await home.open('amy');
    home.draw(1);
    await home.sync();
    await school.sync();
    school.session.history.save([picture(2), ...stale]);
    expect(school.seeds()).toEqual([2, 1]);
  });

  it('雲端硬碟滿了：說明原因，仍然能下載，圖留在電腦上', async () => {
    await home.open('amy');
    home.draw(1);
    await home.sync();
    await school.open('amy');
    home.use();
    home.draw(2);
    await home.sync();
    school.use();
    school.draw(3);
    drives.amy.failNext = { match: /POST \/upload/, status: 403, body: 'storageQuotaExceeded' };
    await school.session.sync!.now();
    expect(school.session.sync!.getStatus()).toMatchObject({ phase: 'error', error: 'QUOTA' });
    expect(school.seeds()).toEqual([3, 2, 1]);
    await school.sync();
    expect(school.session.sync!.getStatus().phase).toBe('idle');
    expect(drives.amy.named(/-3\.png$/)).toHaveLength(1);
  });

  it('兩邊都改過設定時，以較晚修改的為準', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 5, 1) });
    try {
      await home.open('amy');
      savePrefs({ modelId: 'old' });
      await home.sync();
      await school.open('amy');
      vi.setSystemTime(Date.UTC(2026, 5, 3));
      savePrefs({ modelId: 'school' });
      home.use();
      vi.setSystemTime(Date.UTC(2026, 5, 2));
      savePrefs({ modelId: 'home' });
      await home.sync();
      await school.sync();
      await home.sync();
      expect(loadPrefs().modelId).toBe('school');
    } finally {
      vi.useRealTimers();
    }
  });

  it('畫圖途中不替換對話，畫完再換並通知介面', async () => {
    await home.open('amy');
    await school.open('amy');
    const pulled = vi.fn();
    school.session.sync!.onChatPulled(pulled);
    home.use();
    saveChat({ messages: [{ id: '1', role: 'user', text: '新的' }] });
    await home.sync();
    school.use();
    school.session.sync!.setBusy(true);
    await school.sync();
    expect(loadChat().messages).toEqual([]);
    school.session.sync!.setBusy(false);
    await school.sync();
    expect(loadChat().messages).toHaveLength(1);
    expect(pulled).toHaveBeenCalledTimes(1);
  });
});

describe('多個帳號共用一台電腦', () => {
  it('每個帳號只看得到自己的圖和對話', async () => {
    await home.open('amy');
    home.draw(1);
    saveChat({ messages: [{ id: '1', role: 'user', text: 'amy 的秘密' }] });
    await home.sync();

    await home.open('bob');
    expect(home.seeds()).toEqual([]);
    expect(loadChat().messages).toEqual([]);
    home.draw(2);
    await home.sync();

    await home.open(null);
    expect(home.seeds()).toEqual([]);
    expect(loadChat().messages).toEqual([]);

    await home.open('amy');
    expect(home.seeds()).toEqual([1]);
    expect(loadChat().messages[0]!.text).toBe('amy 的秘密');
    expect(drives.bob.named(/\.png$/)).toHaveLength(1);
    expect(drives.bob.named(/對話/)).toHaveLength(0);
    expect(drives.amy.named(/\.png$/)).toHaveLength(1);
  });

  it('登入前畫的圖不會自動上傳，使用者同意後才放進帳號', async () => {
    await home.open(null);
    home.draw(2, 1);
    saveChat({ messages: [{ id: '1', role: 'user', text: '登入前' }] });
    await home.open('amy');
    expect(home.session.guestCount).toBe(2);
    expect(home.seeds()).toEqual([]);
    expect(drives.amy.named(/\.png$/)).toHaveLength(0);

    await home.session.importGuest();
    await home.sync();
    expect(home.seeds()).toEqual([2, 1]);
    expect(loadChat().messages[0]!.text).toBe('登入前');
    expect(drives.amy.named(/\.png$/)).toHaveLength(2);
    await home.open(null);
    expect(home.seeds()).toEqual([]);
  });
});

describe('本機儲存', () => {
  it('把舊版的紀錄搬過來', async () => {
    localHistory().save([picture(2), picture(1)]);
    await home.open(null);
    // open 會切換電腦的 localStorage，所以在切換後再放一次舊資料
    localHistory().save([picture(2), picture(1)]);
    await home.open(null);
    expect(home.seeds()).toEqual([2, 1]);
    expect(localStorage.getItem('lap.history.v1')).toBeNull();
  });

  it('超過上限時移除最舊的，還沒上傳的一定留著，雲端的保留', async () => {
    const all = Array.from({ length: HISTORY_LIMIT + 3 }, (_, i) => i + 1);
    await home.open('amy');
    home.draw(...all);
    expect(home.seeds()).toHaveLength(HISTORY_LIMIT + 3);
    await home.sync();
    expect(home.seeds()).toHaveLength(HISTORY_LIMIT);
    expect(home.seeds()).not.toContain(1);
    expect(drives.amy.named(/\.png$/).filter((f) => !f.trashed)).toHaveLength(HISTORY_LIMIT + 3);
    await school.open('amy');
    expect(school.seeds()).toHaveLength(HISTORY_LIMIT);
    expect(school.seeds()[0]).toBe(HISTORY_LIMIT + 3);

    const guest = await StoredHistory.open('guest');
    guest.save(all.map((n) => picture(n)));
    expect(guest.load()).toHaveLength(HISTORY_LIMIT);
    await guest.close();
  });
});
