import { describe, expect, it } from 'vitest';
import { emptyScene, sceneText, understand, type Scene } from './understand';

const start = emptyScene('glow');
/** 依序說幾句話，回傳最後一句的理解結果 */
const talk = (...lines: string[]) => {
  let scene: Scene = start;
  let has = false;
  let u = understand(lines[0]!, scene, has);
  for (const l of lines) {
    u = understand(l, scene, has);
    scene = u.scene;
    has = has || u.kind !== 'none';
  }
  return { ...u, en: sceneText(u.scene.items), avoidEn: sceneText(u.scene.avoid) };
};

describe('聽懂第一句描述', () => {
  it.each([
    ['畫一個銀色長髮的女孩坐在花田裡', ['silver hair', 'long hair', '1girl', 'sitting', 'flower field']],
    ['幫我畫一隻黑貓在屋頂上看星空', ['black cat', 'rooftop', 'starry sky']],
    ['穿紅色洋裝、綠色眼睛的女生', ['red dress', 'green eyes', '1girl']],
    ['金髮藍眼的騎士，拿著劍', ['blonde hair', 'blue eyes', 'knight', 'sword']],
    ['兩個女孩在海邊奔跑', ['2girls', 'beach, ocean', 'running']],
    ['只有風景，下雪的山', ['no humans, scenery', 'snow', 'mountain']],
    ['1girl, silver hair', ['1girl', 'silver hair']],
  ])('%s', (text, expected) => {
    const u = talk(text);
    expect(u.kind).toBe('new');
    for (const e of expected) expect(u.en.split(', ')).toEqual(expect.arrayContaining(e.split(', ')));
    expect(u.unknown).toEqual([]);
  });

  it('顏色配對到對的東西', () => {
    expect(talk('一個女孩，金色短髮，紅色的外套和黑色的帽子').en).toBe('1girl, blonde hair, short hair, red coat, black hat');
  });
  it('不把多餘的東西畫進去', () => {
    expect(talk('幫我畫一隻黑貓在屋頂上看星空').en).toBe('black cat, rooftop, starry sky');
  });

  it('聽得懂畫風、尺寸和張數', () => {
    const u = talk('畫一個女生，水彩風格，直式，三張');
    expect(u).toMatchObject({ style: 'watercolor', shape: 'portrait', count: 3, en: '1girl' });
  });
});

describe('接著修改', () => {
  const first = '畫一個銀髮女孩，穿白色洋裝，在花田';
  it('換頭髮顏色，兩種說法都可以', () => {
    for (const s of ['頭髮換成粉紅色', '改成粉色頭髮']) {
      const u = talk(first, s);
      expect(u.kind).toBe('edit');
      expect(u.fresh).toBe(false);
      expect(u.en).toContain('pink hair');
      expect(u.en).not.toContain('silver hair');
      expect(u.en).toContain('white dress');
    }
  });
  it('換衣服顏色不會變成兩件', () => {
    const u = talk(first, '洋裝改成藍色');
    expect(u.en).toContain('blue dress');
    expect(u.en).not.toContain('white dress');
  });
  it('說「改成」會換場景，說「加上」則保留', () => {
    expect(talk(first, '背景改成森林').en).not.toContain('flower field');
    expect(talk(first, '背景改成森林').fresh).toBe(true);
    expect(talk(first, '加上蝴蝶').en).toMatch(/flower field.*butterfly/);
  });
  it('「A 換成 B」拿掉 A、加上 B，不影響其他東西', () => {
    expect(talk('畫一個女孩戴帽子', '帽子換成皇冠').en).toBe('1girl, crown');
    expect(talk('畫一個女孩在公園', '把女孩改成貓').en).toBe('park, cat');
    expect(talk('畫一個女孩穿洋裝', '女孩的衣服改成和服').en).toBe('1girl, kimono');
    expect(talk('畫一個女孩在公園', '背景改成森林').en).toBe('1girl, forest');
  });
  it('拿掉東西，兩種語序都可以，並記到不要出現', () => {
    for (const s of ['不要帽子', '把帽子拿掉']) {
      const u = talk(`${first}，戴帽子`, s);
      expect(u.en).not.toContain('hat');
      expect(u.avoidEn).toContain('hat');
      expect(u.kind).toBe('edit');
    }
    expect(talk(first, '不要帽子', '戴上帽子').avoidEn).toBe('');
  });
  it('改成夕陽、晚上只換畫風', () => {
    expect(talk(first, '改成夕陽')).toMatchObject({ kind: 'edit', style: 'sunset', fresh: false });
    expect(talk(first, '改成晚上').scene.styleId).toBe('night');
  });
  it('其他不變的說明不影響結果', () => {
    const u = talk(first, '頭髮改成黑色，其他不變');
    expect(u.en).toContain('black hair');
    expect(u.unknown).toEqual([]);
  });
});

describe('再來一張、重新開始、聽不懂', () => {
  it('再來一張沿用描述，也聽得懂張數', () => {
    expect(talk('畫一隻貓', '再來一張')).toMatchObject({ kind: 'again', count: 1, en: 'cat' });
    expect(talk('畫一隻貓', '再畫兩張')).toMatchObject({ kind: 'again', count: 2 });
  });
  it('「再來一張，但是改成狗」是修改', () => {
    expect(talk('畫一隻貓', '再來一張，但是改成狗')).toMatchObject({ kind: 'edit', en: 'dog' });
  });
  it('重新說「畫一隻…」或「重新開始」就丟掉舊的描述', () => {
    expect(talk('畫一個女孩在海邊', '畫一隻狗在公園')).toMatchObject({ kind: 'new', en: 'dog, park' });
    expect(talk('畫一個女孩在海邊', '重新開始，貓')).toMatchObject({ kind: 'new', en: 'cat' });
    expect(talk('畫一個女孩在海邊', '重新開始').scene.items).toEqual([]);
  });
  it('聽不懂時不動目前的描述，並列出聽不懂的字', () => {
    const u = talk('畫一隻貓', '量子糾纏');
    expect(u.kind).toBe('none');
    expect(u.en).toBe('cat');
    expect(u.unknown.join('')).toContain('量子糾纏');
  });
  it('部分聽懂時，聽懂的照做，聽不懂的列出來', () => {
    const u = talk('畫一個女孩騎著獨角獸');
    expect(u.en).toContain('1girl');
    expect(u.unknown.length).toBeGreaterThan(0);
  });
  it('還沒有圖時說「再來一張」，不會亂畫', () => {
    expect(talk('再來一張').kind).toBe('none');
  });
});
