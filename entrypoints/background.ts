import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { API_METHODS, type ApiRequest, type ApiResponse, type SignIn } from '../src/core/api';
import { Database } from '../src/core/db';
import { browserHost as host, originOf } from '../src/core/host';
import { Orchestrator } from '../src/core/orchestrator';
import { PROVIDERS } from '../src/providers/config';
import type { ProviderId, Snapshot } from '../src/types';

export default defineBackground(() => {
  const db = new Database();
  const app = new Orchestrator(db, host);
  let timer: ReturnType<typeof setInterval> | undefined;

  const tick = async () => {
    if (!(await app.tick()) && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  /** Keep ticking while there is work. Extension API calls keep the background alive. */
  const pump = () => {
    timer ??= setInterval(() => void tick(), 2000);
    void tick();
  };

  /** Look at a site without sending anything, plus any chat the user already has open there. */
  async function probe(provider: ProviderId, returnTo?: number) {
    const tabId = await host.openTab(PROVIDERS[provider].home);
    await host.focus(tabId);
    let ready = false;
    for (let i = 0; i < 15 && !ready; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const snap = await host.command<Snapshot>(tabId, { cmd: 'snapshot' }).catch(() => undefined);
      ready = snap?.login === 'ok';
    }
    await new Promise((r) => setTimeout(r, 2000));
    const home = await host.command(tabId, { cmd: 'probe' }).catch((e) => ({ error: String(e) }));
    const open = await browser.tabs.query({ url: originOf(provider) });
    const chatTab = open.find((t) => t.id !== tabId && PROVIDERS[provider].chatPath.test(new URL(t.url!).pathname));
    const chat = chatTab
      ? await host.command(chatTab.id!, { cmd: 'probe', passive: true }).catch(() => ({ error: 'Reload the chat tab and check again.' }))
      : undefined;
    // Leave the tab open when the user has something to do there.
    if (ready) await host.close(tabId);
    if (returnTo !== undefined) await host.focus(returnTo);
    return { ready, home, chat };
  }

  /** Open the site in the background and look. Sends nothing, so it uses no quota. */
  async function checkSignIn(provider: ProviderId): Promise<SignIn> {
    const tabId = await host.openTab(PROVIDERS[provider].home);
    let result: SignIn = 'unknown';
    for (let i = 0; i < 15 && result === 'unknown'; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      // Off the site usually means its sign-in page.
      if (i > 3 && !(await host.tabUrl(tabId))) result = 'signed out';
      const snap = await host.command<Snapshot>(tabId, { cmd: 'snapshot' }).catch(() => undefined);
      if (snap?.captcha) result = 'captcha';
      else if (snap?.login === 'required') result = 'signed out';
      else if (snap?.login === 'ok' && i > 1) result = 'signed in';
    }
    // Leave the tab open when the user has something to do there.
    if (result === 'signed in') await browser.tabs.remove(tabId);
    return result;
  }

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // The one thing a content script may ask for: a timer that keeps time in a hidden tab.
    const pause = message as { type?: string; ms?: number };
    if (pause?.type === 'sleep' && sender.id === browser.runtime.id) {
      setTimeout(() => sendResponse(true), Math.min(Number(pause.ms) || 0, 2000));
      return true;
    }
    const request = message as ApiRequest;
    // Only our own pages may command the background; content scripts run on websites.
    if (request?.type !== 'api' || sender.id !== browser.runtime.id || !sender.url?.startsWith(browser.runtime.getURL('/'))) return;
    const run = async () => {
      if (request.method === 'probe') return probe(request.args[0], sender.tab?.id);
      if (request.method === 'checkSignIn') return checkSignIn(request.args[0]);
      if (!API_METHODS.includes(request.method)) throw new Error('Unknown command.');
      const method = app[request.method] as (...args: unknown[]) => Promise<unknown>;
      return method.apply(app, request.args);
    };
    // Tick after the command, when its new work is in the database.
    run().finally(pump).then(
      (value) => sendResponse({ ok: true, value } satisfies ApiResponse),
      (e) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) } satisfies ApiResponse),
    );
    return true;
  });

  const openDashboard = async () => {
    const url = browser.runtime.getURL('/dashboard.html');
    const [existing] = await browser.runtime.getContexts?.({ contextTypes: ['TAB'], documentUrls: [url] }) ?? [];
    if (existing && existing.tabId >= 0) await host.focus(existing.tabId);
    else await browser.tabs.create({ url });
  };
  browser.action.onClicked.addListener(() => void openDashboard());

  browser.alarms.onAlarm.addListener(pump);
  void browser.alarms.create('wake', { periodInMinutes: 0.5 });

  // Tab ids do not survive a browser restart and may be reused by unrelated tabs.
  browser.runtime.onStartup.addListener(() => {
    void db.jobs.toCollection().modify((job) => void delete job.tabId).then(pump);
  });
  browser.runtime.onInstalled.addListener(pump);
});
