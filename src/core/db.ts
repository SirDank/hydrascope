import Dexie, { type Table } from 'dexie';
import { PROVIDERS, PROVIDER_IDS } from '../providers/config';
import type { Job, Mode, ProviderId, Run, Settings, Turn } from '../types';
import { DEFAULT_GUIDELINES, DEFAULT_RESEARCH_ADDITION, OLD_GUIDELINES, OLD_RESEARCH_ADDITION } from './prompt';

export class Database extends Dexie {
  runs!: Table<Run, string>;
  jobs!: Table<Job, string>;
  turns!: Table<Turn, string>;
  meta!: Table<{ key: string; value: unknown }, string>;

  constructor(name = 'hydrascope') {
    super(name);
    this.version(1).stores({ runs: 'id,createdAt', jobs: 'id,runId', turns: 'id,runId,jobId,state', meta: 'key' });
  }
}

const perProvider = <T>(value: (id: ProviderId) => T) =>
  Object.fromEntries(PROVIDER_IDS.map((id) => [id, value(id)])) as Record<ProviderId, T>;

export const defaultSettings = (): Settings => ({
  guidelines: DEFAULT_GUIDELINES,
  researchAddition: DEFAULT_RESEARCH_ADDITION,
  enabled: perProvider(() => true),
  modes: perProvider((id) => PROVIDERS[id].defaultMode),
  modelOverrides: {},
  acceptedRisk: false,
});

const isMode = (mode: unknown): mode is Mode => mode === 'research' || mode === 'chat';

export async function getSettings(db: Database): Promise<Settings> {
  const saved = (await db.meta.get('settings'))?.value as Partial<Settings> | undefined;
  const defaults = defaultSettings();
  // Settings saved before a site was added do not know it.
  const settings = { ...defaults, ...saved, enabled: { ...defaults.enabled, ...saved?.enabled } };
  // A turn with any other mode could never finish, and the menu would still show a valid one.
  settings.modes = perProvider((id) => (isMode(settings.modes[id]) ? settings.modes[id] : PROVIDERS[id].defaultMode));
  if (settings.guidelines === OLD_GUIDELINES) settings.guidelines = DEFAULT_GUIDELINES;
  if (settings.researchAddition === OLD_RESEARCH_ADDITION) settings.researchAddition = DEFAULT_RESEARCH_ADDITION;
  return settings;
}

/** Pass a function when the change depends on the current value, so quick clicks cannot overwrite each other. */
export async function saveSettings(
  db: Database,
  patch: Partial<Settings> | ((current: Settings) => Partial<Settings>),
): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const current = await getSettings(db);
    await db.meta.put({ key: 'settings', value: { ...current, ...(typeof patch === 'function' ? patch(current) : patch) } });
  });
}
