import { useState } from 'react';
import { strToU8, zipSync } from 'fflate';
import { saveSettings } from '../../src/core/db';
import { DEFAULT_GUIDELINES, DEFAULT_RESEARCH_ADDITION } from '../../src/core/prompt';
import { PROVIDERS, PROVIDER_IDS } from '../../src/providers/config';
import type { ProviderId, Settings } from '../../src/types';
import { Platform } from './Platform';
import { saveFile } from './save';
import { api, db } from './shared';

export function SettingsView({ settings }: { settings: Settings }) {
  const [message, setMessage] = useState('');
  const [checking, setChecking] = useState(false);
  const check = async (ids: ProviderId[]) => {
    setChecking(true);
    const files: Record<string, Uint8Array> = {};
    for (const id of ids) {
      setMessage(`Checking ${PROVIDERS[id].name}...`);
      const result = await api.probe(id).catch((e: Error) => ({ error: e.message }));
      files[`${id}.json`] = strToU8(JSON.stringify(result, null, 2));
    }
    saveFile('hydrascope-page-check.zip', zipSync(files) as Uint8Array<ArrayBuffer>, 'application/zip');
    setMessage('Downloaded hydrascope-page-check.zip');
    setChecking(false);
  };
  return (
    <section className="settings">
      <h1>Settings</h1>
      <div className="panel models">
        <h2>Models</h2>
        <p className="muted">Hydrascope picks the best model your account can use on each site, including new ones. To force one, type part of its name.</p>
        {PROVIDER_IDS.map((id) => (
          <label className="row" key={id}>
            <Platform id={id} />
            <input
              placeholder="Automatic"
              defaultValue={settings.modelOverrides[id] ?? ''}
              onBlur={(e) => {
                const value = e.target.value.trim() || undefined;
                void saveSettings(db, (s) => ({ modelOverrides: { ...s.modelOverrides, [id]: value } }));
              }}
            />
          </label>
        ))}
      </div>
      <div className="panel">
        <h2>Guidelines</h2>
        <p className="muted">Added to your prompts. Edit them below the prompt box.</p>
        <button onClick={() => saveSettings(db, { guidelines: DEFAULT_GUIDELINES, researchAddition: DEFAULT_RESEARCH_ADDITION })}>
          Restore default guidelines
        </button>
      </div>
      <div className="panel">
        <h2>Troubleshooting</h2>
        <p className="muted">
          If a site stops working, run a page check. It opens each site, opens its menus, types a test word and removes it
          without sending, then downloads a zip describing the buttons and boxes, without your chats. To check how answers
          are read too, first open any existing chat on each site in another tab.
        </p>
        <div className="actions">
          <button disabled={checking} onClick={() => void check(PROVIDER_IDS)}>Check all sites</button>
          {PROVIDER_IDS.map((id) => (
            <button key={id} disabled={checking} aria-label={`Check ${PROVIDERS[id].name}`} onClick={() => void check([id])}><Platform id={id} size={16} /></button>
          ))}
        </div>
        {message && <p className="notice" role="status">{message}</p>}
      </div>
    </section>
  );
}
