/**
 * Owns every state change. Each transition is written before the action it describes,
 * so a restarted background can continue without ever repeating a send.
 */
import { PROVIDERS } from '../providers/config';
import type {
  ActionResult, ConfigureResult, Job, Mode, PageCommand, ProviderId, Run, Snapshot, Turn, TurnState,
} from '../types';
import type { Database } from './db';
import { getSettings } from './db';
import { titleFrom } from './files';
import { step } from './machine';
import { fingerprint, showsPrompt } from './match';
import { AUTO_ANSWER, buildPrompt } from './prompt';

export interface Host {
  openTab(url: string): Promise<number>;
  navigate(tabId: number, url: string): Promise<void>;
  /** Undefined when the tab is closed or has left the provider's site. */
  tabUrl(tabId: number): Promise<string | undefined>;
  exists(tabId: number): Promise<boolean>;
  command<T>(tabId: number, command: PageCommand): Promise<T>;
  focus(tabId: number): Promise<void>;
  close(tabId: number): Promise<void>;
  /** Show the tab until `done`, a few seconds at most, then go back to the tab that was in view. */
  glance(tabId: number, done: () => Promise<boolean>): Promise<void>;
  hasAccess(provider: ProviderId): Promise<boolean>;
  wait(ms: number): Promise<void>;
  notify(title: string, message: string): void;
  now(): number;
}

export const ACTIVE: TurnState[] = ['opening', 'sending', 'working', 'needs_user'];
const UNFINISHED: TurnState[] = ['queued', ...ACTIVE];
export const OPEN_TIMEOUT_MS = 90_000;
const MAX_GLANCES = 3;
const MAX_RETURNS = 2;
/** How long a page that keeps leaving its chat gets to say why. */
const RETURN_GRACE_MS = 20_000;
export const STALL_MS = 3 * 60_000;
/** Gemini often finishes a chat answer that its page never shows, so it is reloaded sooner and again and again. */
export const RELOAD_MS = 60_000;
/** An answer this quiet in a hidden tab is probably waiting to be drawn. */
export const WAKE_MS = 20_000;
const MAX_NUDGES = 5;
const LAST_GOOD_MS = 24 * 60 * 60_000;

export interface StartRequest {
  prompt: string;
  providers: ProviderId[];
  modes?: Partial<Record<ProviderId, Mode>>;
}

export interface DeleteResult {
  provider: ProviderId;
  ok: boolean;
  error?: string;
  urls: string[];
}

const newId = () => crypto.randomUUID();

const partOf = (url: string, part: 'pathname' | 'host') => {
  try {
    return new URL(url)[part];
  } catch {
    return '';
  }
};
const pathOf = (url: string) => partOf(url, 'pathname');
const hostOf = (url: string) => partOf(url, 'host');
const samePage = (a: string, b: string) => hostOf(a) === hostOf(b) && pathOf(a) === pathOf(b);

/** A chat should be there, but the site has not drawn it, and nothing on the page says why. */
const blank = (snap: Snapshot, turn: Turn) =>
  snap.hidden && snap.login === 'ok' && !snap.captcha && !snap.errorMessage && (!snap.limitMessage || snap.limitMessage === turn.baseLimit) && !snap.userCount && !snap.replyCount;

/** Not every site has a research mode. */
const modeFor = (provider: ProviderId, wanted: Mode): Mode => (PROVIDERS[provider].research?.length ? wanted : 'chat');

