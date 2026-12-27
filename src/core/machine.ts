import type { Snapshot, Turn } from '../types';
import { fingerprint, showsPrompt } from './match';

/** How long a reply must stay unchanged, with no stop button, before it counts as finished. */
export const STABLE_TICKS = { chat: 4, research: 12 } as const;
export const SILENCE_MS = { chat: 5 * 60_000, research: 20 * 60_000 } as const;
export const MAX_AUTO_ANSWERS = 2;
/** A research "report" shorter than this, with no heading, is an acknowledgement, not the answer. */
export const MIN_REPORT_CHARS = 1200;

export type Decision =
  | { kind: 'wait'; patch: Partial<Turn> }
  | { kind: 'approvePlan'; patch: Partial<Turn> }
  | { kind: 'autoAnswer'; patch: Partial<Turn> }
  | { kind: 'retryModel'; patch: Partial<Turn> }
  | { kind: 'finish'; patch: Partial<Turn> }
  | { kind: 'halt'; patch: Partial<Turn> };

function looksLikeQuestion(markdown: string): boolean {
  const text = markdown.trim();
  return text.length < 1500 && !/^#{1,3} /m.test(text) && /\?\s*(\n|$)/.test(text);
}

/** Decide what a working (or captcha-blocked) turn does next. Pure: no clock, no I/O. */
export function step(turn: Turn, snap: Snapshot, now: number): Decision {
  const halt = (patch: Partial<Turn>): Decision => ({ kind: 'halt', patch });

  if (snap.captcha) return halt({ state: 'needs_user', needs: 'captcha' });
  if (snap.login === 'required') return halt({ state: 'needs_user', needs: 'login' });

  // New means: below our message, different from what was there before, and something shows our send landed.
  // (Counts alone fail on long chats that only keep the visible messages in the page.)
  const hasNewReply =
    snap.replyMarkdown.trim().length > 0 &&
    snap.replyAfterUser &&
    fingerprint(snap.replyMarkdown) !== turn.baseReply &&
    (snap.replyCount > (turn.baseReplyCount ?? 0) ||
      snap.userCount > (turn.baseUserCount ?? 0) ||
      showsPrompt(snap.userTexts, turn.text));

  const reply = hasNewReply ? snap.replyMarkdown : '';
  const signature = `${snap.replyCount}:${reply.length}:${reply.slice(-80)}:${snap.generating && `working${snap.drawn ?? ''}`}:${snap.plan}`;
  const changed = signature !== turn.lastSignature;
  const stableTicks = changed ? 0 : turn.stableTicks + 1;
  const lastChangeAt = changed || snap.generating ? now : (turn.lastChangeAt ?? now);
  const patch: Partial<Turn> = {
    state: 'working',
    needs: undefined,
    lastSignature: signature,
    stableTicks,
    lastChangeAt,
    quietAt: changed ? now : (turn.quietAt ?? now),
    partial: reply.slice(-400) || turn.partial,
    quota: snap.quota ?? turn.quota,
  };

  // Notices must persist for a moment: a previous turn's can still be on screen just after sending.
  const settled = !snap.generating && stableTicks >= 2;
  // A limit notice next to a finished answer is only a warning about the next request.
  // One that was there before we sent did not stop the send, such as Kimi's banner about its paid models.
  if (snap.limitMessage && snap.limitMessage !== turn.baseLimit && !hasNewReply && settled) {
    return halt({ ...patch, state: 'paused', error: snap.limitMessage, resetAt: snap.resetAt });
  }
  if (snap.errorMessage && !hasNewReply && settled) return { kind: 'retryModel', patch: { error: snap.errorMessage } };

  // Once per turn: a button that stays on screen must not start research again.
  if (snap.plan && turn.mode === 'research' && !turn.planApproved) return { kind: 'approvePlan', patch: { ...patch, stableTicks: 0, planApproved: true, baseReply: fingerprint(snap.replyMarkdown) } };
  if (snap.generating) return { kind: 'wait', patch: { ...patch, stableTicks: 0 } };

  if (reply && stableTicks >= STABLE_TICKS[turn.mode]) {
    if (turn.mode === 'research' && looksLikeQuestion(reply)) {
      return turn.autoAnswers < MAX_AUTO_ANSWERS
        ? { kind: 'autoAnswer', patch }
        : halt({ ...patch, state: 'needs_user', needs: 'question' });
    }
    if (turn.mode === 'chat' || reply.length >= MIN_REPORT_CHARS || /^#{1,4} /m.test(reply)) {
      return { kind: 'finish', patch: { ...patch, markdown: reply, sources: snap.sources, error: undefined } };
    }
  }

  if (now - lastChangeAt > SILENCE_MS[turn.mode]) {
    if (snap.limitMessage && !hasNewReply) return halt({ ...patch, state: 'paused', error: snap.limitMessage, resetAt: snap.resetAt });
    return halt({ ...patch, state: 'needs_attention', error: 'No progress on the page for a long time.' });
  }
  return { kind: 'wait', patch };
}
