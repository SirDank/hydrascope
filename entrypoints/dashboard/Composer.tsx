import { useEffect, useState, type CSSProperties } from 'react';
import { saveSettings } from '../../src/core/db';
import { PROVIDERS, PROVIDER_IDS } from '../../src/providers/config';
import type { Mode, ProviderId, Settings } from '../../src/types';
import { Beam } from './Beam';
import { Platform } from './Platform';
import { api, db } from './shared';

/** Rows as tall as the window allows, so the panel fills it. Side by side only: stacked, they stay compact. */
const rowHeight = () => (innerWidth > 1180 ? Math.round(Math.min(104, Math.max(56, (innerHeight - 316) / PROVIDER_IDS.length))) : 56);

function useRowHeight() {
  const [row, setRow] = useState(rowHeight);
  useEffect(() => {
    const update = () => setRow(rowHeight());
    addEventListener('resize', update);
    return () => removeEventListener('resize', update);
  }, []);
  return row;
}

export function Composer({ settings }: { settings: Settings }) {
  const row = useRowHeight();
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const chosen = PROVIDER_IDS.filter((id) => settings.enabled[id]);
  const [signIns, setSignIns] = useState<Partial<Record<ProviderId, string>>>({});

  const checkSignIns = () =>
    chosen.forEach(async (id) => {
      setSignIns((s) => ({ ...s, [id]: 'checking' }));
      const result = await api.checkSignIn(id).catch(() => 'unknown');
      setSignIns((s) => ({ ...s, [id]: result }));
    });

  const toggle = (id: ProviderId) => saveSettings(db, (s) => ({ enabled: { ...s.enabled, [id]: !s.enabled[id] } }));
  const setMode = (id: ProviderId, mode: Mode) => saveSettings(db, (s) => ({ modes: { ...s.modes, [id]: mode } }));

  const start = async () => {
    setError('');
    setSending(true);
    try {
      location.hash = `run/${await api.startRun({ prompt, providers: chosen })}`;
    } catch (e) {
      setError((e as Error).message);
      setSending(false);
    }
  };

  return (
    <section className={`composer ${sending ? 'sending' : ''}`}>
      <h1>What do you want to research?</h1>
      <div className="launch">
        <textarea
          autoFocus
          rows={7}
          aria-label="Research task"
          placeholder={"Paste a deep research prompt here.\n\nNo prompt yet? Open any AI chat and brainstorm your project with it. Have it ask you questions, and answer them. Then ask it to write a deep research prompt from everything you discussed."}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && prompt.trim() && chosen.length && !sending) void start();
          }}
        />
        <fieldset>
          <legend className="sr">Send to</legend>
          <Beam row={row} rays={PROVIDER_IDS.map((id) => ({ id, progress: settings.enabled[id] ? 1 : 0, tone: sending && settings.enabled[id] ? 'busy' : undefined }))}>
            {PROVIDER_IDS.map((id) => (
              <li className={`provider ${settings.enabled[id] ? 'on' : ''}`} data-p={id} style={{ height: row, '--i': PROVIDER_IDS.indexOf(id) } as CSSProperties} key={id}>
                <label>
                  <input type="checkbox" checked={settings.enabled[id]} onChange={() => toggle(id)} />
                  <span className="name">
                    <Platform id={id} />
                  </span>
                  {signIns[id] && <span className={`signin ${signIns[id] === 'signed in' ? 'good' : ''}`}>{signIns[id]}</span>}
                </label>
                {PROVIDERS[id].research ? (
                  <select aria-label={`${PROVIDERS[id].name} mode`} value={settings.modes[id]} disabled={!settings.enabled[id]} onChange={(e) => setMode(id, e.target.value as Mode)}>
                    <option value="research">Deep research</option>
                    <option value="chat">Chat</option>
                  </select>
                ) : (
                  <span className="muted">Chat with search</span>
                )}
              </li>
            ))}
          </Beam>
        </fieldset>
      </div>
      <div className="actions">
        <button className="primary" disabled={!prompt.trim() || !chosen.length || sending} onClick={start}>
          Start research
        </button>
        <span className="muted">{chosen.length} of {PROVIDER_IDS.length} selected</span>
        <button className="quiet check" disabled={!chosen.length} onClick={checkSignIns}>
          Check sign-ins (uses no quota)
        </button>
      </div>
      {error && <p className="notice bad" role="alert">{error}</p>}
      <details>
        <summary>Guidelines added to every prompt</summary>
        <textarea
          rows={5}
          aria-label="Guidelines"
          defaultValue={settings.guidelines}
          onBlur={(e) => saveSettings(db, { guidelines: e.target.value })}
        />
        <label>
          Also added for deep research
          <textarea rows={2} defaultValue={settings.researchAddition} onBlur={(e) => saveSettings(db, { researchAddition: e.target.value })} />
        </label>
      </details>
    </section>
  );
}
