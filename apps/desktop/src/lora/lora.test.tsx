// @vitest-environment jsdom
import { existsSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MockEngine } from '@lap/mock-engine';
import { App } from '../App';
import { memoryHistory } from '../history';
import { zhTW } from '../i18n/zh-TW';
import { TRAINING_URL } from './LoraPage';
import { addTrigger, desktopLoraStore, MAX_LORA_BYTES, mockLoraStore } from './store';

const setup = (store = mockLoraStore()) => {
  const engine = new MockEngine({ stepDelayMs: 0 });
  const generate = vi.spyOn(engine, 'generate');
  const user = userEvent.setup();
  render(<App engine={engine} history={memoryHistory()} loraStore={store} />);
  return { user, generate };
};

// 上次開啟的分頁存在 localStorage，不清掉會影響下一個測試
beforeEach(() => localStorage.clear());

describe('套用 LoRA', () => {
  it('勾選、加觸發詞後，生成時把 LoRA 與強度交給引擎', async () => {
    const { user, generate } = setup();
    await user.type(await screen.findByLabelText('提示詞'), '1girl');
    await user.click(await screen.findByLabelText('模擬角色'));
    expect(screen.getByLabelText('模擬角色 的強度')).toHaveValue('0.8');
    await user.click(screen.getByRole('button', { name: /觸發詞「mychar」/ }));
    await user.click(screen.getByRole('button', { name: '開始生成' }));
    await screen.findByText('完成！');
    expect(generate.mock.calls[0]![0]).toMatchObject({
      prompt: expect.stringContaining('mychar, 1girl'),
      loras: [{ id: 'mock-character.safetensors', strength: 0.8 }],
    });
  });

  it('對話頁也會套用勾選的 LoRA，並自動加上觸發詞', async () => {
    const { user, generate } = setup();
    await user.click(await screen.findByLabelText('模擬角色'));
    await user.click(screen.getByRole('button', { name: '對話' }));
    await user.type(screen.getByRole('textbox'), '銀髮女孩');
    await user.click(screen.getByRole('button', { name: zhTW.chat.send }));
    await waitFor(() => expect(generate).toHaveBeenCalled());
    const sent = generate.mock.calls[0]![0];
    expect(sent.loras).toEqual([{ id: 'mock-character.safetensors', strength: 0.8 }]);
    expect(sent.prompt).toMatch(/mychar, .*1girl/);
  });

  it('換成不相容的模型時提醒，並且不送出那個 LoRA', async () => {
    const { user, generate } = setup();
    await user.type(await screen.findByLabelText('提示詞'), 'x');
    expect(await screen.findByLabelText('模擬 SDXL 畫風')).toBeDisabled();
    await user.click(screen.getByLabelText('模擬角色'));
    await user.click(screen.getByRole('button', { name: '模擬 SDXL' }));
    expect(screen.getByText(/生成時會略過/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '開始生成' }));
    await screen.findByText('完成！');
    expect(generate.mock.calls[0]![0].loras).toEqual([]);
  });

  it('匯入後出現在繪圖頁，刪除後消失', async () => {
    const { user } = setup(mockLoraStore([]));
    await user.click(await screen.findByRole('button', { name: '匯入或管理 LoRA' }));
    await user.upload(screen.getByLabelText(/匯入 LoRA 檔案/), new File(['x'], '小花.safetensors'));
    expect(await screen.findByRole('status')).toHaveTextContent('已匯入「小花」');
    expect(screen.getByLabelText('小花', { selector: 'input' })).toBeInTheDocument();

    const card = screen.getByRole('listitem', { name: '小花' });
    await user.click(within(card).getByRole('button', { name: '刪除' }));
    await user.click(within(card).getByRole('button', { name: '確定刪除' }));
    expect(await screen.findByText('還沒有匯入任何 LoRA。')).toBeInTheDocument();
    expect(screen.queryByLabelText('小花', { selector: 'input' })).not.toBeInTheDocument();
  });

  it('匯入失敗時用中文說明原因', async () => {
    const store = { ...mockLoraStore([]), import: () => Promise.reject('NOT_LORA') };
    const { user } = setup(store);
    await user.click(await screen.findByRole('button', { name: 'LoRA' }));
    await user.upload(screen.getByLabelText(/匯入 LoRA 檔案/), new File(['x'], 'a.safetensors'));
    expect(await screen.findByRole('alert')).toHaveTextContent('這個檔案不是 LoRA');
  });
});

describe('用自己的圖片訓練', () => {
  it('說明圖片會上傳，並提供存在的訓練筆記本網址', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'LoRA' }));
    await user.click(screen.getByText('用自己的圖片訓練'));
    expect(screen.getByText(/會上傳到 Google/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: '複製網址' }));
    expect(await navigator.clipboard.readText()).toBe(TRAINING_URL);
    expect(existsSync(TRAINING_URL.split('/blob/main/')[1]!)).toBe(true);
  });
});

describe('LoRA store', () => {
  it('桌面版把檔案內容與編碼後的檔名交給後端', async () => {
    const invoke = vi.fn().mockResolvedValue({});
    const file = new File(['abc'], '我 a.safetensors');
    file.arrayBuffer = async () => new Uint8Array([97, 98, 99]).buffer;
    await desktopLoraStore({ invoke }).import(file);
    const [cmd, bytes, options] = invoke.mock.calls[0]!;
    expect(cmd).toBe('lora_import');
    expect([...bytes]).toEqual([97, 98, 99]);
    expect(options).toEqual({ headers: { 'x-file-name': '%E6%88%91%20a.safetensors' } });
  });

  it('拒絕過大的檔案', async () => {
    const file = new File([''], 'a.safetensors');
    Object.defineProperty(file, 'size', { value: MAX_LORA_BYTES + 1 });
    await expect(desktopLoraStore({ invoke: vi.fn() }).import(file)).rejects.toThrow('TOO_LARGE');
  });

  it('觸發詞不重複加入', () => {
    expect(addTrigger('mychar, smile', 'mychar')).toBe('mychar, smile');
    expect(addTrigger('', 'mychar')).toBe('mychar');
  });
});
