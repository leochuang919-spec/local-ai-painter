/**
 * 對話用的中文詞庫：左邊是使用者可能的說法（用 | 分隔），右邊是模型看得懂的英文。
 * 同一組（group）的詞互相取代，例如把頭髮從銀色改成粉色。
 */

export type Group =
  | 'subject' | 'animal' | 'hairColor' | 'hairLength' | 'hairStyle' | 'eyeColor' | 'eyes' | 'face' | 'pose' | 'framing'
  | 'top' | 'accessory' | 'hat' | 'object' | 'place' | 'sky' | 'background' | 'season';

const G: Record<Group, Record<string, string>> = {
  subject: {
    '兩個女生|兩個女孩|兩個女孩子|兩位女生|兩位女孩|二個女生|2個女生|2個女孩': '2girls',
    '兩個男生|兩個男孩|兩位男生|2個男生|2個男孩': '2boys',
    '女孩子|女孩|女生|少女|美少女|女性|女主角|公主|美女': '1girl',
    '女人|成年女性|大姐姐|姐姐': '1girl, mature female',
    '男孩子|男孩|男生|少年|男性|男主角|王子|帥哥': '1boy',
    '男人|成年男性|大叔': '1boy, mature male',
    '老人|老爺爺|爺爺': 'old man',
    '老奶奶|奶奶': 'old woman',
    '沒有人物|沒有人|不要有人|不要人物|只有風景|風景畫|風景圖|風景': 'no humans, scenery',
    '騎士': 'knight',
    '魔法師|巫師|女巫': 'witch',
    '精靈': 'elf',
    '天使': 'angel, angel wings',
    '惡魔': 'demon horns',
    '忍者': 'ninja',
    '武士': 'samurai',
    '機器人': 'robot',
  },
  animal: {
    '貓咪|小貓|貓': 'cat',
    '狗狗|小狗|狗': 'dog',
    '兔子': 'rabbit',
    '狐狸': 'fox',
    '恐龍': 'dinosaur',
    '龍': 'dragon',
    '小鳥|鳥': 'bird',
    '蝴蝶': 'butterfly',
    '馬兒|駿馬': 'horse',
    '狼': 'wolf',
    '金魚': 'goldfish',
    '魚': 'fish',
    '熊貓': 'panda',
    '熊': 'bear',
  },
  hairColor: {},
  hairLength: {
    '長頭髮|長髮|頭髮長一點|頭髮變長|頭髮長': 'long hair',
    '短頭髮|短髮|頭髮短一點|頭髮變短|頭髮短': 'short hair',
    '中長髮': 'medium hair',
  },
  hairStyle: {
    '雙馬尾': 'twintails',
    '馬尾': 'ponytail',
    '辮子|麻花辮': 'braid',
    '丸子頭|包頭': 'hair bun',
    '捲髮|卷髮': 'curly hair',
    '直髮': 'straight hair',
  },
  eyeColor: {},
  eyes: { '閉眼|閉著眼睛|閉上眼睛|眼睛閉上': 'closed eyes', '眨眼': 'one eye closed' },
  face: {
    '微笑|笑容|笑著|笑咪咪|笑': 'smile',
    '大笑|開心|高興': 'happy, open mouth, smile',
    '哭泣|流淚|哭': 'crying, tears',
    '難過|傷心|悲傷': 'sad',
    '生氣|憤怒': 'angry',
    '害羞|臉紅': 'blush, shy',
    '嚴肅|冷酷|面無表情': 'serious, expressionless',
    '驚訝|吃驚': 'surprised',
  },
  pose: {
    '坐著|坐在|坐下|坐': 'sitting',
    '站著|站在|站': 'standing',
    '跑步|奔跑|跑': 'running',
    '走路|散步|走在': 'walking',
    '躺著|躺在|躺': 'lying down',
    '跳舞': 'dancing',
    '跳起來|跳躍|跳': 'jumping',
    '飛翔|飛行|飛': 'flying',
    '睡覺|睡著': 'sleeping',
    '看書|讀書': 'reading a book',
    '揮手': 'waving',
    '戰鬥|打鬥': 'fighting stance',
    '唱歌': 'singing',
  },
  framing: {
    '上半身|半身': 'upper body',
    '全身': 'full body',
    '大頭照|特寫|臉部特寫': 'close-up, portrait',
    '背影|背面|從背後': 'from behind',
    '側面|側臉': 'from side',
    '看著鏡頭|看鏡頭|看我|看著我': 'looking at viewer',
    '遠景': 'wide shot',
  },
  top: {
    '洋裝|連身裙|裙子|長裙': 'dress',
    '連帽衣|帽T|帽t': 'hoodie',
    'T恤|t恤|上衣': 't-shirt',
    '襯衫': 'shirt',
    '毛衣': 'sweater',
    '和服|浴衣': 'kimono',
    '旗袍': 'china dress',
    '西裝': 'suit',
    '大衣|外套': 'coat',
    '夾克': 'jacket',
    '盔甲|鎧甲': 'armor',
    '制服': 'uniform',
    '禮服|婚紗': 'formal dress',
    '衣服': 'clothes',
  },
  accessory: {
    '眼鏡': 'glasses',
    '墨鏡|太陽眼鏡': 'sunglasses',
    '圍巾': 'scarf',
    '披風|斗篷': 'cape',
    '耳機': 'headphones',
    '項鍊': 'necklace',
    '耳環': 'earrings',
    '手套': 'gloves',
    '蝴蝶結': 'bow',
    '翅膀': 'wings',
    '貓耳朵|貓耳': 'cat ears',
    '面具': 'mask',
    '口罩': 'face mask',
  },
  hat: { '帽子': 'hat', '草帽': 'straw hat', '皇冠|王冠': 'crown', '頭飾|髮飾': 'hair ornament' },
  object: {
    '玫瑰': 'rose',
    '向日葵': 'sunflower',
    '花朵|花束|鮮花|花': 'flowers',
    '劍|刀': 'sword',
    '雨傘|傘': 'umbrella',
    '書本|書': 'book',
    '吉他': 'guitar',
    '氣球': 'balloon',
    '蠟燭': 'candle',
    '燈籠': 'lantern',
    '腳踏車|單車': 'bicycle',
    '摩托車|機車': 'motorcycle',
    '汽車|車子|跑車': 'car',
    '蛋糕': 'cake',
    '咖啡': 'coffee cup',
  },
  place: {
    '花田|花海|花叢': 'flower field',
    '森林|樹林': 'forest',
    '海邊|沙灘|海灘': 'beach, ocean',
    '大海|海洋|海': 'ocean',
    '海底|水底': 'underwater',
    '城市|街道|街上|街頭|馬路': 'city street',
    '城堡': 'castle',
    '房間|臥室|室內': 'bedroom, indoors',
    '教室': 'classroom',
    '學校': 'school',
    '咖啡廳|咖啡店': 'cafe',
    '圖書館': 'library',
    '神社': 'shrine',
    '寺廟|廟': 'temple',
    '小鎮|村莊|村子': 'village',
    '山上|高山|山': 'mountain',
    '湖邊|湖': 'lake',
    '河邊|河': 'river',
    '瀑布': 'waterfall',
    '草原|草地': 'grassland',
    '沙漠': 'desert',
    '公園': 'park',
    '花園': 'garden',
    '太空|宇宙': 'space',
    '車站|月台': 'train station',
    '屋頂': 'rooftop',
    '廚房': 'kitchen',
    '戶外|外面': 'outdoors',
  },
  sky: {
    '藍天|晴天|好天氣': 'blue sky',
    '星空|星星': 'starry sky',
    '月亮|滿月': 'full moon',
    '下雨|雨天|雨': 'rain',
    '下雪|雪景|雪': 'snow',
    '彩虹': 'rainbow',
    '雲朵|白雲|雲': 'clouds',
    '煙火': 'fireworks',
    '霧氣|起霧|霧': 'fog',
    '白天|早上|中午': 'day',
  },
  background: { '背景': 'background' },
  season: { '春天': 'spring', '夏天': 'summer', '秋天|楓葉': 'autumn, autumn leaves', '冬天': 'winter', '櫻花': 'cherry blossoms' },
};

