import { describe, expect, it } from 'vitest';
import { composePrompt, DEFAULT_STYLE, hasChinese, STYLE_PRESETS, toggleTag } from './prompt';
import { CATALOG } from '../models/catalog';

const aam = CATALOG.find((m) => m.id === 'aam-anime')!.recommended!;

describe('composePrompt', () => {
  it('不重複使用者已經寫過的詞', () => {
    const p = composePrompt({ prompt: 'Best Quality, 1girl, ', styleId: 'glow', autoQuality: true }, aam);
    expect(p.toLowerCase().split('best quality')).toHaveLength(2);
    expect(p).not.toMatch(/, ,|,$/);
  });

  it('選了其他畫風時拿掉「動畫截圖」，選電視動畫時保留且只出現一次', () => {
    const p = (styleId: 'glow' | 'tv' | 'none') => composePrompt({ prompt: 'cat', styleId, autoQuality: true }, aam);
    expect(p('glow')).not.toContain('anime screencap');
    expect(p('tv').split('anime screencap')).toHaveLength(2);
    expect(p('none')).toContain('anime screencap');
  });

  it('關掉自動加詞又不加畫風時，完全照使用者寫的', () => {
    expect(composePrompt({ prompt: 'a cat', styleId: 'none', autoQuality: false }, aam)).toBe('a cat');
  });

  it('預設畫風存在', () => {
    expect(STYLE_PRESETS.some((s) => s.id === DEFAULT_STYLE)).toBe(true);
  });
});

describe('提示詞小工具', () => {
  it('分辨中文', () => {
    expect(hasChinese('1girl, 海邊')).toBe(true);
    expect(hasChinese('1girl, beach')).toBe(false);
  });
  it('加入與移除時整理逗號', () => {
    expect(toggleTag('1girl, ', 'smile')).toBe('1girl, smile');
    expect(toggleTag('Smile, 1girl', 'smile')).toBe('1girl');
  });
});
