// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MockEngine } from '@lap/mock-engine';
import { App } from './App';
import { memoryHistory } from './history';
import { createEngine } from './engine';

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
    expect(screen.getByLabelText('模型')).toHaveValue('mock-sd15');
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
    const seed = screen.getByLabelText('種子');
    await user.clear(seed);
    await user.type(seed, '42');
    const batch = screen.getByLabelText('生成張數');
    await user.clear(batch);
    await user.type(batch, '2');
    await user.click(screen.getByRole('button', { name: '開始生成' }));

    expect(await screen.findByText('完成！')).toBeInTheDocument();
    // 兩張結果 + 兩張歷史紀錄
    expect(screen.getAllByRole('img', { name: '海邊小鎮' })).toHaveLength(4);
    expect(screen.getAllByText('種子 42')).toHaveLength(2);
    expect(screen.getAllByText('種子 43')).toHaveLength(2);
    expect(history.load().map((i) => i.seed)).toEqual([42, 43]);
  });

  it('switches size presets when choosing an SDXL model', async () => {
    const { user } = setup();
    await user.selectOptions(await screen.findByLabelText('模型'), 'mock-sdxl');
    expect(screen.getByLabelText('圖片尺寸')).toHaveValue('1024x1024');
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
    const seed = screen.getByLabelText('種子');
    await user.clear(seed);
    await user.type(seed, '7');
    await user.click(screen.getByRole('button', { name: '開始生成' }));
    await screen.findByText('完成！');
    const historyPanel = screen.getByRole('heading', { name: '歷史紀錄' }).closest('section')!;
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