export interface Term {
  zh: string;
  en: string;
  group: Group;
}

/** 長的詞優先比對，「長頭髮」才不會被拆成「長」和「頭髮」 */
export const byLength = <T extends { zh: string }>(list: T[]): T[] => list.sort((a, b) => b.zh.length - a.zh.length);

export const TERMS: Term[] = byLength(
  Object.entries(G).flatMap(([group, words]) =>
    Object.entries(words).flatMap(([names, en]) => names.split('|').map((zh) => ({ zh, en, group: group as Group }))),
  ),
);

/** 前面加顏色時，指的是頭髮的顏色，例如「銀色長髮」 */
export const HAIR_TERMS = new Set<Group>(['hairLength', 'hairStyle']);

/** 可以加顏色的東西，例如「紅色的洋裝」 */
export const COLORABLE = new Set<Group>(['animal', 'top', 'accessory', 'hat', 'object', 'background']);

/** 顏色；單一個字的說法只在緊接名詞時才算（銀髮、黑貓） */
export const COLORS: { zh: string; name: string; en: string; hair?: string }[] = byLength(
  Object.entries({
    '黑色|黑': 'black',
    '白色|純白|白': 'white',
    '銀色|銀白色|銀': 'silver',
    '灰色|灰': 'grey',
    '金色|金黃色|金': 'golden|blonde',
    '黃色|黃': 'yellow|blonde',
    '棕色|咖啡色|褐色|棕': 'brown',
    '紅色|鮮紅色|紅': 'red',
    '粉紅色|粉色|粉紅|粉': 'pink',
    '橘色|橙色|橘': 'orange',
    '綠色|綠': 'green',
    '藍色|天藍色|藍': 'blue',
    '水藍色|淺藍色': 'light blue',
    '紫色|紫': 'purple',
  }).flatMap(([names, v]) => {
    const [en, hair] = v.split('|') as [string, string?];
    const all = names.split('|');
    return all.map((zh) => ({ zh, name: all[0]!, en, hair }));
  }),
);

