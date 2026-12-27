import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type { Api, ApiResponse } from '../../src/core/api';
import { Database } from '../../src/core/db';
import type { Turn, TurnState } from '../../src/types';

export const db = new Database();

export function useLive<T>(query: () => Promise<T>, deps: unknown[] = []): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    const subscription = liveQuery(query).subscribe({ next: setValue });
    return () => subscription.unsubscribe();
  }, deps);
  return value;
}

/** Every command goes to the background, which owns all changes. */
export const api = new Proxy({} as Api, {
  get: (_t, method: string) => async (...args: unknown[]) => {
    const response = (await browser.runtime.sendMessage({ type: 'api', method, args })) as ApiResponse;
    if (!response?.ok) throw new Error(response?.error ?? 'The extension did not respond. Reload this page.');
    return response.value;
  },
});

const LABELS: Record<TurnState, string> = {
  queued: 'Waiting its turn',
  opening: 'Opening',
  sending: 'Sending',
  working: 'Researching',
  needs_user: 'Needs you',
  paused: 'Limit reached',
  needs_attention: 'Check the tab',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export function stateLabel(turn: Turn): string {
  if (turn.state === 'needs_user') {
    return turn.needs === 'captcha' ? 'Solve the captcha' : turn.needs === 'login' ? 'Sign in' : turn.needs === 'view' ? 'Open the tab to send' : 'Has a question';
  }
  if (turn.state === 'working' && turn.mode === 'chat') return 'Answering';
  return LABELS[turn.state];
}

export const tone = (state: TurnState) =>
  state === 'done' ? 'good'
  : state === 'failed' ? 'bad'
  : ['needs_user', 'paused', 'needs_attention'].includes(state) ? 'warn'
  : state === 'cancelled' || state === 'queued' ? 'idle'
  : 'busy';

/** One readable line from Markdown, for the live preview. */
export const plain = (markdown: string) =>
  markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '')
    .replace(/[#*`|>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const latestTurns = (turns: Turn[]) => {
  const byJob = new Map<string, Turn>();
  for (const t of turns) if (!byJob.has(t.jobId) || byJob.get(t.jobId)!.n < t.n) byJob.set(t.jobId, t);
  return [...byJob.values()];
};
