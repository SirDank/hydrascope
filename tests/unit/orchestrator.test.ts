import { unzipSync } from 'fflate';
import { runZip } from '../../src/core/files';
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Database, getSettings, saveSettings } from '../../src/core/db';
import { DEFAULT_GUIDELINES, OLD_GUIDELINES } from '../../src/core/prompt';
import { Orchestrator, STALL_MS, WAKE_MS, type Host } from '../../src/core/orchestrator';
import type { PageCommand, Snapshot } from '../../src/types';
import { squash } from '../../src/core/match';
import { snap } from './helpers';

/** A pretend provider tab: enough behaviour to drive the orchestrator. */
class FakePage {
  url: string;
  users = 0;
  replies = 0;
  reply = '# Report\n\nBody.';
  over: Partial<Snapshot> = {};
  accept = true;
  sent: string[] = [];
  signedOutSite = false;
  constructor(url: string) {
    this.url = url;
  }
  snapshot(): Snapshot {
    return snap({ url: this.url, userTexts: this.sent.map(squash), userCount: this.users, replyCount: this.replies, replyMarkdown: this.replies ? `${this.reply}\n\nAnswer ${this.replies}` : '', ...this.over });
  }
}

class FakeHost implements Host {
  pages = new Map<number, FakePage>();
  log: string[] = [];
  notes: string[] = [];
  time = 1_000_000;
  models = ['best', 'second'];
  accept = true;
  /** Seconds a new chat takes to get its address. */
  slowAddress = 0;
  offsite = false;
  private nextTab = 1;
  private chats = 0;
  async openTab(url: string) {
    this.pages.set(this.nextTab, new FakePage(url));
    return this.nextTab++;
  }
  async navigate(id: number, url: string) {
    const page = this.pages.get(id)!;
    // Opening a saved chat shows its history again; a new-chat page is empty.
    if (/\/c\//.test(url)) page.url = url;
    else Object.assign(page, { url, users: 0, replies: 0, sent: [] });
  }
  async tabUrl(id: number) {
    return this.offsite ? undefined : this.pages.get(id)?.url;
  }
  async command<T>(id: number, c: PageCommand): Promise<T> {
    const page = this.pages.get(id)!;
    if (c.cmd === 'snapshot') return page.snapshot() as T;
    if (c.cmd === 'configure') {
      const model = this.models.find((m) => !c.request.failedModels.includes(m));
      return (model ? { ok: true, model, effort: 'max', warnings: [] } : { ok: false, error: 'none', warnings: [] }) as T;
    }
    if (c.cmd === 'stop' && this.stopOff) return { ok: false } as T;
    this.log.push(c.cmd === 'send' ? `send:${c.text.split('\n')[0]}` : c.cmd);
    if (c.cmd === 'send') {
      if (!this.accept) return { ok: false, error: 'refused' } as T;
      page.users++;
      page.sent.push(c.text);
      page.replies++;
      if (!this.slowAddress && !/\/c\//.test(page.url)) page.url = `https://chatgpt.com/c/chat${++this.chats}`;
    }
    return { ok: true } as T;
  }
  async focus() {}
  /** A frozen page: its stop button is off until the tab is shown. */
  stopOff = false;
  glances = 0;
  /** What showing the tab changes on the page. */
  onGlance?: (page: FakePage) => void;
  async glance(id: number, done: () => Promise<boolean>) {
    this.glances++;
    this.onGlance?.(this.pages.get(id)!);
    for (let i = 0; i < 6 && !(await done()); i++);
  }
  async close(id: number) {
    this.pages.delete(id);
  }
  async exists(id: number) {
    return this.pages.has(id);
  }
  async hasAccess() {
    return true;
  }
  notify(_t: string, m: string) {
    this.notes.push(m);
  }
  now() {
    return (this.time += 500);
  }
  async wait(ms: number) {
    this.time += ms;
    if (this.slowAddress && !--this.slowAddress) for (const page of this.pages.values()) page.url = `https://chatgpt.com/c/chat${++this.chats}`;
  }
}

let db: Database;
let host: FakeHost;
let app: Orchestrator;
let n = 0;
beforeEach(() => {
  db = new Database(`test-${n++}`);
  host = new FakeHost();
  app = new Orchestrator(db, host);
});

const ticks = async (count: number) => {
  for (let i = 0; i < count; i++) await app.tick();
};
const turns = () => db.turns.orderBy('id').toArray().then((t) => t.sort((a, b) => a.createdAt - b.createdAt));
const page = () => [...host.pages.values()][0]!;
const start = (prompt = 'Task') => app.startRun({ prompt, providers: ['chatgpt'] });

describe('orchestrator', () => {
  it('runs to a saved report, then follows up in the same chat', async () => {
    const runId = await start();
    await ticks(20);
    const [turn] = await turns();
    expect(turn).toMatchObject({ state: 'done', model: 'best', effort: 'max' });
    expect((await db.jobs.toArray())[0]!.chatUrl).toBe('https://chatgpt.com/c/chat1');
    const [run] = await db.runs.toArray();
    const zip = runZip(run!, await turns(), await db.jobs.toArray());
    expect(Object.keys(unzipSync(zip.data))).toEqual(['prompt.md', 'chatgpt.md']);

    await app.followUp(runId, 'More', ['chatgpt'], { research: false, include: false });
    await ticks(10);
    expect(host.log.filter((l) => l.startsWith('send'))).toEqual(['send:Hydrascope: Task', 'send:More']);
    expect((await turns())[1]).toMatchObject({ state: 'done', n: 1 });
    expect(host.pages.size).toBe(1);
  });

  it('falls back to the next model, then fails when none are left', async () => {
    await start();
    await ticks(1);
    page().over = { errorMessage: 'model unavailable', replyCount: 0, replyMarkdown: '' };
    await ticks(16);
    const [turn] = await turns();
    expect(turn!.state).toBe('failed');
    expect(turn!.failedModels).toEqual(['best', 'second']);
    expect((await db.jobs.toArray())[0]!.pastChatUrls.length).toBeGreaterThan(0);
  });

  it('pauses on quota and resumes on request', async () => {
    await start();
    await ticks(1);
    page().over = { replyCount: 0, replyMarkdown: '', limitMessage: 'limit reached', resetAt: '5 PM' };
    await ticks(5);
    let [turn] = await turns();
    expect(turn!.state).toBe('paused');
    expect(host.notes.at(-1)).toContain('5 PM');
    page().over = {};
    await app.resume(turn!.id);
    await ticks(20);
    [turn] = await turns();
    expect(turn!.state).toBe('done');
  });

  it('never resends after a restart during sending', async () => {
    await start();
    await ticks(1);
    const [turn] = await turns();
    await db.turns.update(turn!.id, { state: 'sending', baseUserCount: 1, baseReplyCount: 1 });
    app = new Orchestrator(db, host);
    await ticks(3);
    expect((await turns())[0]!.state).toBe('needs_attention');
    expect(host.log.filter((l) => l.startsWith('send'))).toHaveLength(1);
  });

  it('runs one turn per provider at a time and waits for a captcha', async () => {
    await start('One');
    await start('Two');
    await ticks(1);
    page().over = { captcha: true };
    await ticks(3);
    expect((await turns()).map((t) => t.state)).toEqual(['needs_user', 'queued']);
    page().over = {};
    await ticks(40);
    expect((await turns()).map((t) => t.state)).toEqual(['done', 'done']);
  });

  it('never adopts a chat the user opened, so delete cannot remove it', async () => {
    await start();
    await ticks(1);
    const [job] = await db.jobs.toArray();
    await db.jobs.update(job!.id, { chatUrl: undefined });
    Object.assign(page(), { url: 'https://chatgpt.com/c/users-own', sent: ['something else entirely'] });
    await ticks(2);
    expect((await turns())[0]!.state).toBe('needs_attention');
    expect((await db.jobs.toArray())[0]!.chatUrl).toBeUndefined();
  });

  it('leaves an unclear send to the user instead of resending', async () => {
    await start();
    host.accept = false;
    await ticks(6);
    expect((await turns())[0]!.state).toBe('needs_attention');
    expect(host.log.filter((l) => l.startsWith('send'))).toHaveLength(1);
  });

  it('keeps the tab while the user signs in elsewhere', async () => {
    await start();
    await app.tick.call(app).then(() => {}, () => {});
    await db.turns.toCollection().modify({ state: 'opening', startedAt: undefined });
    host.offsite = true;
    await ticks(4);
    expect((await turns())[0]).toMatchObject({ state: 'needs_user', needs: 'login' });
    expect(host.pages.size).toBe(1);
    host.offsite = false;
    await ticks(20);
    expect((await turns())[0]!.state).toBe('done');
  });

  it('waits in one tab when a sign-in expires mid-run', async () => {
    await start();
    await ticks(2);
    host.offsite = true;
    await ticks(5);
    expect(host.pages.size).toBe(1);
    expect((await turns())[0]).toMatchObject({ state: 'needs_user', needs: 'login' });
  });

  it('saves a short research answer on request', async () => {
    await start();
    await ticks(2);
    page().reply = 'Short.';
    await db.turns.toCollection().modify({ state: 'needs_attention', baseReply: 'none' });
    await app.saveAnswer((await turns())[0]!.id);
    expect((await turns())[0]).toMatchObject({ state: 'done', markdown: expect.stringContaining('Short.') });
  });

  it('sends a double-clicked follow-up once', async () => {
    const runId = await start();
    await ticks(20);
    const again = () => app.followUp(runId, 'More', ['chatgpt'], { research: false, include: false });
    const results = await Promise.allSettled([again(), again()]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
  });

  it('keeps a cancelled turn cancelled', async () => {
    await start();
    await ticks(1);
    const [turn] = await turns();
    await app.cancel(turn!.id);
    await ticks(3);
    expect((await turns())[0]!.state).toBe('cancelled');
    expect(host.log).toContain('stop');
  });

  it('deletes the recorded chats and, when asked, the local copy', async () => {
    const runId = await start();
    await ticks(20);
    const results = await app.deleteRun(runId, true);
    expect(results).toEqual([{ provider: 'chatgpt', ok: true, error: undefined, urls: [] }]);
    expect(host.log).toContain('deleteChat');
    expect(host.pages.size).toBe(0);
    expect(await db.runs.count()).toBe(0);
    expect(await db.turns.count()).toBe(0);
  });

  it('opens the chat again when the page does not show whether it was deleted', async () => {
    const attempt = async (deleted: boolean) => {
      const runId = await start();
      await ticks(20);
      const command = host.command.bind(host);
      host.command = (async (id: number, c: PageCommand) => (c.cmd === 'deleteChat' ? { ok: false, unsure: true, error: 'could not confirm' } : command(id, c))) as typeof host.command;
      let pressed = false;
      host.navigate = async (id, url) => {
        host.pages.get(id)!.url = deleted && pressed ? 'https://chatgpt.com/' : url;
        pressed = true;
      };
      const [result] = await app.deleteRun(runId, false);
      host.command = command as typeof host.command;
      return result!;
    };
    expect(await attempt(true)).toMatchObject({ ok: true, urls: [] });
    expect(await attempt(false)).toMatchObject({ ok: false, error: 'could not confirm' });
  });

  const sends = () => host.log.filter((l) => l.startsWith('send'));

  it('never resends the prompt when a captcha blocks a reply', async () => {
    await start();
    await ticks(2);
    page().reply = 'Which database do you mean?';
    await db.turns.toCollection().modify({ state: 'needs_user', needs: 'question', autoAnswers: 2 });
    host.accept = false;
    page().over = { captcha: true };
    const id = (await turns())[0]!.id;
    await expect(app.answer(id, 'Postgres')).rejects.toThrow(/captcha/);
    host.accept = true;
    page().over = { replyMarkdown: 'Which database do you mean?' };
    await ticks(20);
    expect((await turns())[0]).toMatchObject({ state: 'needs_user', needs: 'question' });
    await app.answer(id, 'Postgres');
    expect(sends()).toEqual(['send:Hydrascope: Task', 'send:Postgres', 'send:Postgres']);
  });

  it('does not resend a prompt the site sent itself after the captcha', async () => {
    await start();
    host.accept = false;
    const real = host.command.bind(host);
    host.command = async <T>(id: number, c: PageCommand) => {
      if (c.cmd === 'send') page().over = { captcha: true };
      return real<T>(id, c);
    };
    await ticks(1);
    expect((await turns())[0]).toMatchObject({ state: 'needs_user', needs: 'captcha' });
    Object.assign(page(), { url: 'https://chatgpt.com/c/auto', sent: [(await turns())[0]!.text], users: 1, replies: 1, over: {} });
    await ticks(20);
    expect((await turns())[0]!.state).toBe('done');
    expect(sends()).toHaveLength(1);
  });

  describe('a send held in a hidden tab', () => {
    const banner = 'Free quota used up.';
    const hold = async (after: Partial<Snapshot>) => {
      const real = host.command.bind(host);
      host.command = async <T>(id: number, c: PageCommand) => {
        if (c.cmd !== 'send') return real<T>(id, c);
        host.pages.get(id)!.over = { hidden: true, composerText: c.text, ...after };
        return { ok: false, held: true } as T;
      };
      await start();
      await ticks(1);
      return (await turns())[0]!;
    };
    it('reports a limit as a limit', async () => {
      expect(await hold({ limitMessage: 'Limit reached', resetAt: '5 PM' })).toMatchObject({ state: 'paused', resetAt: '5 PM' });
      expect(host.glances).toBe(0);
      // Nothing was sent, so there is no chat to look for.
      const [run] = await db.runs.toArray();
      expect(await app.deleteRun(run!.id, true)).toMatchObject([{ ok: true }]);
      expect(await db.runs.count()).toBe(0);
    });
    it('reports a captcha as a captcha', async () => {
      expect(await hold({ captcha: true })).toMatchObject({ state: 'needs_user', needs: 'captcha' });
    });
    it('moves to the next model after a model error', async () => {
      expect((await hold({ errorMessage: 'model unavailable' })).failedModels).toEqual(['best']);
    });
    it('sees a limit that appears once the tab is shown', async () => {
      host.onGlance = (shown) => Object.assign(shown.over, { limitMessage: 'Limit reached' });
      expect((await hold({})).state).toBe('paused');
    });
    it('does not take a standing banner for the reason', async () => {
      const open = host.openTab.bind(host);
      host.openTab = async (url) => {
        const id = await open(url);
        host.pages.get(id)!.over = { limitMessage: banner };
        return id;
      };
      expect(await hold({ limitMessage: banner })).toMatchObject({ state: 'needs_user', needs: 'view' });
    });
  });
  it('closes an advert before sending, but never a notice about a limit', async () => {
    const covered = async (over: Partial<Snapshot>) => {
      await start();
      const open = host.openTab.bind(host);
      host.openTab = async (url) => {
        const id = await open(url);
        host.pages.get(id)!.over = { composer: false, ...over };
        return id;
      };
      await ticks(2);
      return host.log.includes('closePopup');
    };
    expect(await covered({ limitMessage: 'Limit reached' })).toBe(false);
  });
  it('closes an advert that covers the page', async () => {
    const open = host.openTab.bind(host);
    host.openTab = async (url) => {
      const id = await open(url);
      host.pages.get(id)!.over = { composer: false };
      return id;
    };
    await start();
    await ticks(2);
    expect(host.log).toContain('closePopup');
  });
  it('uses its finished tab again for the next run, unless the user is looking at it', async () => {
    await start();
    await ticks(20);
    expect((await turns())[0]!.state).toBe('done');
    const first = [...host.pages.keys()];
    page().over = { hidden: true };
    await start();
    await ticks(20);
    expect([...host.pages.keys()]).toEqual(first);
    const jobs = await db.jobs.toArray();
    expect(jobs.filter((j) => j.tabId !== undefined)).toHaveLength(1);
    expect(new Set(jobs.map((j) => j.chatUrl)).size).toBe(2);
    page().over = { hidden: false };
    await start();
    await ticks(20);
    expect(host.pages.size).toBe(first.length + 1);
  });
  it('shows the tab for a moment when the site has not drawn the chat', async () => {
    const real = host.command.bind(host);
    host.command = async <T>(id: number, c: PageCommand) => {
      if (c.cmd === 'send') host.pages.get(id)!.over = { hidden: true, userCount: 0, replyCount: 0, userTexts: [], replyMarkdown: '' };
      return real<T>(id, c);
    };
    host.onGlance = (shown) => (shown.over = {});
    await start();
    await ticks(30);
    expect((await turns())[0]!.state).toBe('done');
    expect(host.glances).toBe(1);
    expect(sends()).toHaveLength(1);
  });
  it('asks for the tab when showing it did not help, then carries on without sending again', async () => {
    const real = host.command.bind(host);
    host.command = async <T>(id: number, c: PageCommand) => {
      if (c.cmd === 'send') host.pages.get(id)!.over = { hidden: true, userCount: 0, replyCount: 0, userTexts: [], replyMarkdown: '' };
      return real<T>(id, c);
    };
    await start();
    await ticks(40);
    expect((await turns())[0]).toMatchObject({ state: 'needs_user', needs: 'view' });
    expect(host.glances).toBe(3);
    page().over = {};
    await ticks(20);
    expect((await turns())[0]!.state).toBe('done');
    expect(sends()).toHaveLength(1);
  });
  it('sends a held message by showing the tab, once', async () => {
    const real = host.command.bind(host);
    let text = '';
    host.command = async <T>(id: number, c: PageCommand) => {
      if (c.cmd !== 'send') return real<T>(id, c);
      text = c.text;
      host.log.push('send:held');
      host.pages.get(id)!.over = { composerText: text };
      return { ok: false, held: true } as T;
    };
    await start();
    await ticks(3);
    expect((await turns())[0]).toMatchObject({ state: 'needs_user', needs: 'view' });
    await ticks(10);
    // The user opens the tab, and the site sends what was waiting.
    Object.assign(page(), { url: 'https://chatgpt.com/c/late', sent: [text], users: 1, replies: 1, over: {} });
    await ticks(20);
    expect((await turns())[0]!.state).toBe('done');
    expect(sends()).toHaveLength(1);
  });

  describe('finishing in a hidden tab', () => {
    const hiddenRun = async () => {
      await start();
      await ticks(1);
      page().over = { hidden: true, replyMarkdown: '# Report\n\nprint' };
      await ticks(20);
      return (await turns())[0]!;
    };
    it('saves the answer as it looks in view, not the part drawn while hidden', async () => {
      host.onGlance = (shown) => (shown.over = { replyMarkdown: '# Report\n\nprint(1)\nprint(2)' });
      expect(await hiddenRun()).toMatchObject({ state: 'done', markdown: '# Report\n\nprint(1)\nprint(2)', warnings: [] });
      expect(host.glances).toBe(1);
    });
    it('says so when the tab could not be shown', async () => {
      const turn = await hiddenRun();
      expect(turn).toMatchObject({ state: 'done', markdown: '# Report\n\nprint' });
      expect(turn.warnings.join()).toMatch(/cut short/);
    });
    it('keeps waiting when the page turns out to be still answering', async () => {
      host.onGlance = (shown) => (shown.over = { generating: true });
      expect((await hiddenRun()).state).toBe('working');
      page().over = {};
      await ticks(20);
      expect((await turns())[0]!.state).toBe('done');
    });
  });

  describe('a site that keeps leaving the chat', () => {
    const leaving = async (over: Partial<Snapshot>, count: number) => {
      await start();
      await ticks(2);
      expect((await db.jobs.toArray())[0]!.chatUrl).toBe('https://chatgpt.com/c/chat1');
      const visits: string[] = [];
      host.navigate = async (id, url) => {
        visits.push(url);
        Object.assign(host.pages.get(id)!, { url: 'https://chatgpt.com/', users: 0, replies: 0, sent: [], over });
      };
      page().url = 'https://chatgpt.com/';
      await ticks(count);
      return { visits, turn: (await turns())[0]! };
    };
    it('reports the limit it shows instead of reloading forever', async () => {
      const { visits, turn } = await leaving({ limitMessage: 'Your free quota is used up. Refreshes at 2027-01-14.', resetAt: '2027-01-14' }, 30);
      expect(turn).toMatchObject({ state: 'paused', resetAt: '2027-01-14' });
      expect(visits).toHaveLength(1);
    });
    it('gives up after two tries when nothing says why', async () => {
      const { visits, turn } = await leaving({}, 60);
      expect(turn).toMatchObject({ state: 'needs_attention', error: expect.stringMatching(/does not open this chat/) });
      expect(visits).toHaveLength(2);
      expect(sends()).toHaveLength(1);
    });
  });

  it('reloads a stalled Z.ai page once, never sends again, and gives up in the end', async () => {
    await app.startRun({ prompt: 'Task', providers: ['zai'] });
    await ticks(1);
    const visits: string[] = [];
    host.navigate = async (_id, url) => void visits.push(url);
    page().url = 'https://chat.z.ai/c/1';
    page().over = { generating: true, replyMarkdown: '' };
    for (let i = 0; i < 12; i++) {
      host.time += STALL_MS;
      await ticks(1);
    }
    expect(visits).toEqual(['https://chat.z.ai/c/1']);
    expect((await turns())[0]!.state).toBe('needs_attention');
    expect(sends()).toHaveLength(1);
  });
  it('reloads Gemini research that shows nothing at all, but not research that has begun', async () => {
    const stalled = async (replyMarkdown: string) => {
      await app.startRun({ prompt: 'Task', providers: ['gemini'] });
      await ticks(1);
      const visits: string[] = [];
      host.navigate = async (_id, url) => void visits.push(url);
      const tab = [...host.pages.values()].at(-1)!;
      tab.url = 'https://gemini.google.com/app/1';
      tab.over = { generating: true, replyMarkdown };
      for (let i = 0; i < 8; i++) {
        host.time += STALL_MS;
        await ticks(1);
      }
      return { visits, turn: (await turns()).at(-1)! };
    };
    const begun = await stalled('Researching the sources now.');
    expect(begun.visits).toEqual([]);
    expect(begun.turn.state).toBe('working');
    await db.turns.clear();
    const stuck = await stalled('');
    expect(stuck.visits).toEqual(['https://gemini.google.com/app/1']);
    expect(stuck.turn.state).toBe('needs_attention');
  });
  it.each([
    ['zai', 'https://chat.z.ai/c/1'],
    ['mistral', 'https://chat.mistral.ai/work/b9dc8808-aacf-4a7e-adb3-e2d7284fbbe3'],
  ] as const)('soon shows a hidden %s tab whose answer has stalled, less and less often', async (id, url) => {
    await app.startRun({ prompt: 'Task', providers: [id] });
    await ticks(1);
    page().url = url;
    page().over = { generating: true, replyMarkdown: '', hidden: true };
    const glance = vi.spyOn(host, 'glance');
    const navigate = vi.spyOn(host, 'navigate');
    await ticks(2);
    const shown: number[] = [];
    for (let i = 0; i < 8; i++) {
      host.time += WAKE_MS;
      await ticks(1);
      shown.push(glance.mock.calls.length);
    }
    // At about 20, 60 and 140 seconds.
    expect(shown).toEqual([1, 1, 2, 2, 2, 2, 3, 3]);
    expect(navigate).not.toHaveBeenCalled();
    page().over = {};
    await ticks(20);
    expect((await turns())[0]!.state).toBe('done');
    expect(sends()).toHaveLength(1);
  });
  it.each([[true, 1], [false, 0]])('Cancel: with the stop button off while hidden = %s, shows the tab %i times', async (off, times) => {
    await app.startRun({ prompt: 'Task', providers: ['chatgpt'] });
    await ticks(1);
    page().over = { generating: true, replyMarkdown: '', hidden: true };
    await ticks(2);
    host.stopOff = off;
    host.onGlance = () => (host.stopOff = false);
    const before = host.glances;
    await app.cancel((await turns())[0]!.id);
    expect(host.log.filter((l) => l === 'stop')).toHaveLength(1);
    expect(host.glances - before).toBe(times);
  });
  describe('a Gemini chat whose answer never shows', () => {
    /** The answer shows from reload number `freeAt` on. */
    const stuck = async (over: Partial<Snapshot>, freeAt: number, minutes: number) => {
      await saveSettings(db, (now) => ({ modes: { ...now.modes, gemini: 'chat' } }));
      await app.startRun({ prompt: 'Task', providers: ['gemini'] });
      await ticks(1);
      const reloads: number[] = [];
      page().url = 'https://gemini.google.com/app/1';
      page().over = { replyMarkdown: '', hidden: true, ...over };
      const began = host.time;
      host.navigate = async () => {
        reloads.push(Math.round((host.time - began) / 60_000));
        if (reloads.length >= freeAt) page().over = {};
      };
      const glance = vi.spyOn(host, 'glance');
      for (let i = 0; i < minutes * 6; i++) {
        host.time += 10_000;
        await ticks(1);
      }
      expect(sends()).toHaveLength(1);
      return { reloads, glances: glance.mock.calls.length, state: (await turns())[0]!.state };
    };
    it.each([true, false])('is reloaded after a minute, still busy: %s', async (generating) => {
      expect(await stuck({ generating }, 1, 4)).toEqual({ reloads: [1], glances: 0, state: 'done' });
    });
    it('is reloaded again until the answer is there', async () => {
      const { reloads, state } = await stuck({ generating: true }, 3, 14);
      expect(reloads).toHaveLength(3);
      expect(state).toBe('done');
    });
    it('asks for help in the end', async () => {
      const { reloads, state } = await stuck({ generating: true }, 99, 40);
      expect(reloads).toHaveLength(5);
      expect(state).toBe('needs_attention');
    });
  });
  it('opens a closed report, and asks for help when it stays closed', async () => {
    await app.startRun({ prompt: 'Task', providers: ['gemini'] });
    await ticks(1);
    page().url = 'https://gemini.google.com/app/1';
    page().over = { reportClosed: true, replyMarkdown: '', hidden: true };
    const glance = vi.spyOn(host, 'glance');
    await ticks(6);
    expect(glance).toHaveBeenCalledTimes(3);
    expect((await turns())[0]).toMatchObject({ state: 'needs_attention', error: expect.stringMatching(/did not open/) });
    page().over = {};
    await app.recheck((await turns())[0]!.id);
    await ticks(20);
    expect((await turns())[0]!.state).toBe('done');
    expect(sends()).toHaveLength(1);
  });
  it('shows a frozen tab to wake it, then carries on', async () => {
    await start();
    await ticks(1);
    const command = host.command.bind(host);
    const glance = vi.spyOn(host, 'glance');
    host.command = async () => { throw new Error('The page did not answer.'); };
    await ticks(1);
    expect(glance).toHaveBeenCalled();
    host.command = command as typeof host.command;
    await ticks(20);
    expect((await turns()).every((t) => t.state === 'done')).toBe(true);
    expect(sends()).toHaveLength((await turns()).length);
  });
  it('does not reload a page that keeps writing', async () => {
    await app.startRun({ prompt: 'Task', providers: ['zai'] });
    await ticks(1);
    const visits: string[] = [];
    host.navigate = async (_id, url) => void visits.push(url);
    page().url = 'https://chat.z.ai/c/1';
    for (let i = 0; i < 8; i++) {
      page().over = { generating: true, replyMarkdown: 'word '.repeat(i + 1) };
      host.time += STALL_MS - 5000;
      await ticks(1);
    }
    expect(visits).toEqual([]);
    expect((await turns())[0]!.state).toBe('working');
  });

  it('does not reload a page that is still thinking or searching', async () => {
    await app.startRun({ prompt: 'Task', providers: ['zai'] });
    await ticks(1);
    const navigate = vi.spyOn(host, 'navigate');
    page().url = 'https://chat.z.ai/c/1';
    for (let i = 0; i < 8; i++) {
      page().over = { generating: true, replyMarkdown: '', drawn: 100 * i };
      host.time += STALL_MS - 5000;
      await ticks(1);
    }
    expect(navigate).not.toHaveBeenCalled();
    expect((await turns())[0]!.state).toBe('working');
  });

  it('never types into a tab the user moved to another provider', async () => {
    await start();
    await ticks(1);
    await db.turns.toCollection().modify({ state: 'opening', startedAt: undefined });
    await db.jobs.toCollection().modify((j) => void delete j.chatUrl);
    const moved = page();
    Object.assign(moved, { url: 'https://chat.deepseek.com/', sent: [], users: 0, replies: 0 });
    await ticks(3);
    expect(moved.sent).toEqual([]);
    expect(moved.url).toBe('https://chat.deepseek.com/');
    expect(host.pages.size).toBe(2);
  });

  it('leaves a tab on another provider alone when deleting', async () => {
    const runId = await start();
    await ticks(20);
    page().url = 'https://claude.ai/chat/mine';
    await app.deleteRun(runId, false);
    expect([...host.pages.values()].map((p) => p.url)).toEqual(['https://claude.ai/chat/mine']);
  });

  it.each([0, 3])('records the chat when cancelled right after sending (address after %i s)', async (delay) => {
    host.slowAddress = delay;
    await start();
    await ticks(1);
    const id = (await turns())[0]!.id;
    await app.cancel(id);
    await app.retry(id);
    await ticks(20);
    const [job] = await db.jobs.toArray();
    expect([...job!.pastChatUrls, job!.chatUrl]).toEqual(['https://chatgpt.com/c/chat1', 'https://chatgpt.com/c/chat2']);
  });

  it('approves the new plan after a model fallback', async () => {
    await start();
    await ticks(1);
    await db.turns.toCollection().modify({ planApproved: true });
    page().over = { errorMessage: 'model unavailable', replyCount: 0, replyMarkdown: '' };
    for (let i = 0; i < 12 && !(await turns())[0]!.failedModels.length; i++) await ticks(1);
    expect((await turns())[0]).toMatchObject({ failedModels: ['best'], planApproved: false });
  });

  it('gives up on a follow-up whose chat no longer opens', async () => {
    const runId = await start();
    await ticks(20);
    await app.followUp(runId, 'More', ['chatgpt'], { research: false, include: false });
    page().over = { url: 'https://chatgpt.com/', userCount: 0, replyCount: 0, replyMarkdown: '', userTexts: [] };
    for (let i = 0; i < 4; i++) {
      host.time += 60_000;
      await ticks(1);
    }
    expect((await turns())[1]!.state).toBe('needs_attention');
    expect(sends()).toHaveLength(1);
  });

  it('remembers a model only after a better one failed, and never a forced one', async () => {
    const good = async () => ((await db.meta.get('model:chatgpt'))?.value as { name: string } | undefined)?.name;
    await start();
    await ticks(20);
    expect(await good()).toBeUndefined();
    await saveSettings(db, { modelOverrides: { chatgpt: 'best' } });
    await start();
    await db.turns.where({ state: 'queued' }).modify({ failedModels: ['best'] });
    await ticks(20);
    expect(await good()).toBeUndefined();
    await saveSettings(db, { modelOverrides: {} });
    await start();
    await db.turns.where({ state: 'queued' }).modify({ failedModels: ['best'] });
    await ticks(20);
    expect(await good()).toBe('second');
    expect((await turns()).map((t) => t.state)).toEqual(['done', 'done', 'done']);
  });

  it('uses chat for a research follow-up where there is no research mode', async () => {
    const runId = await app.startRun({ prompt: 'T', providers: ['deepseek'] });
    await db.jobs.toCollection().modify({ chatUrl: 'https://chat.deepseek.com/a/chat/s/1' });
    await db.turns.toCollection().modify({ state: 'done' });
    await app.followUp(runId, 'One\n\nTwo', ['deepseek'], { research: true, include: true });
    expect((await turns())[1]).toMatchObject({ mode: 'chat', task: 'One\n\nTwo' });
  });

  it('can forget a run without touching its chats', async () => {
    const runId = await start();
    await ticks(20);
    await app.forgetRun(runId);
    expect([await db.runs.count(), await db.jobs.count(), await db.turns.count()]).toEqual([0, 0, 0]);
    expect(host.log).not.toContain('deleteChat');
  });

  it('keeps the model forced for a run in its follow-ups', async () => {
    await saveSettings(db, { modelOverrides: { chatgpt: 'second' } });
    const runId = await app.startRun({ prompt: 'T', providers: ['chatgpt'] });
    await saveSettings(db, { modelOverrides: {} });
    await ticks(20);
    await app.followUp(runId, 'More', ['chatgpt'], { research: false, include: false });
    expect((await turns())[1]!.modelOverride).toBe('second');
  });

  it('does not resend a follow-up the site sent itself after the captcha', async () => {
    const runId = await start();
    await ticks(20);
    await app.followUp(runId, 'More', ['chatgpt'], { research: false, include: false });
    host.accept = false;
    const real = host.command.bind(host);
    host.command = async <T>(id: number, c: PageCommand) => {
      if (c.cmd === 'send') page().over = { captcha: true };
      return real<T>(id, c);
    };
    await ticks(3);
    expect((await turns())[1]).toMatchObject({ state: 'needs_user', needs: 'captcha' });
    page().sent.push('More');
    Object.assign(page(), { users: 2, replies: 2, over: {} });
    await ticks(20);
    expect((await turns())[1]!.state).toBe('done');
    expect(sends()).toEqual(['send:Hydrascope: Task', 'send:More']);
  });

  it('records the chat before sending again after an unclear send', async () => {
    await start();
    await ticks(1);
    await db.jobs.toCollection().modify((j) => void delete j.chatUrl);
    await db.turns.toCollection().modify({ state: 'needs_attention' });
    await app.retry((await turns())[0]!.id);
    expect((await db.jobs.toArray())[0]!.pastChatUrls).toEqual(['https://chatgpt.com/c/chat1']);
  });

  it('does not pause on a limit notice that was there before sending', async () => {
    await start();
    const real = host.openTab.bind(host);
    host.openTab = async (url: string) => {
      const id = await real(url);
      host.pages.get(id)!.over = { limitMessage: 'Your free quota is used up.' };
      return id;
    };
    await ticks(20);
    expect((await turns())[0]!.state).toBe('done');
  });

  it('moves saved copies of the old default guidelines to the new ones, and keeps edited ones', async () => {
    await saveSettings(db, { guidelines: OLD_GUIDELINES, researchAddition: 'mine' });
    expect(await getSettings(db)).toMatchObject({ guidelines: DEFAULT_GUIDELINES, researchAddition: 'mine' });
  });
  it('turns on a site that was added after the settings were saved, and keeps the others as they were', async () => {
    await db.meta.put({ key: 'settings', value: { enabled: { gemini: false, chatgpt: true } } });
    expect((await getSettings(db)).enabled).toMatchObject({ gemini: false, chatgpt: true, grok: true });
  });
  it('never uses a saved mode it does not know', async () => {
    await saveSettings(db, (now) => ({ modes: { ...now.modes, gemini: '' as never, chatgpt: 'chat' } }));
    expect((await getSettings(db)).modes).toMatchObject({ gemini: 'research', chatgpt: 'chat' });
    await app.startRun({ prompt: 'Task', providers: ['gemini'] });
    expect((await turns())[0]!.mode).toBe('research');
  });
});
