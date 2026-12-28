import type { DrawnImage } from '../draw/prompt';

/**
 * 把提示詞與設定寫進 PNG 檔裡（iTXt 區塊），讓雲端的每張圖都是完整的一個檔案，
 * 換電腦下載後仍能「套用這張的設定」。圖片本身的像素不會改變。
 */
const KEYWORD = 'local-ai-painter';
const MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PREFIX = 'data:image/png;base64,';

export type ImageMeta = Omit<DrawnImage, 'dataUrl'>;

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  // 一次轉太多會超過函式參數上限，所以分段
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface Chunk {
  type: string;
  start: number;
  end: number;
  data: Uint8Array;
}

function* chunks(png: Uint8Array): Generator<Chunk> {
  if (!MAGIC.every((b, i) => png[i] === b)) throw new Error('NOT_PNG');
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let pos = 8;
  while (pos + 12 <= png.length) {
    const len = view.getUint32(pos);
    const end = pos + 12 + len;
    if (end > png.length) throw new Error('BAD_PNG');
    const type = String.fromCharCode(...png.subarray(pos + 4, pos + 8));
    yield { type, start: pos, end, data: png.subarray(pos + 8, pos + 8 + len) };
    pos = end;
  }
}

/** iTXt 開頭：關鍵字、結束字元、未壓縮（2 位元組）、空的語言與翻譯關鍵字 */
const HEADER = new Uint8Array([...new TextEncoder().encode(KEYWORD), 0, 0, 0, 0, 0]);

export function imageToPng(img: DrawnImage): Uint8Array {
  if (!img.dataUrl.startsWith(PREFIX)) throw new Error('NOT_PNG');
  const png = fromBase64(img.dataUrl.slice(PREFIX.length));
  const { dataUrl: _, ...meta } = img;
  const text = new TextEncoder().encode(JSON.stringify(meta));
  const body = new Uint8Array(4 + HEADER.length + text.length);
  body.set(new TextEncoder().encode('iTXt'));
  body.set(HEADER, 4);
  body.set(text, 4 + HEADER.length);

  const [first] = chunks(png);
  if (first?.type !== 'IHDR') throw new Error('BAD_PNG');
  const out = new Uint8Array(png.length + body.length + 8);
  const view = new DataView(out.buffer);
  out.set(png.subarray(0, first.end));
  view.setUint32(first.end, body.length - 4);
  out.set(body, first.end + 4);
  view.setUint32(first.end + 4 + body.length, crc32(body));
  out.set(png.subarray(first.end), first.end + 8 + body.length);
  return out;
}

export function pngToImage(png: Uint8Array): DrawnImage {
  for (const c of chunks(png)) {
    if (c.type !== 'iTXt' || !HEADER.every((b, i) => c.data[i] === b)) continue;
    const meta = JSON.parse(new TextDecoder().decode(c.data.subarray(HEADER.length))) as ImageMeta;
    if (typeof meta?.createdAt !== 'string' || typeof meta.seed !== 'number' || typeof meta.params?.prompt !== 'string') break;
    // 拿掉附加的資料，還原成和原本一模一樣的圖
    const clean = new Uint8Array(png.length - (c.end - c.start));
    clean.set(png.subarray(0, c.start));
    clean.set(png.subarray(c.end), c.start);
    return { ...meta, dataUrl: PREFIX + toBase64(clean) };
  }
  throw new Error('NO_METADATA');
}
