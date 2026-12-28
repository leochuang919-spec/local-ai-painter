import type { DesktopBridge } from '../engine';
import { zhTW as t } from '../i18n/zh-TW';
import type { CloudItem, CloudStore } from './cloud';
import { DriveCloud, type DriveFetch } from './drive';
import { fromBase64, toBase64 } from './png';
import type { DrawnImage } from '../draw/prompt';
import type { DocName, StampedDoc } from './docs';

export interface AccountInfo {
  /** 帳號的固定識別碼（不是 email，email 可能更改） */
  id: string;
  email: string;
}

export interface AccountProvider {
  current(): Promise<AccountInfo | null>;
  /** 開啟瀏覽器讓使用者登入，完成後才 resolve */
  signIn(): Promise<AccountInfo>;
  cancelSignIn(): Promise<void>;
  signOut(): Promise<void>;
  /** 只能存取這個帳號；換帳號後，舊的會失效 */
  cloud(userId: string): CloudStore;
}

/** 桌面版：登入與憑證都由 Rust 後端（account.rs）處理，介面拿不到憑證 */
export function desktopAccount(bridge: Pick<DesktopBridge, 'invoke'>): AccountProvider {
  const send = (account: string): DriveFetch => async ({ method, path, contentType, body }) => {
    const res = await bridge.invoke<{ status: number; body: string }>('drive_request', {
      account,
      method,
      path,
      contentType: contentType ?? null,
      body: body ? toBase64(body) : null,
    });
    return { status: res.status, body: fromBase64(res.body) };
  };
  return {
    current: () => bridge.invoke('account_current'),
    signIn: () => bridge.invoke('account_sign_in', { page: t.account.browserPage }),
    cancelSignIn: () => bridge.invoke('account_cancel'),
    signOut: () => bridge.invoke('account_sign_out'),
    cloud: (userId) => new DriveCloud(send(userId), t.account.driveNames),
  };
}

/** 記憶體裡的假雲端：網頁預覽與測試用 */
export class MemoryCloud implements CloudStore {
  files = new Map<string, CloudItem & { img: DrawnImage }>();
  docs = new Map<DocName, StampedDoc>();
  private next = 1;

  async list() {
    return [...this.files.values()].map(({ img: _, ...item }) => item);
  }
  async upload(key: string, img: DrawnImage) {
    const id = `f${this.next++}`;
    this.files.set(id, { id, key, createdAt: img.createdAt, state: 'live', img });
    return id;
  }
  async download(id: string) {
    return this.files.get(id)!.img;
  }
  async remove(id: string) {
    this.files.get(id)!.state = 'deleted';
  }
  async readDoc(name: DocName) {
    return this.docs.get(name) ?? null;
  }
  async writeDoc(name: DocName, doc: StampedDoc) {
    this.docs.set(name, doc);
  }
}

export function mockAccount(cloud: CloudStore = new MemoryCloud(), signedIn = false): AccountProvider {
  const user = { id: 'preview', email: 'preview@example.com' };
  let current = signedIn ? user : null;
  return {
    current: async () => current,
    signIn: async () => (current = user),
    cancelSignIn: async () => {},
    signOut: async () => {
      current = null;
    },
    cloud: () => cloud,
  };
}
