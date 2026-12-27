import { useEffect, useState, type CSSProperties } from 'react';
import { ExternalLink } from 'lucide-react';
import { estimate, formatDuration } from '../../src/core/eta';
import { PROVIDERS } from '../../src/providers/config';
import type { Turn } from '../../src/types';
import { Beam } from './Beam';
import { Platform } from './Platform';
import { api, plain, stateLabel, tone } from './shared';

const ROW = 92;

/** 0:07, 12:40, 1:02:03 */
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};

function progressOf(turn: Turn, history: Turn[], now: number) {
  if (turn.state === 'done') return { progress: 1, note: '' };
  if (!turn.startedAt || tone(turn.state) !== 'busy') return { progress: turn.startedAt ? 0.5 : 0.04, note: '' };
  const past = history
    .filter((t) => t.provider === turn.provider && t.mode === turn.mode && t.state === 'done' && t.startedAt && t.finishedAt)
    .map((t) => t.finishedAt! - t.startedAt!);
  const guess = estimate(past, now - turn.startedAt);
  if (!guess) return { progress: 0.3, note: '' };
  return { progress: Math.max(0.08, guess.progress), note: guess.remainingMs > 0 ? `About ${formatDuration(guess.remainingMs)} left` : 'Taking longer than usual' };
}

function Actions({ turn }: { turn: Turn }) {
  const run = (action: () => Promise<unknown>) => () => void action().catch((e) => alert((e as Error).message));
  const [reply, setReply] = useState('');
  const open = <button onClick={run(() => api.focus(turn.id))}><ExternalLink size={15} strokeWidth={1.5} />Open tab</button>;
  const retry = <button onClick={run(() => api.retry(turn.id))}>Send again</button>;
  const cancel = <button className="quiet" onClick={run(() => api.cancel(turn.id))}>Cancel</button>;
  const asChat = turn.mode === 'research' && <button onClick={run(() => api.runAsChat(turn.id))}>Run as chat</button>;
  const save = !!turn.partial && <button onClick={run(() => api.saveAnswer(turn.id))}>Save this answer</button>;
  switch (turn.state) {
    case 'done':
      return open;
    case 'paused':
      return <>{<button onClick={run(() => api.resume(turn.id))}>Resume</button>}{asChat}{cancel}</>;
    case 'needs_attention':
      return <>{open}{save}<button onClick={run(() => api.recheck(turn.id))}>Check again</button>{retry}{cancel}</>;
    case 'failed':
      return <>{open}{retry}{asChat}</>;
    case 'cancelled':
      return retry;
    case 'needs_user':
      return turn.needs === 'question' ? (
        <form onSubmit={(e) => { e.preventDefault(); run(() => api.answer(turn.id, reply).then(() => setReply('')))(); }}>
          <input aria-label="Your answer" placeholder="Your answer" value={reply} onChange={(e) => setReply(e.target.value)} />
          <button type="submit">Reply</button>
          {open}
          {cancel}
        </form>
      ) : (
        <>{open}{cancel}</>
      );
    case 'working':
      return <>{save}{open}{cancel}</>;
    default:
      return <>{turn.state !== 'queued' && open}{cancel}</>;
  }
}

/** One prompt branching into a strand per provider; each strand fills as that provider advances. */
export function Strands({ turns, history }: { turns: Turn[]; history: Turn[] }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const rows = turns.map((turn) => {
    const said = turn.error ?? (turn.state === 'done' ? turn.markdown?.slice(0, 300) : turn.partial);
    // With nothing to show yet, the first warning takes the main line and is not repeated below it.
    return { turn, said: plain(said ?? turn.warnings[0] ?? ''), warnings: said === undefined ? turn.warnings.slice(1) : turn.warnings, ...progressOf(turn, history, now) };
  });

  return (
    <Beam className="strands" row={ROW} rays={rows.map(({ turn, progress }) => ({ id: turn.provider, progress, tone: tone(turn.state) }))}>
      {rows.map(({ turn, said, warnings, progress, note }, i) => (
        <li key={turn.id} className={tone(turn.state)} data-p={turn.provider} style={{ height: ROW, '--i': i } as CSSProperties}>
          <div className="who">
            <span className="name">
              <Platform id={turn.provider} />
            </span>
            <span className="state">{stateLabel(turn)}</span>
            <progress max={1} value={progress} aria-label={`${PROVIDERS[turn.provider].name} progress`} />
          </div>
          <div className="what">
            <p className={`latest ${turn.error ? 'full' : ''}`} title={turn.error}>{said}</p>
            <p className="muted" title={turn.warnings.join(' ') || undefined}>
              {[note, turn.model, turn.effort && `${turn.effort} thinking`, turn.quota, turn.resetAt && `resets ${turn.resetAt}`, ...warnings.map((w) => w.replace(/\.$/, ''))]
                .filter(Boolean)
                .join(', ')}
            </p>
          </div>
          <span className="clock" title={turn.finishedAt ? 'Time taken' : 'Time so far'}>
            {turn.startedAt && (turn.finishedAt || tone(turn.state) === 'busy') ? clock((turn.finishedAt ?? now) - turn.startedAt) : ''}
          </span>
          <div className="acts">
            <Actions turn={turn} />
          </div>
        </li>
      ))}
    </Beam>
  );
}