export class Orchestrator {
  private busy = new Map<ProviderId, Promise<unknown>>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private db: Database, private host: Host) {}

  /** Commands that check then write run one at a time, so a double click cannot act twice. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => {});
    return next;
  }

  /** Wait for the provider's tick to finish and hold it off while working on the page. */
  private async lock<T>(provider: ProviderId, work: () => Promise<T>): Promise<T> {
    while (this.busy.has(provider)) await this.busy.get(provider);
    const run = work().finally(() => this.busy.delete(provider));
    this.busy.set(provider, run.catch(() => {}));
    return run;
  }

  // ---- commands ----

  async startRun({ prompt, providers, modes = {} }: StartRequest): Promise<string> {
    if (!prompt.trim()) throw new Error('Write a task first.');
    if (!providers.length) throw new Error('Choose at least one provider.');
    const settings = await getSettings(this.db);
    const now = this.host.now();
    const run: Run = { id: newId(), title: titleFrom(prompt), prompt: prompt.trim(), guidelines: settings.guidelines, createdAt: now };
    await this.db.runs.add(run);
    for (const provider of providers) {
      const job: Job = { id: newId(), runId: run.id, provider, pastChatUrls: [] };
      await this.db.jobs.add(job);
      const mode = modeFor(provider, modes[provider] ?? settings.modes[provider]);
      const text = buildPrompt(run.prompt, { ...settings, mode, include: true, title: run.title });
      await this.db.turns.add(this.newTurn(job, 0, text, mode, settings.modelOverrides[provider]));
    }
    return run.id;
  }

  followUp(runId: string, task: string, providers: ProviderId[], opts: { research: boolean; include: boolean }) {
    return this.serial(() => this.addFollowUp(runId, task, providers, opts));
  }

  private async addFollowUp(runId: string, task: string, providers: ProviderId[], opts: { research: boolean; include: boolean }) {
    if (!task.trim()) throw new Error('Write a follow-up first.');
    const settings = await getSettings(this.db);
    const jobs = await this.db.jobs.where({ runId }).toArray();
    let added = 0;
    for (const job of jobs) {
      if (!providers.includes(job.provider) || !job.chatUrl) continue;
      const turns = await this.db.turns.where({ jobId: job.id }).toArray();
      if (turns.some((t) => UNFINISHED.includes(t.state))) continue;
      const mode = modeFor(job.provider, opts.research ? 'research' : 'chat');
      const text = buildPrompt(task, { ...settings, mode, include: opts.include });
      const last = turns.reduce((a, b) => (a.n > b.n ? a : b));
      // A model forced when the run started stays with it.
      const model = last.modelOverride ?? settings.modelOverrides[job.provider];
      await this.db.turns.add({ ...this.newTurn(job, last.n + 1, text, mode, model), task: task.trim() });
      added++;
    }
    if (!added) throw new Error('No chat is ready for a follow-up.');
  }

  /** Continue a paused turn. The site refused it, so sending again is correct. */
  async resume(turnId: string) {
    await this.serial(() => this.requeue(turnId, ['paused']));
  }

  /** User-requested resend after a failure. */
  async retry(turnId: string) {
    await this.serial(() => this.requeue(turnId, ['failed', 'needs_attention', 'cancelled', 'paused']));
  }

  async runAsChat(turnId: string) {
    await this.serial(() => this.requeue(turnId, ['failed', 'needs_attention', 'paused'], 'chat'));
  }

  /** Look at the page again without sending anything. */
  async recheck(turnId: string) {
    const turn = await this.db.turns.get(turnId);
    if (turn?.state !== 'needs_attention') return;
    await this.db.turns.update(turnId, {
      // A turn that was never sent has nothing to look for: set it up again.
      state: turn.startedAt ? 'working' : 'opening', error: undefined, reloaded: false, returns: 0, nudges: 0, glances: 0, stableTicks: 0, lastSignature: undefined, lastChangeAt: this.host.now(),
    });
  }

  async cancel(turnId: string) {
    const before = await this.db.transaction('rw', this.db.turns, async () => {
      const turn = await this.db.turns.get(turnId);
      if (!turn || ![...UNFINISHED, 'paused', 'needs_attention'].includes(turn.state)) return undefined;
      await this.db.turns.update(turnId, { state: 'cancelled', updatedAt: this.host.now() });
      return turn;
    });
    // Before any "Send again", which would forget which chat this one was.
    if (before) await this.serial(() => this.lock(before.provider, () => this.leave(turnId, ACTIVE.includes(before.state))));
  }

  /** Before letting go of a turn, once any send in progress has ended: note the chat so delete can find it, and stop the answer. */
  private async leave(turnId: string, stop: boolean, looks = 6) {
    const turn = await this.db.turns.get(turnId);
    const job = turn && (await this.db.jobs.get(turn.jobId));
    if (!turn?.startedAt || !job || !(await this.locate(job))) return;
    const tabId = job.tabId!;
    // A new chat can take a few seconds to get its address.
    for (let i = 0; i < looks; i++) {
      if (i) await this.host.wait(1000);
      const snap = await this.host.command<Snapshot>(tabId, { cmd: 'snapshot' }).catch(() => undefined);
      if (!snap) continue;
      const ours = showsPrompt(snap.userTexts, turn.text);
      if (job.chatUrl ? !samePage(snap.url, job.chatUrl) : !ours && snap.userTexts.some(Boolean)) return;
      if (stop) {
        const press = async () => (await this.host.command<ActionResult>(tabId, { cmd: 'stop' }).catch(() => undefined))?.ok !== false;
        // Off while its page is frozen, as on Mistral. In view it wakes up.
        if (!(await press())) await this.host.glance(tabId, press);
        stop = false;
      }
      if (job.chatUrl) return;
      if (ours && PROVIDERS[job.provider].chatPath.test(pathOf(snap.url))) {
        await this.db.jobs.update(job.id, { chatUrl: snap.url, chatDeleted: false });
        return;
      }
    }
  }

  /** A tab an earlier, finished job no longer needs. Never one the user is looking at, typed in or took elsewhere. */
  private async spareTab(job: Job): Promise<number | undefined> {
    for (const other of await this.db.jobs.filter((j) => j.provider === job.provider && j.id !== job.id && j.tabId !== undefined).toArray()) {
      const turns = await this.db.turns.where({ jobId: other.id }).toArray();
      if (!turns.length || turns.some((t) => t.state !== 'done')) continue;
      const { tabId } = other;
      const url = await this.locate(other);
      if (!url || !other.chatUrl || !samePage(url, other.chatUrl)) continue;
      const snap = await this.host.command<Snapshot>(tabId!, { cmd: 'snapshot' }).catch(() => undefined);
      if (!snap?.hidden || snap.composerText) continue;
      await this.db.jobs.update(other.id, { tabId: undefined });
      return tabId;
    }
    return undefined;
  }

  /** The address in the job's tab. A tab now on another provider's site is the user's, so it is let go. */
  private async locate(job: Job): Promise<string | undefined> {
    if (job.tabId === undefined) return undefined;
    const url = await this.host.tabUrl(job.tabId);
    if (url && hostOf(url) && hostOf(url) !== hostOf(PROVIDERS[job.provider].home)) {
      job.tabId = undefined;
      await this.db.jobs.update(job.id, { tabId: undefined });
      return undefined;
    }
    return url;
  }

  /** Take the answer on the page as final, for short reports the automatic check will not accept. */
  async saveAnswer(turnId: string) {
    const asked = await this.db.turns.get(turnId);
    if (!asked) return;
    await this.lock(asked.provider, async () => {
      const turn = await this.db.turns.get(turnId);
      if (!turn?.startedAt || !['working', 'needs_attention'].includes(turn.state)) return;
      const job = await this.db.jobs.get(turn.jobId);
      if (job?.tabId === undefined) throw new Error('The tab is closed. Use Open tab, then try again.');
      const first = await this.host.command<Snapshot>(job.tabId, { cmd: 'snapshot' });
      const snap = (first.hidden && (await this.inView(job.tabId))) || first;
      const reply = snap.replyMarkdown;
      const ours = job.chatUrl ? samePage(snap.url, job.chatUrl) : hostOf(snap.url) === hostOf(PROVIDERS[job.provider].home);
      if (!ours || !reply.trim() || !snap.replyAfterUser || fingerprint(reply) === turn.baseReply) {
        throw new Error('There is no new answer on the page to save.');
      }
      await this.finish(turn, { markdown: reply, sources: snap.sources, error: undefined, needs: undefined });
    });
  }

  /** The user's reply to a question the site asked. */
  async answer(turnId: string, text: string) {
    const asked = await this.db.turns.get(turnId);
    if (!asked || !text.trim()) return;
    await this.lock(asked.provider, async () => {
      const turn = await this.db.turns.get(turnId);
      if (turn?.state !== 'needs_user' || turn.needs !== 'question') return;
      const job = await this.db.jobs.get(turn.jobId);
      if (!job || !(await this.locate(job))) throw new Error('The tab is closed. Use Open tab, then reply again.');
      const snap = await this.host.command<Snapshot>(job.tabId!, { cmd: 'snapshot' });
      if (job.chatUrl && !samePage(snap.url, job.chatUrl)) throw new Error('The tab is showing a different chat.');
      if (!(await this.say(turn, job.tabId!, snap, text.trim(), turn.autoAnswers))) {
        const now = await this.db.turns.get(turnId);
        if (now?.needs === 'captcha') throw new Error('A captcha blocked your reply. Solve it in the tab, then send the reply again.');
      }
    });
  }

  async focus(turnId: string) {
    const turn = await this.db.turns.get(turnId);
    const job = turn && (await this.db.jobs.get(turn.jobId));
    if (!job) return;
    await this.locate(job);
    if (job.tabId !== undefined && (await this.host.exists(job.tabId))) return this.host.focus(job.tabId);
    const tabId = await this.host.openTab(job.chatUrl ?? PROVIDERS[job.provider].home);
    await this.db.jobs.update(job.id, { tabId });
    await this.host.focus(tabId);
  }

  /** Delete the chats this run created, and optionally the local reports. */
  async deleteRun(runId: string, deleteLocal: boolean): Promise<DeleteResult[]> {
    for (const turn of await this.db.turns.where({ runId }).toArray()) await this.cancel(turn.id);
    const results: DeleteResult[] = [];
    for (const job of await this.db.jobs.where({ runId }).toArray()) {
      await this.busy.get(job.provider);
      const fresh = (await this.db.jobs.get(job.id))!;
      const urls = [...new Set([...fresh.pastChatUrls, ...(fresh.chatUrl ? [fresh.chatUrl] : [])])];
      const left: string[] = [];
      let error: string | undefined;
      for (const url of urls) {
        try {
          if (await this.locate(fresh)) await this.host.navigate(fresh.tabId!, url);
          else fresh.tabId = await this.host.openTab(url);
          await this.draw(fresh.tabId!);
          const result = await this.host.command<ActionResult>(fresh.tabId!, { cmd: 'deleteChat', chatUrl: url });
          if (!result.ok && !(result.unsure && (await this.gone(fresh.tabId!, url)))) throw new Error(result.error ?? 'Could not delete.');
        } catch (e) {
          left.push(url);
          error = e instanceof Error ? e.message : String(e);
        }
      }
      const sent = (await this.db.turns.where({ jobId: job.id }).toArray()).some((t) => t.startedAt);
      if (sent && !urls.length && !fresh.chatDeleted) error = 'No saved chat address. Check the site history.';
      // Nothing left to show in a tab whose chats are gone.
      if (!error && urls.length && fresh.tabId !== undefined) {
        await this.host.close(fresh.tabId).catch(() => {});
        fresh.tabId = undefined;
      }
      await this.db.jobs.update(job.id, {
        tabId: fresh.tabId,
        chatUrl: left.includes(fresh.chatUrl ?? '') ? fresh.chatUrl : undefined,
        pastChatUrls: left.filter((u) => u !== fresh.chatUrl),
        chatDeleted: !error,
      });
      results.push({ provider: job.provider, ok: !error, error, urls: left });
    }
    if (deleteLocal && results.every((r) => r.ok)) await this.forgetRun(runId);
    return results;
  }

  /** A deleted chat sends its visitor elsewhere. This one opened a moment ago, so nothing else explains that. */
  private async gone(tabId: number, url: string): Promise<boolean> {
    await this.host.navigate(tabId, url);
    for (let i = 0; i < 10; i++) {
      const now = await this.host.tabUrl(tabId);
      if (now && hostOf(now) === hostOf(url) && pathOf(now) !== pathOf(url)) return true;
      await this.host.wait(1000);
    }
    return false;
  }

  /** Remove the local copy only. The chats on the sites stay. */
  async forgetRun(runId: string) {
    await this.db.transaction('rw', this.db.runs, this.db.jobs, this.db.turns, async () => {
      await this.db.turns.where({ runId }).delete();
      await this.db.jobs.where({ runId }).delete();
      await this.db.runs.delete(runId);
    });
  }

  // ---- driving ----

  /** Advance every provider by one step. Resolves when this round's work is finished. */
  async tick(): Promise<boolean> {
    const turns = await this.db.turns.where('state').anyOf(UNFINISHED).toArray();
    turns.sort((a, b) => a.createdAt - b.createdAt);
    const rounds: Promise<void>[] = [];
    for (const provider of new Set(turns.map((t) => t.provider))) {
      if (this.busy.has(provider)) continue;
      const mine = turns.filter((t) => t.provider === provider);
      const turn = mine.find((t) => ACTIVE.includes(t.state)) ?? mine[0]!;
      const round = this.advance(turn.id)
        .catch((e) => this.commit(turn.id, { state: 'failed', error: e instanceof Error ? e.message : String(e) }).then(() => {}))
        .finally(() => this.busy.delete(provider));
      this.busy.set(provider, round);
      rounds.push(round);
    }
    await Promise.all(rounds);
    return turns.length > 0;
  }

  private newTurn(job: Job, n: number, text: string, mode: Mode, modelOverride?: string): Turn {
    const now = this.host.now();
    return {
      id: newId(), jobId: job.id, runId: job.runId, provider: job.provider, n, text, mode, modelOverride,
      state: 'queued', createdAt: now, updatedAt: now, failedModels: [], autoAnswers: 0, warnings: [], stableTicks: 0,
    };
  }

  /** Write a change unless the user cancelled or deleted the turn meanwhile. */
  private async commit(id: string, patch: Partial<Turn>): Promise<Turn | undefined> {
    return this.db.transaction('rw', this.db.turns, async () => {
      const turn = await this.db.turns.get(id);
      if (!turn || turn.state === 'cancelled') return undefined;
      const next = { ...turn, ...patch, updatedAt: this.host.now() };
      await this.db.turns.put(next);
      return next;
    });
  }

  private async requeue(turnId: string, from: TurnState[], mode?: Mode) {
    const turn = await this.db.turns.get(turnId);
    if (!turn || !from.includes(turn.state)) return;
    // After an unclear send the chat may exist without us having noted it.
    if (turn.n === 0 && turn.startedAt) await this.lock(turn.provider, () => this.leave(turnId, false, 1));
    const job = (await this.db.jobs.get(turn.jobId))!;
    let text = turn.text;
    if (mode && turn.n === 0) {
      const run = (await this.db.runs.get(turn.runId))!;
      const settings = await getSettings(this.db);
      text = buildPrompt(run.prompt, { ...settings, guidelines: run.guidelines, mode, include: true, title: run.title });
    }
    // A first prompt starts a new chat; remember the old one so delete can remove it.
    if (turn.n === 0 && job.chatUrl) {
      await this.db.jobs.update(job.id, { pastChatUrls: [...job.pastChatUrls, job.chatUrl], chatUrl: undefined });
    }
    await this.db.turns.put({
      ...turn, text, mode: mode ?? turn.mode, state: 'queued', needs: undefined, error: undefined, resetAt: undefined,
      partial: undefined, startedAt: undefined, reloaded: false, baseReply: undefined, baseUserCount: undefined, failedModels: [], autoAnswers: 0, warnings: [], stableTicks: 0, planApproved: false, glances: 0, returns: 0, nudges: 0,
      lastSignature: undefined, updatedAt: this.host.now(),
    });
  }

  private async advance(turnId: string): Promise<void> {
    let turn = await this.db.turns.get(turnId);
    if (!turn) return;
    const job = (await this.db.jobs.get(turn.jobId))!;
    const provider = PROVIDERS[turn.provider];

    if (turn.state === 'queued') {
      if (!(await this.host.hasAccess(turn.provider))) {
        await this.commit(turn.id, { state: 'failed', error: `Site access for ${provider.name} is not granted.` });
        return;
      }
      // An old tab the user has since taken elsewhere is theirs now.
      if (!(await this.locate(job))) job.tabId = undefined;
      if (job.tabId === undefined && (job.tabId = await this.spareTab(job)) !== undefined) await this.db.jobs.update(job.id, { tabId: job.tabId });
      turn = await this.commit(turn.id, { state: 'opening', lastChangeAt: this.host.now(), lastSignature: undefined });
      if (!turn) return;
    }

    // Make sure the right page is in front of the content script.
    const url = await this.locate(job);
    const sent = turn.state === 'sending' || turn.state === 'working' || (turn.state === 'needs_user' && !!turn.startedAt);
    if (!url) {
      // Our tab is open but off the site: a sign-in page. Keep it and wait, whether or not we had sent.
      if (job.tabId !== undefined && (await this.host.exists(job.tabId))) {
        await this.halt(turn, { state: 'needs_user', needs: 'login' });
        return;
      }
      if (sent && !job.chatUrl) {
        await this.halt(turn, { state: 'needs_attention', error: 'The tab was closed or used for another site before the chat was saved.' });
        return;
      }
      job.tabId = await this.host.openTab(job.chatUrl ?? provider.home);
      await this.db.jobs.update(job.id, { tabId: job.tabId });
    } else if (turn.state === 'opening') {
      const wanted = job.chatUrl ?? provider.home;
      // A fresh chat must start from the home page, not from an earlier conversation.
      const elsewhere = job.chatUrl ? pathOf(url) !== pathOf(wanted) : provider.chatPath.test(pathOf(url));
      if (elsewhere && job.chatUrl) {
        if (!(await this.goBack(turn, job))) return;
      } else if (elsewhere) await this.host.navigate(job.tabId!, wanted);
    } else if (job.chatUrl && pathOf(url) !== pathOf(job.chatUrl)) {
      if (!(await this.goBack(turn, job))) return;
    }
    const tabId = job.tabId!;

    let snap: Snapshot;
    try {
      snap = await this.host.command<Snapshot>(tabId, { cmd: 'snapshot' });
    } catch (e) {
      // After an extension update Chrome leaves open tabs without the page script. Reload once.
      if (!turn.reloaded && /receiving end does not exist/i.test(String(e))) {
        await this.commit(turn.id, { reloaded: true });
        await this.host.navigate(tabId, job.chatUrl ?? url ?? provider.home);
        return;
      }
      // A frozen tab wakes when it is shown.
      if (/did not answer/i.test(String(e)) && (await this.look(turn, tabId))) return;
      if (this.host.now() - (turn.lastChangeAt ?? turn.updatedAt) > OPEN_TIMEOUT_MS) {
        await this.halt(turn, { state: 'needs_attention', error: `${provider.name} did not load.` });
      }
      return;
    }
    // Record a chat address only when the page shows our own message: the user may have opened another chat.
    if (turn.reloaded) await this.commit(turn.id, { reloaded: false });
    if (sent && !job.chatUrl && provider.chatPath.test(pathOf(snap.url))) {
      if (showsPrompt(snap.userTexts, turn.text)) {
        job.chatUrl = snap.url;
        await this.db.jobs.update(job.id, { chatUrl: snap.url, chatDeleted: false });
      } else if (snap.userTexts.some(Boolean)) {
        await this.halt(turn, { state: 'needs_attention', error: 'The tab is showing a different chat.' });
        return;
      }
    }

    // The message box is always there, unless something covers the page. Never close what tells us of a limit or an error.
    if (turn.state === 'opening' && !snap.composer && !snap.limitMessage && !snap.errorMessage && !snap.captcha && snap.login !== 'required') await this.host.command(tabId, { cmd: 'closePopup' }).catch(() => {});

    switch (turn.state) {
      case 'opening':
        return this.open(turn, job, tabId, snap);
      case 'sending': {
        // Only reachable after an interruption. Never send again from here.
        const arrived = snap.userCount > (turn.baseUserCount ?? 0) || snap.replyCount > (turn.baseReplyCount ?? 0) || snap.generating;
        if (arrived) await this.commit(turn.id, { state: 'working', lastChangeAt: this.host.now() });
        else await this.halt(turn, { state: 'needs_attention', error: 'Could not tell whether the message was sent. Check the tab.' });
        return;
      }
      case 'needs_user': {
        if (snap.captcha || snap.login === 'required') return;
        if (turn.needs === 'question' && !snap.generating) return;
        // Some sites send the blocked message themselves once the captcha is solved.
        const shown = showsPrompt(snap.userTexts, turn.text);
        if (turn.needs === 'view' && (!shown || snap.composerText)) return;
        const landed = turn.baseUserCount !== undefined && snap.userCount > turn.baseUserCount && shown;
        const startedAt = turn.startedAt ?? (landed ? this.host.now() : undefined);
        await this.commit(turn.id, {
          state: startedAt ? 'working' : 'opening', startedAt, needs: undefined, lastChangeAt: this.host.now(), stableTicks: 0,
        });
        return;
      }
      case 'working':
        return this.work(turn, job, tabId, snap);
    }
  }

  /** Take the tab back to its chat. A site that keeps leaving it, as Kimi does when out of credits, is not asked forever. */
  private async goBack(turn: Turn, job: Job): Promise<boolean> {
    const returns = turn.returns ?? 0;
    const snap = returns ? await this.host.command<Snapshot>(job.tabId!, { cmd: 'snapshot' }).catch(() => undefined) : undefined;
    if (snap?.limitMessage) {
      await this.halt(turn, { state: 'paused', error: snap.limitMessage, resetAt: snap.resetAt });
      return false;
    }
    if (returns < MAX_RETURNS) {
      if (!(await this.commit(turn.id, { returns: returns + 1, returnedAt: this.host.now() }))) return false;
      await this.host.navigate(job.tabId!, job.chatUrl!);
      return true;
    }
    if (this.host.now() - turn.returnedAt! > RETURN_GRACE_MS) {
      await this.halt(turn, { state: 'needs_attention', error: `${PROVIDERS[turn.provider].name} does not open this chat. It may have been deleted, or never saved.` });
    }
    return false;
  }

  private async open(turn: Turn, job: Job, tabId: number, snap: Snapshot) {
    const provider = PROVIDERS[turn.provider];
    if (snap.captcha) return this.halt(turn, { state: 'needs_user', needs: 'captcha' });
    if (snap.login === 'required') return this.halt(turn, { state: 'needs_user', needs: 'login' });
    const late = this.host.now() - (turn.lastChangeAt ?? turn.updatedAt) > OPEN_TIMEOUT_MS;
    if (!snap.composer) {
      if (late) await this.halt(turn, { state: 'needs_attention', error: `${provider.name}: message box not found.` });
      return;
    }
    if (job.chatUrl) {
      // An existing chat fills in gradually. Wait for its history to settle before noting what is already there.
      const seen = `${snap.userCount}:${snap.replyCount}:${fingerprint(snap.replyMarkdown)}`;
      const empty = snap.userCount === 0 && snap.replyCount === 0;
      if (empty || seen !== turn.lastSignature) {
        if (late) await this.halt(turn, { state: 'needs_attention', error: 'The earlier chat did not load. It may have been deleted on the site.' });
        else await this.commit(turn.id, { lastSignature: seen });
        if (blank(snap, turn)) await this.look(turn, tabId);
        return;
      }
    }
    const good = (await this.db.meta.get(`model:${turn.provider}`))?.value as { name: string; at: number } | undefined;
    const config = await this.host.command<ConfigureResult>(tabId, {
      cmd: 'configure',
      request: {
        mode: turn.mode,
        modelOverride: turn.modelOverride,
        failedModels: turn.failedModels,
        lastGoodModel: good && this.host.now() - good.at < LAST_GOOD_MS ? good.name : undefined,
      },
    });
    if (!config.ok) return this.halt(turn, { state: 'failed', error: config.error ?? turn.error ?? 'Setup failed.' });

    const before = await this.host.command<Snapshot>(tabId, { cmd: 'snapshot' });
    const sending = await this.commit(turn.id, {
      state: 'sending', model: config.model, effort: config.effort, warnings: config.warnings, error: undefined,
      startedAt: this.host.now(), baseUserCount: before.userCount, baseReplyCount: before.replyCount,
      baseReply: fingerprint(before.replyMarkdown), baseLimit: before.limitMessage,
    });
    if (!sending) return;
    if (!(await this.deliver(sending, job, tabId, turn.text, { startedAt: undefined }, { research: turn.mode === 'research', command: config.command }))) return;
    // The chat address is recorded by the next tick, which first checks that the page shows our message.
    await this.commit(turn.id, { state: 'working', stableTicks: 0, lastSignature: undefined, lastChangeAt: this.host.now() });
  }

  private async work(turn: Turn, job: Job, tabId: number, snap: Snapshot) {
    const decision = step(turn, snap, this.host.now());
    switch (decision.kind) {
      case 'wait':
        await this.commit(turn.id, decision.patch);
        if (snap.reportClosed && !snap.generating) {
          if (!(await this.look(turn, tabId))) await this.halt(turn, { state: 'needs_attention', error: 'The report is ready, but it did not open. Open the tab, then press Check again.' });
          return;
        }
        // Give a slow site a moment first.
        if (blank(snap, turn) && this.host.now() - turn.startedAt! > 4000 && !(await this.look(turn, tabId))) {
          await this.halt(turn, { state: 'needs_user', needs: 'view' });
        } else await this.nudge(decision.patch.quietAt!, turn, job, tabId, snap);
        return;
      case 'approvePlan':
        await this.commit(turn.id, decision.patch);
        // Allow another attempt only if nothing was clicked.
        if (!(await this.host.command<ActionResult>(tabId, { cmd: 'approvePlan' })).ok) {
          await this.commit(turn.id, { planApproved: false });
        }
        return;
      case 'autoAnswer':
        await this.say(turn, tabId, snap, AUTO_ANSWER, turn.autoAnswers + 1);
        return;
      case 'retryModel':
        await this.nextModel(turn, job, decision.patch.error!);
        return;
      case 'halt':
        await this.halt(turn, decision.patch);
        return;
      case 'finish': {
        // Some sites leave parts out while hidden: DeepSeek showed one line of a three-line code block.
        const seen = snap.hidden ? await this.inView(tabId) : snap;
        if (seen?.generating) return void (await this.commit(turn.id, { ...decision.patch, state: 'working', markdown: undefined, stableTicks: 0, lastSignature: undefined }));
        const warnings = seen ? turn.warnings : [...turn.warnings, 'Its tab could not be shown, so code in the answer may be cut short'];
        await this.finish(turn, { ...decision.patch, ...(seen && { markdown: seen.replyMarkdown, sources: seen.sources }), warnings });
      }
    }
  }

  /** The answer as the page shows it in view, once it stops changing. Undefined when the tab cannot be shown. */
  private async inView(tabId: number): Promise<Snapshot | undefined> {
    let seen: Snapshot | undefined;
    let same = 0;
    await this.host.glance(tabId, async () => {
      const snap = await this.host.command<Snapshot>(tabId, { cmd: 'snapshot' }).catch(() => undefined);
      if (!snap || snap.hidden || !snap.replyMarkdown.trim()) return false;
      same = snap.replyMarkdown === seen?.replyMarkdown ? same + 1 : 0;
      seen = snap;
      return same >= 3;
    });
    return seen;
  }

  /** Revive a page that shows nothing new. */
  private async nudge(quietAt: number, turn: Turn, job: Job, tabId: number, snap: Snapshot) {
    const { stalls, sleeps } = PROVIDERS[turn.provider];
    const shown = snap.replyAfterUser && !!snap.replyMarkdown.trim();
    if (!stalls || (!snap.generating && shown)) return;
    // Research that has started can be quiet for a long time. Only research with nothing to show at all is stuck.
    if (turn.mode === 'research' && shown) return;
    const now = this.host.now();
    const nudges = turn.nudges ?? 0;
    const again = !sleeps && turn.mode === 'chat';
    if (now - quietAt < (again ? RELOAD_MS * Math.min(4, 2 ** nudges) : STALL_MS)) {
      // Show a sleeping tab for a moment, waiting twice as long before each next time.
      const last = Math.max(0, (turn.wokenAt ?? 0) - quietAt);
      if (!sleeps || !snap.hidden || now - quietAt < Math.max(WAKE_MS, last * 2)) return;
      if (await this.commit(turn.id, { wokenAt: now })) await this.inView(tabId);
      return;
    }
    if (nudges >= MAX_NUDGES) return this.halt(turn, { state: 'needs_attention', error: 'No progress on the page for a long time.' });
    if (!(await this.commit(turn.id, { nudges: nudges + 1, quietAt: now }))) return;
    // Elsewhere once only: the site may still be working on it. Again if our message is missing from the page.
    if (job.chatUrl && (again || !nudges || !showsPrompt(snap.userTexts, turn.text))) await this.host.navigate(tabId, job.chatUrl);
    if (!again) await this.inView(tabId);
  }

  /** Show the tab for a moment so the site draws the chat. False when that has been tried enough. */
  private async look(turn: Turn, tabId: number): Promise<boolean> {
    const glances = turn.glances ?? 0;
    if (glances >= MAX_GLANCES) return false;
    await this.commit(turn.id, { glances: glances + 1 });
    await this.draw(tabId);
    return true;
  }

  private draw(tabId: number) {
    return this.host.glance(tabId, async () => {
      const snap = await this.host.command<Snapshot>(tabId, { cmd: 'snapshot' }).catch(() => undefined);
      if (snap?.reportClosed) await this.host.command(tabId, { cmd: 'openReport' });
      return !!snap && !snap.reportClosed && snap.userCount + snap.replyCount > 0;
    });
  }

  private async say(turn: Turn, tabId: number, snap: Snapshot, text: string, autoAnswers: number): Promise<boolean> {
    const sending = await this.commit(turn.id, {
      state: 'sending', needs: undefined, autoAnswers, baseUserCount: snap.userCount, baseReplyCount: snap.replyCount,
      baseReply: fingerprint(snap.replyMarkdown),
    });
    if (!sending) return false;
    const job = (await this.db.jobs.get(turn.jobId))!;
    const { baseUserCount, baseReplyCount, baseReply } = turn;
    // If a captcha blocks it, the question is still open: forget this attempt so it is seen again.
    const undo = { autoAnswers: turn.autoAnswers, baseUserCount, baseReplyCount, baseReply, stableTicks: 0, lastSignature: undefined };
    if (!(await this.deliver(sending, job, tabId, text, undo))) return false;
    await this.commit(turn.id, { state: 'working', stableTicks: 0, lastSignature: undefined, lastChangeAt: this.host.now() });
    return true;
  }

  /**
   * Send once. A refusal with a visible reason is handled; anything unclear is left to the user,
   * because a slow site may still accept the message and resending would duplicate it.
   * `undo` restores the turn when a captcha or a limit stopped the message.
   */
  private async deliver(turn: Turn, job: Job, tabId: number, text: string, undo: Partial<Turn>, how: { research?: boolean; command?: boolean } = {}): Promise<boolean> {
    let result: ActionResult;
    try {
      result = await this.host.command<ActionResult>(tabId, { cmd: 'send', text, ...how });
    } catch {
      await this.halt(turn, { state: 'needs_attention', error: 'Could not tell whether the message was sent. Check the tab.' });
      return false;
    }
    if (result.ok) return true;
    const see = () => this.host.command<Snapshot>(tabId, { cmd: 'snapshot' }).catch(() => undefined);
    /** The page gives a reason of its own. A limit notice that was there all along is not one. */
    const explained = (snap?: Snapshot) => !!snap && (snap.captcha || !!snap.errorMessage || (!!snap.limitMessage && snap.limitMessage !== turn.baseLimit));
    let why = await see();
    if (result.held && !explained(why)) {
      let left = false;
      await this.host.glance(tabId, async () => {
        why = await see();
        left = !!why && !why.composerText;
        return left || explained(why);
      });
      if (left) return true;
      if (!explained(why)) {
        await this.halt(turn, { state: 'needs_user', needs: 'view' });
        return false;
      }
    }
    if (why?.captcha) await this.halt(turn, { state: 'needs_user', needs: 'captcha', ...undo });
    else if (why?.limitMessage && (!result.held || why.limitMessage !== turn.baseLimit)) await this.halt(turn, { state: 'paused', error: why.limitMessage, resetAt: why.resetAt, ...undo });
    else if (why?.errorMessage) await this.nextModel(turn, job, why.errorMessage);
    else await this.halt(turn, { state: 'needs_attention', error: result.error ?? 'The message was not accepted.' });
    return false;
  }

  /** A certain model failure: try the next one. A follow-up stays in its chat to keep context. */
  private async nextModel(turn: Turn, job: Job, error: string) {
    if (!turn.model || turn.failedModels.includes(turn.model)) return this.halt(turn, { state: 'failed', error });
    if (turn.n === 0) {
      const fresh = (await this.db.jobs.get(job.id))!;
      if (fresh.chatUrl) {
        await this.db.jobs.update(job.id, { pastChatUrls: [...fresh.pastChatUrls, fresh.chatUrl], chatUrl: undefined });
      }
      if (fresh.tabId !== undefined) await this.host.navigate(fresh.tabId, PROVIDERS[turn.provider].home);
    }
    await this.commit(turn.id, {
      state: 'opening', error, failedModels: [...turn.failedModels, turn.model], startedAt: undefined, baseUserCount: undefined, planApproved: false, autoAnswers: 0, glances: 0, returns: 0, nudges: 0,
      stableTicks: 0, lastSignature: undefined, lastChangeAt: this.host.now(),
    });
  }

  private async halt(turn: Turn, patch: Partial<Turn>) {
    const next = await this.commit(turn.id, patch);
    if (!next || (turn.state === next.state && turn.needs === next.needs)) return;
    const name = PROVIDERS[turn.provider].name;
    const message =
      next.needs === 'captcha' ? 'Solve the captcha to continue.'
      : next.needs === 'login' ? 'Sign in to continue.'
      : next.needs === 'view' ? 'Open its tab for a moment. It only sends while in view.'
      : next.needs === 'question' ? 'It has a question for you.'
      : next.state === 'paused' ? `Limit reached.${next.resetAt ? ` Resets ${next.resetAt}.` : ''}`
      : (next.error ?? 'Needs your attention.');
    this.host.notify(name, message);
  }

  private async finish(turn: Turn, patch: Partial<Turn>) {
    const done = await this.commit(turn.id, { ...patch, state: 'done', finishedAt: this.host.now() });
    if (!done) return;
    // Remember what worked only after better models failed, and for a day. Otherwise a new model is used as soon as it appears.
    if (done.model && done.failedModels.length && !done.modelOverride) {
      await this.db.meta.put({ key: `model:${done.provider}`, value: { name: done.model, at: this.host.now() } });
    }
    const run = (await this.db.runs.get(done.runId))!;
    this.host.notify(PROVIDERS[done.provider].name, `Report ready: ${run.title}`);
  }
}
