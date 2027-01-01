import type { DrawnImage } from '../draw/prompt';
import type { DocName, StampedDoc } from './docs';

export interface CloudItem {
  id: string;
  /** 圖片的識別（imageKey） */
  key: string;
  createdAt: string;
  /**
   * live：可以下載；deleted：使用者在軟體裡刪除，其他電腦也要刪除；
   * gone：使用者自己在雲端硬碟丟進垃圾桶，電腦上的圖要保留。
   */
  state: 'live' | 'deleted' | 'gone';
}

/** 雲端儲存空間。換雲端服務時只要重寫這一層。 */
export interface CloudStore {
  list(): Promise<CloudItem[]>;
  upload(key: string, img: DrawnImage): Promise<string>;
  download(id: string): Promise<DrawnImage>;
  remove(id: string): Promise<void>;
  readDoc(name: DocName): Promise<StampedDoc | null>;
  writeDoc(name: DocName, doc: StampedDoc): Promise<void>;
}

export type CloudErrorCode =
  | 'SIGNED_OUT'
  | 'NETWORK'
  | 'QUOTA'
  | 'CLOUD'
  | 'CANCELLED'
  | 'TIMEOUT'
  | 'DRIVE_NOT_ALLOWED'
  | 'UNKNOWN';

const CODES: CloudErrorCode[] = ['SIGNED_OUT', 'NETWORK', 'QUOTA', 'CLOUD', 'CANCELLED', 'TIMEOUT', 'DRIVE_NOT_ALLOWED'];

export class CloudError extends Error {
  constructor(
    readonly code: CloudErrorCode,
    detail = '',
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

/** Rust 後端以「代碼: 細節」回報錯誤 */
export function toCloudError(e: unknown): CloudError {
  if (e instanceof CloudError) return e;
  const text = e instanceof Error ? e.message : String(e);
  const code = CODES.find((c) => text.startsWith(c));
  return new CloudError(code ?? 'UNKNOWN', code ? text.slice(code.length).replace(/^: /, '') : text);
}
