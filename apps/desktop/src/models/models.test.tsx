// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ModelsPage, errorText } from './ModelsPage';
import { Welcome } from './Welcome';
import { desktopModelStore, downloadErrorCode, mockModelStore, type ModelStore, type StoreBridge } from './store';
import { CATALOG } from './catalog';

const sd15 = CATALOG.find((m) => m.id === 'sd15')!;

describe('模型清單（catalog）', () => {
  it('每個模型都有來源、授權與 SHA-256', async () => {
    const raw = (await import('../../../../catalog/models.json')).default as {
      models: { id: string; url: string; sha256: string; license: string; licenseUrl: string }[];
    };
    expect(raw.models.length).toBeGreaterThan(0);
    for (const m of raw.models) {
      expect(m.url).toMatch(/^https:\/\/huggingface\.co\//);
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(m.license).not.toBe('');
      expect(m.licenseUrl).toMatch(/^https:\/\//);
    }
  });
});

describe('downloadErrorCode / errorText', () => {
  it('取出錯誤代碼並轉成中文說明', () => {
    expect(downloadErrorCode(new Error('CANCELLED'))).toBe('CANCELLED');
    expect(downloadErrorCode('HTTP_503: bad gateway')).toBe('HTTP_503');
    expect(errorText('HTTP_503')).toContain('下載來源');
    expect(errorText('NOT_ENOUGH_SPACE')).toContain('硬碟空間不足');
    expect(errorText('WHATEVER')).toBe('下載失敗，請稍後再試。');
  });
});

describe('desktopModelStore', () => {
  it('呼叫後端指令並只轉送同一個模型的進度', async () => {
    let handler: ((e: { payload: unknown }) => void) | undefined;
    const unlisten = vi.fn();
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'model_download') {
        handler?.({ payload: { id: 'other', downloaded: 1, total: 2 } });
        handler?.({ payload: { id: 'sd15', downloaded: 5, total: 10 } });
      }
      return undefined;
    });
    const bridge: StoreBridge = {
      invoke: invoke as StoreBridge['invoke'],
      listen: vi.fn(async (_e, h) => {
        handler = h as typeof handler;
        return unlisten;
      }) as StoreBridge['listen'],
    };
    const store = desktopModelStore(bridge);
    const onProgress = vi.fn();
    await store.download('sd15', onProgress);
    expect(invoke).toHaveBeenCalledWith('model_download', { id: 'sd15' });
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenCalledWith({ id: 'sd15', downloaded: 5, total: 10 });
    expect(unlisten).toHaveBeenCalled();

    invoke.mockRejectedValueOnce('HASH_MISMATCH');
    await expect(store.download('sd15', onProgress)).rejects.toThrow('HASH_MISMATCH');
    expect(unlisten).toHaveBeenCalledTimes(2);

    await store.cancel('sd15');
    expect(invoke).toHaveBeenCalledWith('model_cancel', { id: 'sd15' });
    await store.remove('sd15');
    expect(invoke).toHaveBeenCalledWith('model_delete', { id: 'sd15' });
  });
});

const card = (name: string) => screen.getByRole('listitem', { name });

describe('ModelsPage', () => {
  it('要先同意授權才能下載，下載完成後顯示已安裝', async () => {
    const user = userEvent.setup();
    const store = mockModelStore({ installed: [], durationMs: 40 });
    const onChanged = vi.fn();
    render(<ModelsPage store={store} onChanged={onChanged} />);

    const c = card(sd15.name);
    await user.click(within(c).getByRole('button', { name: '下載' }));
    const start = within(c).getByRole('button', { name: '開始下載' });
    expect(start).toBeDisabled();
    expect(within(c).getByText(sd15.usageNotice)).toBeInTheDocument();

    await user.click(within(c).getByRole('checkbox', { name: `我已閱讀並同意 ${sd15.license} 授權條款` }));
    expect(start).toBeEnabled();
    await user.click(start);

    expect(await within(c).findByText('✓ 已安裝')).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('暫停後顯示說明，並可從中斷處繼續下載', async () => {
    const user = userEvent.setup();
    const store = mockModelStore({ installed: [], durationMs: 2000 });
    render(<ModelsPage store={store} />);

    const c = card(sd15.name);
    await user.click(within(c).getByRole('button', { name: '下載' }));
    await user.click(within(c).getByRole('checkbox'));
    await user.click(within(c).getByRole('button', { name: '開始下載' }));

    const bar = within(c).getByRole('progressbar', { name: `${sd15.name} 下載進度` });
    await waitFor(() => expect(Number(bar.getAttribute('aria-valuenow'))).toBeGreaterThan(0));
    await user.click(within(c).getByRole('button', { name: '暫停' }));

    expect(await within(c).findByRole('alert')).toHaveTextContent('已暫停');
    expect(within(c).getByRole('button', { name: '繼續下載' })).toBeInTheDocument();
    expect(within(c).getByRole('progressbar')).toBeInTheDocument();
  });

  it('顯示下載錯誤（例如硬碟空間不足）', async () => {
    const user = userEvent.setup();
    const store: ModelStore = {
      status: async () => CATALOG.map((m) => ({ id: m.id, installed: false, partialBytes: 0, downloading: false })),
      download: async () => {
        throw new Error('NOT_ENOUGH_SPACE: need 5 GB');
      },
      cancel: async () => {},
      remove: async () => {},
    };
    render(<ModelsPage store={store} />);
    const c = card(sd15.name);
    await user.click(within(c).getByRole('button', { name: '下載' }));
    await user.click(within(c).getByRole('checkbox'));
    await user.click(within(c).getByRole('button', { name: '開始下載' }));
    expect(await within(c).findByRole('alert')).toHaveTextContent('硬碟空間不足');
  });

  it('刪除前要再確認一次', async () => {
    const user = userEvent.setup();
    const store = mockModelStore({ installed: ['sd15'] });
    const remove = vi.spyOn(store, 'remove');
    render(<ModelsPage store={store} />);
    const c = card(sd15.name);

    await user.click(await within(c).findByRole('button', { name: '刪除' }));
    await user.click(within(c).getByRole('button', { name: '保留' }));
    expect(remove).not.toHaveBeenCalled();

    await user.click(within(c).getByRole('button', { name: '刪除' }));
    await user.click(within(c).getByRole('button', { name: '確定刪除' }));
    expect(remove).toHaveBeenCalledWith('sd15');
    expect(await within(c).findByRole('button', { name: '下載' })).toBeInTheDocument();
  });
});

describe('Welcome（首次啟動引導）', () => {
  it('下載好模型之前不能按「開始畫圖」，但可以先略過', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    render(<Welcome store={mockModelStore({ installed: [], durationMs: 40 })} onDone={onDone} />);

    expect(screen.getByRole('heading', { name: '歡迎使用本機 AI 繪圖' })).toBeInTheDocument();
    const startDrawing = screen.getByRole('button', { name: '開始畫圖' });
    expect(startDrawing).toBeDisabled();

    const c = card(sd15.name);
    await user.click(within(c).getByRole('button', { name: '下載' }));
    await user.click(within(c).getByRole('checkbox'));
    await user.click(within(c).getByRole('button', { name: '開始下載' }));
    await waitFor(() => expect(startDrawing).toBeEnabled());
    await user.click(startDrawing);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('「先略過」直接進入主畫面', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    render(<Welcome store={mockModelStore({ installed: [] })} onDone={onDone} />);
    await user.click(screen.getByRole('button', { name: '先略過' }));
    expect(onDone).toHaveBeenCalled();
  });
});
