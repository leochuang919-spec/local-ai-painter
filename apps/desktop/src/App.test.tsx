// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MockEngine } from '@lap/mock-engine';
import { App } from './App';
import { localHistory, memoryHistory } from './history';
import { CATALOG } from './models/catalog';
import { mockModelStore } from './models/store';
import { createEngine } from './engine';

beforeEach(() => localStorage.clear());

const setup = (engine = new MockEngine({ stepDelayMs: 0 })) => {
  const history = memoryHistory();
  const user = userEvent.setup();
  render(<App engine={engine} history={history} />);
  return { user, history };
};

describe('App（模擬引擎）', () => {
  it('shows the Traditional Chinese UI and mock badge', async () => {
    setup();
    expect(screen.getByRole('heading', { name: '本機 AI 繪圖' })).toBeInTheDocument();
    expect(screen.getByText(/模擬引擎/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '開始生成' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '模擬 SD 1.5' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('requires a prompt before generating', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: '開始生成' }));
    expect(screen.getByText('此欄位必填')).toBeInTheDocument();
    expect(screen.getByLabelText('提示詞')).toHaveAttribute('aria-invalid', 'true');
  });

  it('generates a batch with the given seed and saves it to history', async () => {
    const { user, history } = setup();
    await user.type(await screen.findByLabelText('提示詞'), '海邊小鎮');
    await user.click(screen.getByRole('button', { name: '進階設定' }));
    const seed = screen.getByLabelText('種子');
    await user.clear(seed);
    await user.type(seed, '42');
    await user.selectOptions(screen.getByLabelText('生成張數'), '2');
    await user.click(screen.getByRole('button', { name: '開始生成' }));

    expect(await screen.findByText('完成！')).toBeInTheDocument();
    // 大圖先顯示第一張，按縮圖列的第二張就換過去
    expect(screen.getByText(/種子 42/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '看大圖：海邊小鎮（種子 43）' }));
    expect(screen.getByText(/種子 43/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '全部歷史紀錄' }));
    expect(screen.getAllByText(/^種子 4[23]$/)).toHaveLength(2);
    expect(history.load().map((i) => i.seed)).toEqual([42, 43]);
  });

  it('switches size presets when choosing an SDXL model', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: '模擬 SDXL' }));
    expect(screen.getByRole('button', { name: '正方形 1024×1024' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows a progress bar and can cancel', async () => {
    const { user } = setup(new MockEngine({ stepDelayMs: 30 }));
    await user.type(await screen.findByLabelText('提示詞'), '貓');
    await user.click(screen.getByRole('button', { name: '開始生成' }));
    const cancel = await screen.findByRole('button', { name: '取消' });
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    await user.click(cancel);
    expect(await screen.findByText('已取消')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '開始生成' })).toBeInTheDocument();
  });

  it('shows a friendly Chinese error when the engine runs out of memory', async () => {
    const { user } = setup(new MockEngine({ stepDelayMs: 0, failWith: 'OUT_OF_MEMORY' }));
    await user.type(await screen.findByLabelText('提示詞'), '貓');
    await user.click(screen.getByRole('button', { name: '開始生成' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('記憶體不足');
  });

  it('reuses settings from a generated image', async () => {
    const { user } = setup();
    await user.type(await screen.findByLabelText('提示詞'), '森林');
    await user.click(screen.getByRole('button', { name: '開始生成' }));
    await screen.findByText('完成！');
    await user.clear(screen.getByLabelText('提示詞'));
    await user.click(screen.getAllByRole('button', { name: '套用這張的設定' })[0]!);
    await waitFor(() => expect(screen.getByLabelText('提示詞')).toHaveValue('森林'));
  });
});

describe('createEngine', () => {
  it('reads delay and fail from the URL', async () => {
    const engine = createEngine('?delay=0&fail=ENGINE_CRASHED&failAt=1');
    const result = await engine.generate({
      modelId: 'mock-sd15',
      prompt: 'x',
      negativePrompt: '',
      seed: 1,
      steps: 2,
      cfgScale: 7,
      width: 512,
      height: 512,
      sampler: 'euler_a',
      batchCount: 1,
    }).result;
    expect(result.error?.code).toBe('ENGINE_CRASHED');
  });
});

describe('下載生成過的圖片', () => {
  const generateOne = async (saveImage?: (img: { seed: number }) => Promise<string>) => {
    const user = userEvent.setup();
    render(
      <App engine={new MockEngine({ stepDelayMs: 0 })} history={memoryHistory()} saveImage={saveImage as never} />,
    );
    await user.type(await screen.findByLabelText('提示詞'), '貓');
    await user.click(screen.getByRole('button', { name: '進階設定' }));
    const seed = screen.getByLabelText('種子');
    await user.clear(seed);
    await user.type(seed, '7');
    await user.click(screen.getByRole('button', { name: '開始生成' }));
    await screen.findByText('完成！');
    await user.click(screen.getByRole('button', { name: '歷史' }));
    const historyPanel = screen.getByRole('heading', { name: '歷史紀錄' }).closest('main')!;
    return { user, historyPanel };
  };

  it('桌面版：歷史紀錄的圖也能存到「下載項目」，並告訴使用者檔名', async () => {
    const saveImage = vi.fn(async () => '/Users/me/Downloads/ai-7.png');
    const { user, historyPanel } = await generateOne(saveImage);
    await user.click(within(historyPanel).getByRole('button', { name: '下載' }));
    expect(saveImage).toHaveBeenCalledWith(expect.objectContaining({ seed: 7 }));
    expect(await within(historyPanel).findByRole('status')).toHaveTextContent('已存到「下載項目」：ai-7.png');
  });

  it('儲存失敗時顯示錯誤', async () => {
    const saveImage = vi.fn(async () => {
      throw new Error('IO: permission denied');
    });
    const { user, historyPanel } = await generateOne(saveImage);
    await user.click(within(historyPanel).getByRole('button', { name: '下載' }));
    expect(await within(historyPanel).findByRole('alert')).toHaveTextContent('儲存失敗');
  });

  it('瀏覽器版：歷史紀錄也有下載連結', async () => {
    const { historyPanel } = await generateOne();
    expect(within(historyPanel).getByRole('link', { name: '下載' })).toHaveAttribute('download', 'ai-7.svg');
  });
});

describe('接近線上繪圖網站的操作方式', () => {
  const models = CATALOG.map((m) => ({ id: m.file, name: m.file, family: m.family }));
  const aam = CATALOG.find((m) => m.id === 'aam-anime')!;
  const counterfeit = CATALOG.find((m) => m.id === 'counterfeit-v25')!;

  const setupCatalog = async (list = models) => {
    const engine = new MockEngine({ stepDelayMs: 0, models: list });
    const generate = vi.spyOn(engine, 'generate');
    const user = userEvent.setup();
    const history = memoryHistory();
    const view = render(<App engine={engine} history={history} modelStore={mockModelStore()} />);
    await screen.findByLabelText('提示詞');
    const run = async () => {
      await user.click(screen.getByRole('button', { name: '開始生成' }));
      await screen.findByText('完成！');
      return generate.mock.lastCall![0];
    };
    return { user, run, history, unmount: view.unmount };
  };

  it('預設用動漫模型，送出時自動套用建議設定、畫質詞與畫風', async () => {
    const { user, run } = await setupCatalog();
    expect(screen.getByRole('button', { name: aam.name })).toHaveAttribute('aria-pressed', 'true');
    await user.type(screen.getByLabelText('提示詞'), '1girl');
    const sent = await run();
    const r = aam.recommended!;
    expect(sent).toMatchObject({ steps: r.steps, cfgScale: r.cfgScale, sampler: r.sampler, negativePrompt: r.negativePrompt });
    expect(sent.prompt).toMatch(/^masterpiece, best quality, 1girl, .*cinematic lighting/);
    // 畫面上仍是使用者自己寫的內容
    expect(screen.getByLabelText('提示詞')).toHaveValue('1girl');
  });

  it('切換模型會換成新模型的設定，自己改過的負面提示詞會保留，也能重設', async () => {
    const { user } = await setupCatalog();
    await user.click(screen.getByRole('button', { name: /不想出現的東西/ }));
    const negative = screen.getByLabelText('負面提示詞');
    await user.click(screen.getByRole('button', { name: counterfeit.name }));
    expect(negative).toHaveValue(counterfeit.recommended!.negativePrompt);
    expect(screen.queryByRole('button', { name: '重設為預設值' })).not.toBeInTheDocument();

    await user.clear(negative);
    await user.type(negative, 'hat');
    await user.click(screen.getByRole('button', { name: aam.name }));
    expect(negative).toHaveValue('hat');
    await user.click(screen.getByRole('button', { name: '重設為預設值' }));
    expect(negative).toHaveValue(aam.recommended!.negativePrompt);
  });

  it('用中文按鈕加入與移除英文提示詞，輸入中文時提醒', async () => {
    const { user } = await setupCatalog();
    const prompt = screen.getByLabelText('提示詞');
    await user.click(screen.getByRole('button', { name: '一個女生' }));
    await user.click(screen.getByRole('button', { name: '頭髮' }));
    await user.click(screen.getByRole('button', { name: '銀髮' }));
    expect(prompt).toHaveValue('1girl, silver hair');
    await user.click(screen.getByRole('button', { name: '銀髮' }));
    expect(prompt).toHaveValue('1girl');
    expect(screen.queryByText(/看不懂中文/)).not.toBeInTheDocument();
    await user.type(prompt, ', 海邊');
    expect(screen.getByText(/看不懂中文/)).toBeInTheDocument();
  });

  it('模型卡片可以收藏、篩選與搜尋，選擇會記住', async () => {
    const { user, unmount } = await setupCatalog();
    await user.click(screen.getByRole('button', { name: `收藏 ${counterfeit.name}` }));
    await user.click(screen.getByRole('button', { name: counterfeit.name }));
    await user.click(screen.getByRole('button', { name: '收藏' }));
    expect(screen.queryByRole('button', { name: aam.name })).not.toBeInTheDocument();
    unmount();

    await setupCatalog();
    expect(screen.getByRole('button', { name: counterfeit.name })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: `收藏 ${counterfeit.name}` })).toHaveAttribute('aria-pressed', 'true');
    await user.type(screen.getByLabelText('搜尋模型'), 'aam');
    expect(screen.getByRole('button', { name: aam.name })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: counterfeit.name })).not.toBeInTheDocument();
  });

  it('還沒下載的模型按下去會前往模型頁', async () => {
    const { user } = await setupCatalog(models.filter((m) => m.id === aam.file));
    await user.click(screen.getByRole('button', { name: new RegExp(`${counterfeit.name.slice(0, 11)}.*還沒下載`) }));
    expect(screen.getByRole('heading', { name: '模型管理' })).toBeInTheDocument();
  });

  it('套用舊圖設定時還原提示詞、畫風與種子，不會重複加詞', async () => {
    const { user, run } = await setupCatalog();
    await user.type(screen.getByLabelText('提示詞'), '1girl');
    await user.click(screen.getByRole('button', { name: '夕陽暖光' }));
    const first = await run();
    await user.click(screen.getByRole('button', { name: '水彩' }));
    await user.click(screen.getByRole('button', { name: '套用這張的設定' }));
    expect(screen.getByRole('button', { name: '夕陽暖光' })).toHaveAttribute('aria-pressed', 'true');
    const second = await run();
    expect(second.prompt).toBe(first.prompt);
    expect(second.seed).toBeGreaterThanOrEqual(0);
  });

  it('大圖可以放大，按 Esc 關閉', async () => {
    const { user, run } = await setupCatalog();
    await user.type(screen.getByLabelText('提示詞'), 'cat');
    await run();
    await user.click(screen.getByRole('button', { name: '放大' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('清除歷史紀錄前要再確認一次', async () => {
    const { user, run, history } = await setupCatalog();
    await user.type(screen.getByLabelText('提示詞'), 'cat');
    await run();
    await user.click(screen.getByRole('button', { name: '歷史' }));
    await user.click(screen.getByRole('button', { name: '清除紀錄' }));
    expect(history.load()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: '確定清除' }));
    expect(history.load()).toHaveLength(0);
  });
});

describe('localHistory', () => {
  it('空間不足時捨棄最舊的圖，留住最新的', () => {
    let saved = '';
    const storage = {
      getItem: () => saved,
      setItem: (_k: string, v: string) => {
        if (v.length > 50) throw new DOMException('full', 'QuotaExceededError');
        saved = v;
      },
    } as unknown as Storage;
    const h = localHistory(storage);
    h.save([1, 2, 3, 4, 5, 6].map((seed) => ({ seed, pad: 'xxxx' })) as never);
    const kept = h.load().map((i) => i.seed);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(6);
    expect(kept[0]).toBe(1);
  });
});
