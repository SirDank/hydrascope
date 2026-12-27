import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tabs = { get: vi.fn(), query: vi.fn(), update: vi.fn(), sendMessage: vi.fn() };
vi.mock('wxt/browser', () => ({ browser: { tabs, windows: { get: async () => ({ state: 'normal' }) } } }));
const { browserHost: host } = await import('../../src/core/host');
const never = () => new Promise(() => {});

beforeEach(() => {
  vi.useFakeTimers();
  let active = 1;
  tabs.get.mockImplementation(async (id: number) => ({ id, windowId: 1, active: id === active }));
  tabs.query.mockImplementation(async () => [{ id: active }]);
  tabs.update.mockReset().mockImplementation(async (id: number) => void (active = id));
  tabs.sendMessage.mockReset();
});
afterEach(() => void vi.useRealTimers());

describe('a page that never replies', () => {
  it('does not hold up a snapshot', async () => {
    tabs.sendMessage.mockImplementation(never);
    const asked = expect(host.command(2, { cmd: 'snapshot' })).rejects.toThrow('did not answer');
    await vi.advanceTimersByTimeAsync(9000);
    await asked;
  });
  it('does not hold up a glance, and the tab in view before comes back', async () => {
    const glance = host.glance(2, never as () => Promise<boolean>);
    await vi.advanceTimersByTimeAsync(3500);
    await glance;
    expect(tabs.update.mock.calls.map(([id]) => id)).toEqual([2, 1]);
  });
  it('still gives the page what it shows when only the report frame is silent', async () => {
    tabs.sendMessage.mockImplementation((_id, message) => (message.key ? never() : Promise.resolve({ replyMarkdown: 'x', frame: 'k' })));
    const asked = host.command(2, { cmd: 'snapshot' });
    await vi.advanceTimersByTimeAsync(9000);
    expect(await asked).toMatchObject({ replyMarkdown: 'x' });
  });
});
it('waits for a send however long it takes, since giving up could send twice', async () => {
  let reply!: (value: unknown) => void;
  tabs.sendMessage.mockImplementation(() => new Promise((r) => (reply = r)));
  const sent = host.command(2, { cmd: 'send', text: 'x' });
  await vi.advanceTimersByTimeAsync(60_000);
  reply({ ok: true });
  expect(await sent).toEqual({ ok: true });
  expect(tabs.sendMessage).toHaveBeenCalledTimes(1);
});
