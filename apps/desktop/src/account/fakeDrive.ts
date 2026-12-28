import type { DriveFetch } from './drive';

interface File {
  id: string;
  name: string;
  parents?: string[];
  trashed: boolean;
  appProperties: Record<string, string>;
  content?: Uint8Array;
}

/** 測試用的假 Google 雲端硬碟：照官方 API 的格式解析請求 */
export class FakeDrive {
  files: File[] = [];
  /** 下一個請求要回傳的錯誤 */
  failNext?: { match: RegExp; status: number; body: string };
  pageSize = 2;
  private next = 1;

  fetch: DriveFetch = async ({ method, path, contentType, body }) => {
    const url = new URL(path, 'https://drive.test');
    const reply = (status: number, v: unknown) => ({
      status,
      body: v instanceof Uint8Array ? v : new TextEncoder().encode(JSON.stringify(v)),
    });
    if (this.failNext?.match.test(`${method} ${path}`)) {
      const f = this.failNext;
      this.failNext = undefined;
      return reply(f.status, { error: f.body });
    }
    const id = /\/files\/([^/]+)$/.exec(url.pathname)?.[1];
    const file = this.files.find((f) => f.id === id);
    if (id && !file) return reply(404, { error: 'notFound' });

    if (method === 'GET' && file) return reply(200, file.content!);
    if (method === 'GET') {
      const kind = /value='([\w-]+)'/.exec(url.searchParams.get('q')!)![1];
      const all = this.files.filter((f) => f.appProperties.lapKind === kind);
      const from = Number(url.searchParams.get('pageToken') ?? 0);
      const to = from + this.pageSize;
      return reply(200, {
        files: all.slice(from, to).map(({ content: _, ...f }) => f),
        ...(to < all.length && { nextPageToken: String(to) }),
      });
    }
    if (method === 'PATCH' && url.pathname.startsWith('/upload/')) {
      // jsdom 的 TextEncoder 產生的是另一種 Uint8Array，統一轉換
      file!.content = new Uint8Array(body!);
      return reply(200, { id });
    }
    if (method === 'PATCH') {
      const patch = JSON.parse(new TextDecoder().decode(body)) as Partial<File>;
      Object.assign(file!, patch, { appProperties: { ...file!.appProperties, ...patch.appProperties } });
      return reply(200, { id });
    }
    let meta: Partial<File>;
    let content: Uint8Array | undefined;
    if (url.pathname.startsWith('/upload/')) {
      const boundary = /boundary=(.+)$/.exec(contentType!)![1]!;
      // latin1 讓每個字元剛好對應一個位元組，才能用文字找出分隔線
      const text = Buffer.from(body!).toString('latin1');
      const [, head, data] = text.split(`--${boundary}`);
      const part = (s: string) => Buffer.from(s.slice(s.indexOf('\r\n\r\n') + 4, -2), 'latin1');
      meta = JSON.parse(part(head!).toString('utf8')) as Partial<File>;
      content = new Uint8Array(part(data!));
    } else {
      meta = JSON.parse(new TextDecoder().decode(body)) as Partial<File>;
    }
    const made: File = { name: '', appProperties: {}, ...meta, id: `d${this.next++}`, trashed: false, content };
    this.files.push(made);
    return reply(200, { id: made.id });
  };

  named(name: RegExp) {
    return this.files.filter((f) => name.test(f.name));
  }
}
