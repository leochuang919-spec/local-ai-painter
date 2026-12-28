import { CloudError, type CloudItem, type CloudStore } from './cloud';
import type { DocName, StampedDoc } from './docs';
import { imageToPng, pngToImage } from './png';

export interface DriveRequest {
  method: 'GET' | 'POST' | 'PATCH';
  /** 以 /drive/v3/ 或 /upload/drive/v3/ 開頭；主機與登入憑證由 Rust 後端加上 */
  path: string;
  contentType?: string;
  body?: Uint8Array;
}
export type DriveFetch = (req: DriveRequest) => Promise<{ status: number; body: Uint8Array }>;

/** 使用者在自己的雲端硬碟裡會看到的資料夾與檔名 */
export type DriveNames = Record<'folder' | DocName, string>;

interface DriveFile {
  id: string;
  trashed?: boolean;
  appProperties?: Record<string, string>;
}

const utf8 = (s: string) => new TextEncoder().encode(s);
const FILES = '/drive/v3/files';
const UPLOAD = '/upload/drive/v3/files';

/** Google 雲端硬碟。權限是 drive.file：只看得到本軟體自己建立的檔案。 */
export class DriveCloud implements CloudStore {
  private folder?: Promise<string>;

  constructor(
    private readonly send: DriveFetch,
    private readonly names: DriveNames,
  ) {}

  async list(): Promise<CloudItem[]> {
    // 使用者可能把資料夾丟掉了，每次同步都重新確認，才不會傳進垃圾桶
    this.folder = undefined;
    const files = await this.find('image');
    return files.flatMap((f) => {
      const { lapKey: key, lapCreated: createdAt, lapDeleted } = f.appProperties ?? {};
      if (!key || !createdAt) return [];
      return [{ id: f.id, key, createdAt, state: lapDeleted ? 'deleted' : f.trashed ? 'gone' : 'live' } as const];
    });
  }

  async upload(key: string, img: Parameters<CloudStore['upload']>[1]): Promise<string> {
    const png = imageToPng(img);
    return this.create(
      {
        name: `ai-${img.createdAt.slice(0, 19).replace(/:/g, '-')}-${img.seed}.png`,
        appProperties: { lapKind: 'image', lapKey: key, lapCreated: img.createdAt },
      },
      'image/png',
      png,
    );
  }

  async download(id: string) {
    return pngToImage(await this.request({ method: 'GET', path: `${FILES}/${id}?alt=media` }));
  }

  async remove(id: string): Promise<void> {
    // 只丟進垃圾桶，30 天內仍可在雲端硬碟復原
    await this.json('PATCH', `${FILES}/${id}?fields=id`, { trashed: true, appProperties: { lapDeleted: '1' } });
  }

  async readDoc(name: DocName): Promise<StampedDoc | null> {
    const file = await this.docFile(name);
    if (!file) return null;
    const raw = await this.request({ method: 'GET', path: `${FILES}/${file.id}?alt=media` });
    try {
      const v = JSON.parse(new TextDecoder().decode(raw)) as StampedDoc;
      return typeof v?.at === 'string' && v.value && typeof v.value === 'object' ? v : null;
    } catch {
      return null;
    }
  }

  async writeDoc(name: DocName, doc: StampedDoc): Promise<void> {
    const body = utf8(JSON.stringify(doc));
    const file = await this.docFile(name);
    if (file) {
      await this.request({
        method: 'PATCH',
        path: `${UPLOAD}/${file.id}?uploadType=media&fields=id`,
        contentType: 'application/json',
        body,
      });
    } else {
      await this.create({ name: this.names[name], appProperties: { lapKind: name } }, 'application/json', body);
    }
  }

  private async docFile(name: DocName): Promise<DriveFile | undefined> {
    return (await this.find(name)).find((f) => !f.trashed);
  }

  private async find(kind: 'image' | 'folder' | DocName): Promise<DriveFile[]> {
    const out: DriveFile[] = [];
    let page = '';
    do {
      const q = new URLSearchParams({
        q: `appProperties has { key='lapKind' and value='${kind}' }`,
        fields: 'nextPageToken,files(id,trashed,appProperties)',
        orderBy: 'createdTime',
        pageSize: '1000',
        ...(page && { pageToken: page }),
      });
      const res = await this.json<{ files?: DriveFile[]; nextPageToken?: string }>('GET', `${FILES}?${q}`);
      out.push(...(res.files ?? []));
      page = res.nextPageToken ?? '';
    } while (page);
    return out;
  }

  private getFolder(): Promise<string> {
    this.folder ??= (async () => {
      const found = (await this.find('folder')).find((f) => !f.trashed);
      if (found) return found.id;
      const made = await this.json<DriveFile>('POST', `${FILES}?fields=id`, {
        name: this.names.folder,
        mimeType: 'application/vnd.google-apps.folder',
        appProperties: { lapKind: 'folder' },
      });
      return made.id;
    })();
    this.folder.catch(() => (this.folder = undefined));
    return this.folder;
  }

  private async create(meta: Record<string, unknown>, type: string, content: Uint8Array): Promise<string> {
    const parents = [await this.getFolder()];
    const boundary = `lap-${crypto.randomUUID()}`;
    const head = utf8(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ ...meta, parents })}\r\n` +
        `--${boundary}\r\nContent-Type: ${type}\r\n\r\n`,
    );
    const tail = utf8(`\r\n--${boundary}--`);
    const body = new Uint8Array(head.length + content.length + tail.length);
    body.set(head);
    body.set(content, head.length);
    body.set(tail, head.length + content.length);
    try {
      const raw = await this.request({
        method: 'POST',
        path: `${UPLOAD}?uploadType=multipart&fields=id`,
        contentType: `multipart/related; boundary=${boundary}`,
        body,
      });
      return (JSON.parse(new TextDecoder().decode(raw)) as DriveFile).id;
    } catch (e) {
      // 資料夾可能剛被使用者刪掉，下次重新尋找或建立
      this.folder = undefined;
      throw e;
    }
  }

  private async json<T>(method: DriveRequest['method'], path: string, body?: unknown): Promise<T> {
    const raw = await this.request({
      method,
      path,
      ...(body !== undefined && { contentType: 'application/json', body: utf8(JSON.stringify(body)) }),
    });
    return JSON.parse(new TextDecoder().decode(raw)) as T;
  }

  private async request(req: DriveRequest): Promise<Uint8Array> {
    const res = await this.send(req);
    if (res.status >= 200 && res.status < 300) return res.body;
    const detail = new TextDecoder().decode(res.body).slice(0, 500);
    if (res.status === 401) throw new CloudError('SIGNED_OUT', detail);
    if (res.status === 403 && detail.includes('storageQuotaExceeded')) throw new CloudError('QUOTA', detail);
    throw new CloudError('CLOUD', `HTTP ${res.status} ${detail}`);
  }
}
