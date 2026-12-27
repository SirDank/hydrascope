import { describe, expect, it } from 'vitest';
import { estimate } from '../../src/core/eta';
import { reportDocument, reportName, runFolder, slug } from '../../src/core/files';
import { SILENCE_MS, STABLE_TICKS, step } from '../../src/core/machine';
import { fingerprint } from '../../src/core/match';
import { rankModels } from '../../src/core/models';
import { buildPrompt } from '../../src/core/prompt';
import type { Snapshot, Turn } from '../../src/types';
import { snap } from './helpers';


const turn = (over: Partial<Turn> = {}): Turn => ({
  id: 't', jobId: 'j', runId: 'r', provider: 'gemini', n: 0, text: 'the sent prompt', mode: 'research', state: 'working',
  createdAt: 0, updatedAt: 0, failedModels: [], autoAnswers: 0, warnings: [], stableTicks: 0, ...over,
});
/** Feed the same snapshot until the decision is no longer "wait". */
function settle(t: Turn, s: Snapshot, ticks = 40) {
  let d = step(t, s, 0);
  for (let i = 1; i < ticks && d.kind === 'wait'; i++) {
    t = { ...t, ...d.patch };
    d = step(t, s, i * 2000);
  }
  return d;
}

describe('prompt', () => {
  const opts = { guidelines: 'G', researchAddition: 'R', include: true };
  it('names a new chat after the task', () => {
    const chat = { ...opts, mode: 'chat' as const };
    expect(buildPrompt('Pick a "db"\nmore', { ...chat, title: 'Pick a "db"' })).toBe('Hydrascope: Pick a "db"\nmore\n\nG\n\nName this chat "Hydrascope: Pick a \'db\'". Leave that name out of your answer.');
    expect(buildPrompt('Long first line', { ...chat, title: 'Long...' })).toMatch(/^Hydrascope: Long\.\.\.\n\nLong first line\n\nG/);
  });
  it('adds the research addition to research turns only', () => {
    expect(buildPrompt(' task ', { ...opts, mode: 'research' })).toBe('task\n\nG\n\nR');
    expect(buildPrompt('task', { ...opts, mode: 'chat' })).toBe('task\n\nG');
    expect(buildPrompt('task', { ...opts, mode: 'research', include: false })).toBe('task');
  });
});

describe('models', () => {
  const pick = (names: string[], opts = {}) => rankModels(names.map((name) => ({ name })), opts);
  it('ranks by size, then by version', () => {
    expect(pick(['GLM-5.3-Flash', 'GLM-5.3', 'GLM-5.10', 'GLM-5.4'])).toEqual(['GLM-5.10', 'GLM-5.4', 'GLM-5.3', 'GLM-5.3-Flash']);
    expect(pick(['Auto', 'GPT-7 mini', 'GPT-6 Pro', 'GPT-4 Pro (legacy)'])).toEqual(['GPT-6 Pro', 'Auto', 'GPT-7 mini', 'GPT-4 Pro (legacy)']);
  });
  it('honours override and last good, and drops failed', () => {
    expect(pick(['A Pro', 'Mystery'], { override: 'mystery' })[0]).toBe('Mystery');
    expect(pick(['GPT-5 Pro', 'GPT-5'], { override: 'gpt-5' })[0]).toBe('GPT-5');
    expect(pick(['B Flash', 'A Pro', 'C'], { lastGood: 'flash' })[0]).toBe('B Flash');
    expect(pick(['B Flash', 'A Pro', 'C'], { lastGood: 'flash', failed: ['B Flash'] })).toEqual(['A Pro', 'C']);
  });
});

describe('files', () => {
  it('makes hostile titles safe', () => {
    expect(slug('../../etc/passwd')).toBe('etc-passwd');
    expect(slug('🔥🔥')).toBe('research');
    expect(slug('a'.repeat(300))).toHaveLength(48);
    expect(runFolder({ id: 'abcdef', title: 'Auth / Options?', createdAt: new Date(2026, 11, 23).getTime() })).toBe(
      '2026-12-23-auth-options-abcd',
    );
    expect(reportName('gemini', 0)).toBe('gemini.md');
    expect(reportName('gemini', 2)).toBe('gemini-followup-2.md');
  });
  it('writes front matter and sources', () => {
    const doc = reportDocument(turn({ markdown: 'Body', model: 'a"b', sources: [{ title: 'S[1]', url: 'https://s/a b' }] }), 'https://c');
    expect(doc).toContain('model: "a\\"b"');
    expect(doc).toContain('- [S1](<https://s/a%20b>)');
  });
});