export const HAIR = byLength(['頭髮', '髮色', '髮'].map((zh) => ({ zh })));
export const EYES = byLength(['眼睛', '眼珠', '瞳孔', '眼', '瞳'].map((zh) => ({ zh })));

/** 出現在句子裡但不影響畫面的字，不用回報「看不懂」 */
export const FILLERS = byLength(
  (
    '請問|請你|請|麻煩|幫我|幫忙|給我|我想要|我想|我要|想要|可以|能不能|能|希望|然後|而且|並且|還有|以及|另外|接著|再來|再|也|都|就|' +
    '畫面|畫|生成|產生|圖片|圖案|照片|作品|圖|一個|一位|一隻|一張|一件|一頂|一把|一朵|一座|一點|一些|一下|兩隻|三隻|' +
    '個|位|隻|件|頂|把|朵|座|張|的|了|著|在|有|是|和|跟|與|及|穿|戴|拿|帶|手上|手裡|手|身上|頭上|旁邊|前面|後面|裡面|上面|下面|中間|遠方|' +
    '她|他|它|人物|主角|這|那|裡|上|下|中|吧|嗎|呢|啊|喔|唷|哦|謝謝|感覺|風格|色調|更|多|少|很|非常|比較|點|看起來|變得|用|成|為|加|要|' +
    '看|望著|改成|換成|變成|改為|換為|改|換|變|加上|加入|增加|添加|'
  )
    .split('|')
    .filter(Boolean)
    .map((zh) => ({ zh })),
);
