import { Plus, Settings as Cog } from 'lucide-react';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { browser } from 'wxt/browser';
import { defaultSettings, getSettings, saveSettings } from '../../src/core/db';
import { isoDate } from '../../src/core/files';
import { MATCHES } from '../../src/providers/matches';
import { Composer } from './Composer';
import { Modal } from './Modal';
import { RunView } from './RunView';
import { SettingsView } from './Settings';
import { db, latestTurns, tone, useLive } from './shared';

type View = { name: 'new' } | { name: 'settings' } | { name: 'run'; id: string };

const readView = (): View => {
  const hash = location.hash.slice(1);
  if (hash === 'settings') return { name: 'settings' };
  return hash.startsWith('run/') ? { name: 'run', id: hash.slice(4) } : { name: 'new' };
};

const STATUS = { good: 'done', busy: 'running', warn: 'needs you', bad: 'failed' } as const;

function day(at: number) {
  const date = isoDate(at);
  if (date === isoDate(Date.now())) return 'Today';
  if (date === isoDate(Date.now() - 86_400_000)) return 'Yesterday';
  return date;
}

export function App() {
  const [view, setView] = useState(readView);
  const [search, setSearch] = useState('');
  const [granted, setGranted] = useState(true);
  const settings = useLive(() => getSettings(db));
  const runs = useLive(() => db.runs.orderBy('createdAt').reverse().toArray());
  const turns = useLive(() => db.turns.toArray());

  useEffect(() => {
    const onHash = () => {
      const show = () => flushSync(() => setView(readView()));
      if (!document.startViewTransition || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return show();
      // The panel of sites turns into the panel of the run. A run is read from the database first, so give it a moment.
      const change = document.startViewTransition(async () => {
        show();
        for (let i = 0; i < 12 && !document.querySelector('main > section, main > article'); i++) await new Promise((r) => setTimeout(r, 25));
      });
      // Skipped when another change follows at once.
      change.ready.catch(() => {});
      change.finished.catch(() => {});
    };
    addEventListener('hashchange', onHash);
    void browser.permissions.contains({ origins: MATCHES }).then(setGranted);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  if (!settings || !runs || !turns) return null;

  const allow = async () => setGranted(await browser.permissions.request({ origins: MATCHES }));
  const wanted = search.trim().toLowerCase();
  const shown = runs.filter(
    (r) =>
      !wanted ||
      r.prompt.toLowerCase().includes(wanted) ||
      turns.some((t) => t.runId === r.id && t.markdown?.toLowerCase().includes(wanted)),
  );

  return (
    <div className="shell">
      <nav aria-label="Library">
        <a className="brand" href="#new">
          <img src="/icon/96.png" alt="" width="28" height="28" />
          Hydrascope
        </a>
        <a className="button primary" href="#new"><Plus size={16} strokeWidth={2} />New research</a>
        {runs.length > 0 && (
          <input type="search" placeholder="Search reports" aria-label="Search reports" value={search} onChange={(e) => setSearch(e.target.value)} />
        )}
        <ul className="library">
          {shown.map((run, i) => {
            const latest = latestTurns(turns.filter((t) => t.runId === run.id));
            const state = latest.some((t) => tone(t.state) === 'warn') ? 'warn'
              : latest.some((t) => ['busy', 'idle'].includes(tone(t.state)) && t.state !== 'cancelled') ? 'busy'
              : latest.some((t) => t.state === 'done') ? 'good' : 'bad';
            return (
              <li key={run.id}>
                {(i === 0 || day(shown[i - 1]!.createdAt) !== day(run.createdAt)) && <h2>{day(run.createdAt)}</h2>}
                <a href={`#run/${run.id}`} aria-current={view.name === 'run' && view.id === run.id ? 'page' : undefined}>
                  <span className={`dot ${state}`} aria-hidden="true" />
                  <span className="title">{run.title}</span>
                  <span className="sr">, {STATUS[state]}</span>
                </a>
              </li>
            );
          })}
        </ul>
        <a className="settings-link" href="#settings" aria-current={view.name === 'settings' ? 'page' : undefined}><Cog size={16} strokeWidth={1.5} />Settings</a>
      </nav>
      <main>
        {!granted && (
          <div className="notice warn" role="alert">
            Hydrascope needs access to the AI sites before it can send anything.
            <button onClick={allow}>Allow access</button>
          </div>
        )}
        {view.name === 'new' && <Composer settings={settings} />}
        {view.name === 'settings' && <SettingsView settings={settings} />}
        {view.name === 'run' && <RunView key={view.id} runId={view.id} />}
      </main>
      {!settings.acceptedRisk && (
        <Modal labelledBy="first-title">
            <h1 id="first-title">Before you start</h1>
            <p>
              Hydrascope types into AI sites for you, using the accounts you are signed in to. Most of these sites restrict
              automated use in their terms, so an account could be limited or closed.
            </p>
            <p>Set the sites to English, and sign in to the ones you want to use.</p>
            <button
              className="primary"
              data-autofocus
              onClick={async () => {
                await allow().catch(() => {});
                await saveSettings(db, { ...defaultSettings(), ...settings, acceptedRisk: true });
              }}
            >
              I understand, continue
            </button>
        </Modal>
      )}
    </div>
  );
}