describe('eta', () => {
  it('needs history', () => {
    expect(estimate([], 5)).toBeUndefined();
    expect(estimate([10, 30, 20], 10)).toEqual({ progress: 0.5, remainingMs: 10 });
  });
});

describe('step', () => {
  it('finishes only after the reply is stable', () => {
    expect(step(turn(), snap(), 0).kind).toBe('wait');
    const d = settle(turn(), snap());
    expect(d.kind).toBe('finish');
    expect(d.patch.markdown).toContain('# Report');
    expect(d.patch.stableTicks).toBe(STABLE_TICKS.research);
  });
  it('does not finish while generating, or on an old reply', () => {
    expect(settle(turn(), snap({ generating: true })).kind).toBe('wait');
    expect(settle(turn({ baseReplyCount: 1, baseUserCount: 1 }), snap()).kind).toBe('wait');
  });
  it('resets when a paused stream resumes', () => {
    let t = turn();
    for (let i = 0; i < 8; i++) t = { ...t, ...step(t, snap(), i).patch };
    expect(step(t, snap({ replyMarkdown: '# Report\n\nMore text.' }), 9).patch.stableTicks).toBe(0);
  });
  it('does not save an acknowledgement as a research report', () => {
    const ack = snap({ replyMarkdown: 'I will start researching this now.' });
    expect(settle(turn(), ack).kind).toBe('wait');
    expect(settle(turn({ mode: 'chat' }), ack).kind).toBe('finish');
  });
  it('ignores replies that are old or answer an earlier message', () => {
    expect(settle(turn(), snap({ replyAfterUser: false })).kind).toBe('wait');
    expect(settle(turn({ baseReply: fingerprint(snap().replyMarkdown) }), snap()).kind).toBe('wait');
    // A long chat keeps the counts flat; our message on the page proves the send landed.
    const flat = snap({ userTexts: ['thesentprompt'] });
    expect(settle(turn({ baseReplyCount: 1, baseUserCount: 1 }), flat).kind).toBe('finish');
  });
  it('does not retry when an answer arrived beside an error notice', () => {
    expect(settle(turn(), snap({ errorMessage: 'network error' })).kind).toBe('finish');
  });
  it('answers questions twice, then asks the user', () => {
    const q = snap({ replyMarkdown: 'Which region do you mean?' });
    expect(settle(turn(), q).kind).toBe('autoAnswer');
    expect(settle(turn({ autoAnswers: 2 }), q).patch.needs).toBe('question');
    expect(settle(turn({ mode: 'chat' }), q).kind).toBe('finish');
  });
  it('handles captcha, login, limit, error, plan and silence', () => {
    expect(step(turn(), snap({ captcha: true }), 0).patch.needs).toBe('captcha');
    expect(step(turn(), snap({ login: 'required' }), 0).patch.needs).toBe('login');
    expect(settle(turn(), snap({ replyMarkdown: '', limitMessage: 'limit reached' })).patch.state).toBe('paused');
    expect(settle(turn(), snap({ limitMessage: 'limit reached' })).kind).toBe('finish');
    expect(settle(turn(), snap({ replyMarkdown: '', errorMessage: 'model unavailable' })).kind).toBe('retryModel');
    expect(step(turn(), snap({ plan: true }), 0).kind).toBe('approvePlan');
    expect(settle(turn({ planApproved: true }), snap({ plan: true })).kind).toBe('finish');
    expect(step(turn({ mode: 'chat' }), snap({ plan: true }), 0).kind).toBe('wait');
    const old = snap({ replyMarkdown: '', limitMessage: 'quota used up' });
    expect(settle(turn({ baseLimit: 'quota used up' }), old, 20).kind).toBe('wait');
    expect(step({ ...turn({ baseLimit: 'quota used up' }), ...step(turn(), old, 0).patch }, old, SILENCE_MS.research + 1).patch.state).toBe('paused');
    const quiet = snap({ replyCount: 0, replyMarkdown: '' });
    const first = { ...turn(), ...step(turn(), quiet, 0).patch };
    expect(step(first, quiet, SILENCE_MS.research + 1).patch.state).toBe('needs_attention');
  });
});
