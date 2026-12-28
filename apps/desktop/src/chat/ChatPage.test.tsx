// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MockEngine } from '@lap/mock-engine';
import { App } from '../App';
import { memoryHistory } from '../history';

beforeEach(() => localStorage.clear());

const setup = async (engine = new MockEngine({ stepDelayMs: 0 }), history = memoryHistory()) => {
  const generate = vi.spyOn(engine, 'generate');
  const user = userEvent.setup();
  const view = render(<App engine={engine} history={history} />);
  await user.click(await screen.findByRole('button', { name: '對話' }));
  const say = async (text: string) => {
    await user.type(await screen.findByLabelText('輸入想畫的內容'), `${text}{Enter}`);
  };
  const log = () => screen.getByRole('log');
  const images = () => within(log()).queryAllByRole('img');
  return { user, generate, say, log, images, history, unmount: view.unmount };
};

describe('對話式畫圖', () => {
  it('說一句話就畫，圖出現在對話裡；再說一句就拿上一張接著改', async () => {
    const { generate, say, images, log } = await setup();
    await say('畫一個銀髮女孩在花田');
    await waitFor(() => expect(images()).toHaveLength(1));
    expect(generate.mock.lastCall![0]).toMatchObject({ prompt: expect.stringContaining('silver hair, 1girl, flower field') });
    expect(generate.mock.lastCall![0].initImage).toBeUndefined();
    expect(log()).toHaveTextContent('好，我來畫：銀色頭髮、女孩、花田');
    const first = images()[0]!.getAttribute('src');

    await say('頭髮換成粉紅色');
    await waitFor(() => expect(images()).toHaveLength(2));
    const p = generate.mock.lastCall![0];
    expect(p.prompt).toContain('pink hair');
    expect(p.prompt).not.toContain('silver hair');
    expect(p.initImage).toBe(first);
  });

  it('換場景時不拿上一張改，而是重畫', async () => {
    const { generate, say, images } = await setup();
    await say('畫一隻貓在公園');
    await waitFor(() => expect(images()).toHaveLength(1));
    await say('背景改成森林，直式');
    await waitFor(() => expect(images()).toHaveLength(2));
    expect(generate.mock.lastCall![0]).toMatchObject({ width: 512, height: 768 });
    expect(generate.mock.lastCall![0].initImage).toBeUndefined();
  });

  it('歷史紀錄不會重複存原圖', async () => {
    const { say, images, history } = await setup();
    await say('畫一隻貓');
    await waitFor(() => expect(images()).toHaveLength(1));
    await say('加上帽子');
    await waitFor(() => expect(images()).toHaveLength(2));
    expect(history.load()).toHaveLength(2);
    expect(history.load()[0]!.params.initImage).toBeUndefined();
  });

  it('一次畫兩張時，可以選要接著改哪一張', async () => {
    const { user, generate, say, images } = await setup();
    await say('畫一隻貓，兩張');
    await waitFor(() => expect(images()).toHaveLength(2));
    await user.click(screen.getByRole('button', { name: '改這張' }));
    const second = images()[1]!.getAttribute('src');
    await say('加上帽子');
    await waitFor(() => expect(images()).toHaveLength(3));
    expect(generate.mock.lastCall![0].initImage).toBe(second);
  });

  it('聽不懂時不畫，並說出哪裡看不懂', async () => {
    const { generate, say, log } = await setup();
    await say('量子糾纏');
    expect(log()).toHaveTextContent('我沒聽懂要畫什麼');
    expect(log()).toHaveTextContent('量子糾纏');
    expect(generate).not.toHaveBeenCalled();
  });

  it('用注音選字時按 Enter 不會送出', async () => {
    const { user, generate } = await setup();
    const input = screen.getByLabelText('輸入想畫的內容');
    await user.type(input, '貓');
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(generate).not.toHaveBeenCalled();
    expect(input).toHaveValue('貓');
  });

  it('可以取消；失敗時在對話裡說明原因', async () => {
    const slow = await setup(new MockEngine({ stepDelayMs: 30 }));
    await slow.say('畫一隻貓');
    await slow.user.click(within(screen.getByRole('main')).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(slow.log()).toHaveTextContent('已取消'));
    slow.unmount();

    localStorage.clear();
    const bad = await setup(new MockEngine({ stepDelayMs: 0, failWith: 'OUT_OF_MEMORY' }));
    await bad.say('畫一隻貓');
    await waitFor(() => expect(bad.log()).toHaveTextContent('記憶體不足'));
  });

  it('重新打開後對話還在，並能接著改；開始新對話會清空', async () => {
    const history = memoryHistory();
    const a = await setup(undefined, history);
    await a.say('畫一隻貓');
    await waitFor(() => expect(a.images()).toHaveLength(1));
    a.unmount();

    const b = await setup(undefined, history);
    expect(b.images()).toHaveLength(1);
    await b.say('加上帽子');
    await waitFor(() => expect(b.images()).toHaveLength(2));
    expect(b.generate.mock.lastCall![0].prompt).toContain('cat, hat');
    expect(b.generate.mock.lastCall![0].initImage).toBeDefined();
    await b.user.click(screen.getByRole('button', { name: '開始新對話' }));
    expect(b.images()).toHaveLength(0);
    // 圖仍留在歷史紀錄
    expect(history.load()).toHaveLength(2);
  });
});
