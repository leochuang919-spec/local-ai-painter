import { GUEST, localHistory, StoredHistory, type HistoryStore } from '../history';
import { adoptGuestChat, switchOwner } from './docs';
import type { AccountInfo, AccountProvider } from './provider';
import { SyncManager } from './sync';

/** 目前這個帳號（或沒登入）開啟的資料 */
export interface Session {
  user: AccountInfo | null;
  history: HistoryStore;
  sync?: SyncManager;
  /** 登入前在這台電腦畫的圖有幾張 */
  guestCount: number;
  /** 把登入前畫的圖放進目前帳號 */
  importGuest(): Promise<void>;
  close(): void;
}

/** 介面用來操作帳號的功能 */
export interface AccountControl extends Pick<Session, 'user' | 'sync' | 'guestCount' | 'importGuest'> {
  signIn(): Promise<void>;
  cancelSignIn(): Promise<void>;
  signOut(): Promise<void>;
}

/** 開啟時最多等雲端設定這麼久，網路慢時先讓使用者開始用 */
const DOCS_WAIT = 4_000;

const guestSession = (history: HistoryStore, close = () => {}): Session => ({
  user: null,
  history,
  guestCount: 0,
  importGuest: async () => {},
  close,
});

export async function openSession(provider?: AccountProvider): Promise<Session> {
  const user = (await provider?.current().catch(() => null)) ?? null;
  switchOwner(user?.id ?? null);
  let guest: StoredHistory;
  try {
    guest = await StoredHistory.open(GUEST);
  } catch {
    // IndexedDB 不能用時退回舊的存法，此時無法同步
    return guestSession(localHistory());
  }
  if (!provider || !user) {
    return guestSession(guest, () => void guest.close());
  }

  const guestCount = guest.load().length;
  void guest.close();
  const history = await StoredHistory.open(user.id);
  const sync = new SyncManager(provider.cloud(user.id), history);
  void sync.now();
  // 先拿到這個帳號的設定與對話再顯示畫面，換電腦時才會直接是熟悉的設定
  await Promise.race([sync.ready, new Promise((r) => setTimeout(r, DOCS_WAIT))]);
  return {
    user,
    history,
    sync,
    guestCount,
    importGuest: async () => {
      const from = await StoredHistory.open(GUEST);
      const images = from.load();
      // 確定寫進硬碟後，才移除原本的
      history.importImages(images);
      await history.flush();
      from.remove(images);
      await from.close();
      if (adoptGuestChat()) sync.chatChanged();
    },
    close: () => void sync.close().then(() => history.close()),
  };
}
