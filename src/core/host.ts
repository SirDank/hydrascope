import { browser } from 'wxt/browser';
import { PROVIDERS } from '../providers/config';
import type { ActionResult, FrameReport, PageCommand, ProviderId, Snapshot } from '../types';
import type { Host } from './orchestrator';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const originOf = (provider: ProviderId) => `${new URL(PROVIDERS[provider].home).origin}/*`;

async function loaded(tabId: number): Promise<void> {
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    const tab = await browser.tabs.get(tabId);
    // A new tab can report "complete" on its blank page before the site starts loading.
    if (tab.status === 'complete' && tab.url !== 'about:blank') return;
  }
}

/** Add what a report frame shows to what its page shows. */
export function withFrame(snap: Snapshot, report?: FrameReport): Snapshot {
  if (!report) return snap;
  return report.markdown
    ? { ...snap, generating: snap.generating || report.generating, replyMarkdown: report.markdown, sources: report.sources }
    : { ...snap, generating: snap.generating || report.generating };
}

/** Browsers freeze tabs left in the background, and a frozen page never replies. Nothing may wait on one forever. */
export const SILENT = 'The page did not answer.';
const REPLY_MS = 8000;
const GLANCE_MS = 3000;
const within = <T>(ms: number, reply: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error(SILENT)), ms)));
  return Promise.race([reply, late]).finally(() => clearTimeout(timer));
};

const askFrame = <T>(tabId: number, cmd: 'readFrame' | 'stopFrame', key: string): Promise<T | undefined> =>
  within(REPLY_MS, browser.tabs.sendMessage(tabId, { cmd, key })).catch(() => undefined);

let glances: Promise<unknown> = Promise.resolve();

async function show(tabId: number, done: () => Promise<boolean>): Promise<void> {
  const tab = await browser.tabs.get(tabId).catch(() => undefined);
  if (!tab || tab.active) return;
  const window = await browser.windows.get(tab.windowId!);
  if (window.state === 'minimized') return;
  const [before] = await browser.tabs.query({ windowId: tab.windowId, active: true });
  await browser.tabs.update(tabId, { active: true });
  try {
    const end = Date.now() + GLANCE_MS;
    while (Date.now() < end) {
      await sleep(200);
      if (await within(Math.max(0, end - Date.now()), done()).catch(() => false)) break;
    }
  } finally {
    // Unless the user has moved to another tab meanwhile.
    const now = await browser.tabs.get(tabId).catch(() => undefined);
    if (now?.active && before?.id !== undefined) await browser.tabs.update(before.id, { active: true }).catch(() => {});
  }
}

export const browserHost: Host = {
  async openTab(url) {
    const tab = await browser.tabs.create({ url, active: false });
    await browser.tabs.update(tab.id!, { autoDiscardable: false }).catch(() => {});
    await loaded(tab.id!);
    return tab.id!;
  },
  async navigate(tabId, url) {
    await browser.tabs.update(tabId, { url });
    await loaded(tabId);
  },
  async tabUrl(tabId) {
    const tab = await browser.tabs.get(tabId).catch(() => undefined);
    if (!tab) return undefined;
    if (tab.status === 'loading') return tab.pendingUrl || tab.url || 'about:blank';
    return tab.url || undefined;
  },
  exists: (tabId) => browser.tabs.get(tabId).then(() => true, () => false),
  async command<T>(tabId: number, command: PageCommand): Promise<T> {
    // A snapshot is retried by the next tick; other commands wait for the page to be ready.
    const attempts = command.cmd === 'snapshot' ? 1 : 60;
    for (let i = 1; ; i++) {
      try {
        const sent = browser.tabs.sendMessage(tabId, command);
        // Only a look is safe to give up on. Anything else may still be under way.
        const reply = await (command.cmd === 'snapshot' ? within(REPLY_MS, sent) : sent);
        if (reply === undefined) throw new Error('No reply from the page.');
        if (command.cmd === 'snapshot' && (reply as Snapshot).frame) return withFrame(reply, await askFrame<FrameReport>(tabId, 'readFrame', reply.frame)) as T;
        if (command.cmd === 'stop' && (reply as ActionResult).frame) await askFrame(tabId, 'stopFrame', reply.frame);
        return reply as T;
      } catch (e) {
        // Retry only when nothing received it, so an action can never run twice.
        if (i >= attempts || !/receiving end does not exist/i.test(String(e))) throw e;
        await sleep(500);
      }
    }
  },
  glance(tabId, done) {
    // One at a time, or each would take another's tab for the user's.
    const next = glances.then(() => show(tabId, done));
    glances = next.catch(() => {});
    return next;
  },
  close: (tabId) => browser.tabs.remove(tabId),
  async focus(tabId) {
    const tab = await browser.tabs.update(tabId, { active: true });
    if (tab?.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
  },
  hasAccess: (provider) => browser.permissions.contains({ origins: [originOf(provider)] }),
  notify(title, message) {
    void browser.notifications.create({ type: 'basic', iconUrl: browser.runtime.getURL('/icon/128.png'), title, message });
  },
  wait: (ms) => sleep(ms),
  now: () => Date.now(),
};
