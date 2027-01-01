// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MockEngine } from '@lap/mock-engine';
import { Root } from '../Root';
import { desktopAccount, mockAccount, type AccountProvider } from './provider';

beforeEach(() => {
  localStorage.clear();
  globalThis.indexedDB = new IDBFactory();
});

const open = async (account?: AccountProvider) => {
  const user = userEvent.setup();
  const engine = new MockEngine({ stepDelayMs: 0 });
  const state = { kind: 'ready' as const, engine, account };
  const resolve = async () => state;
  const view = render(<Root search="" resolve={resolve} />);
  await screen.findByRole('button', { name: '歷史' });
  return { user, ...view };
};

const draw = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
  await user.click(screen.getByRole('button', { name: '繪圖' }));
  await user.type(await screen.findByLabelText('提示詞'), text);
  await user.click(screen.getByRole('button', { name: '開始生成' }));
  await screen.findByText('完成！');
};

describe('帳號頁', () => {
  it('沒有設定帳號功能時不顯示分頁', async () => {
    await open();
    expect(screen.queryByRole('button', { name: '帳號' })).not.toBeInTheDocument();
  });

  it('登入前畫的圖可以放進帳號，登出後看不到，再登入又回來', async () => {
    const { user } = await open(mockAccount());
    await draw(user, 'guest cat');
    await user.click(screen.getByRole('button', { name: '帳號' }));
    await user.click(screen.getByRole('button', { name: '用 Google 帳號登入' }));

    expect(await screen.findByText('已登入：preview@example.com')).toBeInTheDocument();
    expect(await screen.findByText(/^已同步/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '放進我的帳號' }));
    await user.click(screen.getByRole('button', { name: '歷史' }));
    expect(await screen.findByRole('img', { name: 'guest cat' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清除紀錄' }));
    expect(screen.getByText(/其他電腦上的這些圖也會一起刪除/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '保留' }));

    await user.click(screen.getByRole('button', { name: '帳號' }));
    await user.click(screen.getByRole('button', { name: '登出' }));
    await screen.findByRole('button', { name: '用 Google 帳號登入' });
    await user.click(screen.getByRole('button', { name: '歷史' }));
    expect(screen.getByText('還沒有畫過圖。')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '帳號' }));
    await user.click(screen.getByRole('button', { name: '用 Google 帳號登入' }));
    await screen.findByText('已登入：preview@example.com');
    await user.click(screen.getByRole('button', { name: '歷史' }));
    expect(await screen.findByRole('img', { name: 'guest cat' })).toBeInTheDocument();
  });

  it('等待登入時可以取消，並說明原因', async () => {
    const account = mockAccount();
    let reject = (_: unknown) => {};
    account.signIn = () => new Promise((_, r) => (reject = r));
    account.cancelSignIn = async () => reject('CANCELLED');
    const { user } = await open(account);
    await user.click(screen.getByRole('button', { name: '帳號' }));
    await user.click(screen.getByRole('button', { name: '用 Google 帳號登入' }));
    expect(screen.getByRole('dialog', { name: '請在瀏覽器完成登入' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('已取消登入');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('打開時已經登入，直接載入帳號；同步失敗會說明', async () => {
    const account = mockAccount(undefined, true);
    const cloud = account.cloud('preview');
    vi.spyOn(cloud, 'list').mockRejectedValue('NETWORK: offline');
    const { user } = await open(account);
    await user.click(screen.getByRole('button', { name: '帳號' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('連不上網路');
    vi.mocked(cloud.list).mockRestore();
    await user.click(screen.getByRole('button', { name: '立即同步' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});

describe('桌面版帳號', () => {
  it('雲端請求交給後端，並帶上帳號識別', async () => {
    const invoke = vi.fn().mockResolvedValue({ status: 200, body: btoa('{"files":[]}') });
    const account = desktopAccount({ invoke });
    expect(await account.cloud('u1').list()).toEqual([]);
    expect(invoke).toHaveBeenCalledWith(
      'drive_request',
      expect.objectContaining({ account: 'u1', method: 'GET', contentType: null, body: null }),
    );
  });
});
