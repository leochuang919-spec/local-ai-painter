/** 中文按鈕對應的英文提示詞（中文名稱放在 i18n 的 tags） */
export const TAG_GROUPS = [
  { id: 'who', tags: ['1girl', '1boy', '2girls', 'solo', 'cat', 'dragon', 'knight', 'no humans'] },
  { id: 'hair', tags: ['long hair', 'short hair', 'ponytail', 'twintails', 'silver hair', 'blonde hair', 'black hair', 'brown hair', 'pink hair', 'blue hair'] },
  { id: 'eyes', tags: ['blue eyes', 'green eyes', 'red eyes', 'golden eyes', 'purple eyes'] },
  { id: 'look', tags: ['smile', 'serious', 'closed eyes', 'looking at viewer', 'upper body', 'full body', 'sitting', 'standing'] },
  { id: 'wear', tags: ['white dress', 'hoodie', 'kimono', 'armor', 'suit', 'coat', 'glasses', 'hat'] },
  { id: 'place', tags: ['flower field', 'forest', 'beach', 'city street', 'castle', 'bedroom', 'cherry blossoms', 'blue sky', 'starry sky', 'rain', 'snow'] },
] as const;

export type TagGroupId = (typeof TAG_GROUPS)[number]['id'];
export type TagName = (typeof TAG_GROUPS)[number]['tags'][number];
