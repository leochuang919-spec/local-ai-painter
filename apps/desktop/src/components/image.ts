import type { DrawnImage } from '../draw/prompt';

/** 同一批圖片的時間可能相同，但種子一定不同 */
export const imageKey = (img: DrawnImage) => `${img.createdAt}-${img.seed}`;

/** 圖片的替代文字：使用者自己寫的描述（不含自動補上的畫質詞） */
export const imageTitle = (img: DrawnImage) => img.input?.prompt ?? img.params.prompt;
