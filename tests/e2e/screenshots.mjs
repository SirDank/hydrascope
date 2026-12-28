/** Takes the README pictures: the built Chromium extension with example answers. It never opens a real site. */
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const extension = resolve('dist/chrome-mv3');
const out = resolve('docs/images');
await mkdir(out, { recursive: true });

const TASK = 'Should a small web app start with SQLite or Postgres? Compare concurrency, backups, running cost and how hard it is to switch later.';
const GEMINI = `**Start with SQLite if one server can hold the app, and with Postgres if you already know you need several.** For most small apps the database is not the first thing that breaks.

## How they compare

| | SQLite | Postgres |
| --- | --- | --- |
| Runs as | A file inside your app | A separate server |
| Writes | One at a time | Many at once |
| Backups | Copy with \`.backup\` or \`VACUUM INTO\` | \`pg_dump\`, or continuous archiving |
| Running cost | None beyond the disk | A server or a managed plan |
| Several app servers | Not over a network disk | Yes |

## Concurrency

In write-ahead logging mode, readers do not block the writer and the writer does not block readers. There is still only one writer at a time, so long write transactions are what to avoid.

\`\`\`sql
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
\`\`\`

## Switching later

Moving the rows is the easy part. The work is in the differences: SQLite accepts loosely typed values unless a table is \`STRICT\`, and dates have no type of their own.
`;
const SOURCES = [
  ['Appropriate Uses For SQLite', 'https://sqlite.org/whentouse.html'],
  ['Write-Ahead Logging', 'https://sqlite.org/wal.html'],
  ['SQLite Backup API', 'https://sqlite.org/backup.html'],
  ['STRICT Tables', 'https://sqlite.org/stricttables.html'],
  ['Concurrency Control', 'https://www.postgresql.org/docs/current/mvcc.html'],
  ['Backup and Restore', 'https://www.postgresql.org/docs/current/backup.html'],
].map(([title, url]) => ({ title, url }));

/** [site, mode, minutes taken, first lines] */
const ANSWERS = [
  ['gemini', 'research', 9.4, GEMINI],
  ['chatgpt', 'research', 7.2, 'Pick SQLite for a single server and move only when a second one needs to write. Managed Postgres is worth its price once backups matter more than setup time.'],
  ['claude', 'research', 9.1, 'The deciding question is how many machines need to write, not how much traffic you expect. One machine: SQLite. Two or more: Postgres.'],
  ['zai', 'chat', 1.3, 'SQLite needs no server and suits read-heavy apps. Postgres handles many writers and has richer types, at the cost of something to run.'],
  ['kimi', 'chat', 1.5, 'Both are safe choices. Use Postgres from the start if you expect background workers, since they compete for the single SQLite writer.'],
  ['deepseek', 'chat', 0.8, 'Start with SQLite in WAL mode, keep the SQL portable, and put every query behind one module so that a later move stays small.'],
  ['grok', 'chat', 0.5, 'SQLite first. Most small apps never outgrow it, and the ones that do can afford the weekend it takes to move.'],
  ['mistral', 'chat', 1.8, 'Postgres costs more to run but less to change later. SQLite is the reverse. Choose by which of the two you expect to do.'],
];
const OLDER = ['Passkeys or magic links for a small B2B login?', 'What changed in EU cookie consent rules?', 'Compare three ways to queue background jobs in Node'];

/** `live`: sites that are still at work or waiting. */
function sample(live) {
  const now = Date.now();
  const rows = { runs: [], jobs: [], turns: [] };
  const add = (run, title, at, over = {}) => {
    rows.runs.push({ id: run, title, prompt: title, guidelines: '', createdAt: at });
    for (const [provider, mode, minutes, markdown] of ANSWERS) {
      const id = `${run}-${provider}`;
      rows.jobs.push({ id, runId: run, provider, chatUrl: `https://example.com/${id}`, pastChatUrls: [] });
      const turn = {
        id: `${id}-0`, jobId: id, runId: run, provider, n: 0, text: title, mode, state: 'done', createdAt: at, updatedAt: at,
        startedAt: at, finishedAt: at + minutes * 60_000, failedModels: [], autoAnswers: 0, warnings: [], stableTicks: 0,
        markdown, sources: provider === 'gemini' ? SOURCES : [],
      };
      rows.turns.push({ ...turn, ...over[provider] });
    }
  };
  OLDER.forEach((title, i) => add(`old${i}`, title, now - (i + 1) * 86_400_000));
  const working = (minutes, partial) => ({ state: 'working', startedAt: now - minutes * 60_000, finishedAt: undefined, markdown: undefined, partial });
  add('demo', TASK, now - 7.6 * 60_000, live && {
    gemini: working(7.6, 'Reading the Postgres documentation on continuous archiving, then comparing restore times'),
    claude: working(7.6, 'The deciding question is how many machines need to write, not how much traffic you expect.'),
    kimi: { state: 'paused', finishedAt: undefined, markdown: undefined, error: 'Your free credits are used up.', resetAt: 'tomorrow' },
  });
  return rows;
}

const context = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), 'hydrascope-shots-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1360, height: 900 },
  deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--host-resolver-rules=MAP * 127.0.0.1:9'],
});
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const page = await context.newPage();
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/dashboard.html`);
  await page.getByRole('button', { name: 'I understand, continue' }).click();
  const seed = async (live) => {
    await page.evaluate(
      (rows) =>
        new Promise((ok, fail) => {
          const open = indexedDB.open('hydrascope');
          open.onsuccess = () => {
            const change = open.result.transaction(Object.keys(rows), 'readwrite');
            for (const [table, items] of Object.entries(rows)) for (const item of items) change.objectStore(table).put(item);
            change.oncomplete = () => (open.result.close(), ok());
            change.onerror = () => fail(change.error);
          };
        }),
      sample(live),
    );
    await page.reload();
  };
  const shoot = async (name, height, ready) => {
    await ready.waitFor();
    await page.setViewportSize({ width: 1360, height });
    await page.evaluate(() => document.fonts.ready);
    // Let the lines and bars finish moving.
    await page.waitForTimeout(2500);
    await page.screenshot({ path: join(out, `${name}.png`) });
  };

  await seed(true);
  await page.evaluate(() => (location.hash = 'run/demo'));
  await shoot('progress', 940, page.locator('.strands li').nth(7));

  await seed(false);
  await page.locator('.reading').evaluate((el) => {
    el.style.scrollMarginTop = '28px';
    el.scrollIntoView({ block: 'start' });
  });
  await shoot('report', 860, page.locator('.report table'));

  await page.evaluate(() => (location.hash = 'new'));
  await page.getByRole('textbox', { name: 'Research task' }).fill(TASK);
  await page.getByRole('textbox', { name: 'Research task' }).blur();
  await shoot('new', 800, page.locator('.provider').nth(7));
  console.log(`Saved to ${out}`);
} finally {
  await context.close();
}
