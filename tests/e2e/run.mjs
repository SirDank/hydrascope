/** Loads the built Chromium extension and drives a full run against fake provider pages. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { chromium } from 'playwright';
import { fakeFrame, fakeSite } from './fake.mjs';

const SITES = 8;
const extension = resolve('dist/chrome-mv3');
const shots = resolve('test-results');
await mkdir(shots, { recursive: true });

// A local HTTPS server answers for every hostname, so the test can never reach a real site.
const certs = await mkdtemp(join(tmpdir(), 'hydrascope-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=fake',
  '-keyout', join(certs, 'key.pem'), '-out', join(certs, 'cert.pem')], { stdio: 'ignore' });
const server = createServer(
  { key: await readFile(join(certs, 'key.pem')), cert: await readFile(join(certs, 'cert.pem')) },
  (request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(request.headers.host?.includes('web-sandbox') ? fakeFrame() : fakeSite()),
);
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const context = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), 'hydrascope-')), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1512, height: 860 },
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
    `--host-resolver-rules=MAP * 127.0.0.1:${server.address().port}`,
    '--ignore-certificate-errors',
    '--no-proxy-server',
  ],
  ignoreHTTPSErrors: true,
});
// The test browser reports every tab as visible. Real background tabs are hidden, and sites behave differently there,
// so `document.hidden` follows the active tab, both for the page and for the extension's own script in it.
const HIDDEN = `Object.defineProperty(document, 'hidden', { configurable: true, get: () => document.documentElement?.dataset.active !== '1' })`;
await context.addInitScript(HIDDEN);
context.on('page', async (page) => {
  const session = await context.newCDPSession(page);
  session.on('Runtime.executionContextCreated', ({ context: world }) => {
    if (world.auxData?.type === 'isolated') session.send('Runtime.evaluate', { contextId: world.id, expression: HIDDEN }).catch(() => {});
  });
  await session.send('Runtime.enable');
});
const shown = [];
let following = false;
async function followActiveTab(worker) {
  const [active] = await worker.evaluate(() => chrome.tabs.query({ active: true }));
  const host = active?.url?.startsWith('https:') ? new URL(active.url).host : 'dashboard';
  if (shown.at(-1) !== host) shown.push(host);
  for (const page of context.pages().filter((p) => p.url().startsWith('https:'))) {
    await page.evaluate((on) => {
      const root = document.documentElement;
      if ((root.dataset.active === '1') === on) return;
      root.dataset.active = on ? '1' : '0';
      document.dispatchEvent(new Event('visibilitychange'));
    }, new URL(page.url()).host === host).catch(() => {});
  }
}
const errors = [];
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  worker.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  following = true;
  void (async () => {
    while (following) {
      await followActiveTab(worker).catch(() => {});
      await new Promise((r) => setTimeout(r, 60));
    }
  })();
  const base = `chrome-extension://${new URL(worker.url()).host}`;
  const page = await context.newPage();
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${base}/dashboard.html`);
  await page.getByRole('dialog').waitFor();
  await page.screenshot({ path: join(shots, 'first-run.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'I understand, continue' }).click();

  await page.getByRole('button', { name: /Check sign-ins/ }).click();
  await page.getByText('signed in', { exact: true }).nth(SITES - 1).waitFor({ timeout: 180000 });
  await page.getByRole('textbox', { name: 'Research task' }).fill('Compare auth options for a small web app');
  await page.screenshot({ path: join(shots, 'new.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Start research' }).click();
  await page.getByText('Researching').first().waitFor({ timeout: 30000 });
  await page.screenshot({ path: join(shots, 'running.png'), animations: 'disabled' });

  const done = page.locator('.strands li.good');
  await done.nth(SITES - 1).waitFor({ timeout: 180000 });
  await page.getByRole('heading', { name: /Findings 1 from/ }).waitFor();
  const turns = await worker.evaluate(
    () =>
      new Promise((ok) => {
        const open = indexedDB.open('hydrascope');
        open.onsuccess = () => {
          const all = open.result.transaction('turns').objectStore('turns').getAll();
          all.onsuccess = () => ok(all.result.map((t) => [t.provider, t.model ?? null, t.effort ?? null, t.warnings, !!t.planApproved, t.glances ?? 0, t.markdown]));
        };
      }),
  );
  console.log(JSON.stringify(turns.map((t) => t.slice(0, -1))));
  const by = Object.fromEntries(turns.map(([provider, ...rest]) => [provider, rest]));
  assert.equal(by.gemini[0], 'Pro');
  assert.equal(by.gemini[3], true, 'the Gemini plan was approved');
  assert.match(by.gemini.at(-1), /## Findings 1 from gemini[^]*Cited\. \[1\]\(https:\/\/example\.org\/cited\)/, 'the report was read from its panel');
  assert.equal(by.chatgpt[0], 'GPT-5 Pro');
  assert.match(by.chatgpt.at(-1), /## Findings 1 from chatgpt\.com/, 'the report was read from its frame');
  assert.doesNotMatch(by.chatgpt.at(-1), /Research plan|completed/, 'and nothing else in the frame was');
  assert.equal(by.claude[0], 'Sonnet 5');
  assert.equal(by.claude[1], 'Medium');
  assert.equal(by.zai[0], 'GLM-5.3');
  assert.equal(by.mistral[0], 'Think');
  assert.equal(by.grok[0], 'Fast', 'paid Grok models are never picked');
  assert.ok(by.claude[4] >= 1, 'the Claude tab was shown so that it drew the chat');
  assert.ok(turns.every((t) => /first line\nlast line/.test(t.at(-1))), 'code was saved in full, also where hidden tabs cut it');
  const zai = context.pages().find((p) => p.url().startsWith('https://chat.z.ai/'));
  assert.equal(await zai.evaluate(() => sessionStorage.getItem('held')), '1', 'Z.ai held the message while hidden');
  assert.ok(shown.includes('claude.ai') && shown.includes('chat.z.ai'), `tabs shown: ${shown}`);
  assert.equal(shown.at(-1), 'dashboard', 'the dashboard is back in view');
  assert.equal(await page.locator('.report img').count(), 0, 'remote images must not render');
  await page.screenshot({ path: join(shots, 'done.png'), animations: 'disabled', fullPage: true });

  await page.getByRole('textbox', { name: 'Follow-up' }).fill('Which is cheapest?');
  await page.getByRole('button', { name: 'Send follow-up' }).click();
  await page.getByRole('heading', { name: /Findings 2 from/ }).waitFor({ timeout: 180000 });
  await done.nth(SITES - 1).waitFor({ timeout: 180000 });

  assert.equal(downloads.length, 0, 'nothing downloads by itself');
  const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download .zip' }).click()]);
  assert.match(zip.suggestedFilename(), /\.zip$/);
  const entries = Object.keys(unzipSync(await readFile(await zip.path()))).sort();
  assert.equal(entries.length, SITES * 2 + 1, entries.join());
  assert.equal(downloads.length, 1);

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('heading', { name: 'Settings' }).waitFor();
  await page.screenshot({ path: join(shots, 'settings.png'), animations: 'disabled' });
  const [check] = await Promise.all([
    page.waitForEvent('download', { timeout: 180000 }),
    page.getByRole('button', { name: 'Check Claude' }).click(),
  ]);
  const report = JSON.parse(strFromU8(unzipSync(await readFile(await check.path()))['claude.json']));
  assert.ok(report.ready && report.home.typed?.cleared && report.home.matches.composer.some((m) => m.count), 'page check ran');
  await page.goBack();

  await page.getByRole('button', { name: 'Delete run' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete run' }).click();
  await page.getByText('Chats deleted. Your local reports are still here.').waitFor({ timeout: 180000 });

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 700, height: 900 });
  await page.screenshot({ path: join(shots, 'dark-narrow.png'), animations: 'disabled' });
  assert.deepEqual(errors, []);
  console.log('e2e passed');
} catch (e) {
  const w = context.serviceWorkers()[0];
  console.log(await w?.evaluate(async () => {
    const tabs = (await chrome.tabs.query({})).map((t) => [t.url, t.status]);
    const turns = await new Promise((ok) => { const o = indexedDB.open('hydrascope'); o.onsuccess = () => { const r = o.result.transaction('turns').objectStore('turns').getAll(); r.onsuccess = () => ok(r.result.map((t) => [t.provider, t.state, t.error, t.warnings])); }; });
    const snaps = [];
    for (const t of await chrome.tabs.query({})) { if (!t.url?.startsWith('https')) continue; try { snaps.push(await chrome.tabs.sendMessage(t.id, { cmd: 'snapshot' })); } catch (e) { snaps.push(String(e)); } }
    return JSON.stringify({ tabs, turns, snaps });
  }));
  for (const [i, p] of context.pages().entries()) await p.screenshot({ path: join(shots, `failure-${i}.png`) }).catch(() => {});
  console.error(errors, shown);
  throw e;
} finally {
  following = false;
  await context.close();
  server.close();
}
