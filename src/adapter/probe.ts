/**
 * Page check for fixing selectors. Sends nothing: it looks, opens menus, types a placeholder to reveal
 * the send button and clears it again. Records no conversation text or chat titles.
 */
import type { ProviderConfig } from '../providers/config';
import { modelButton, plusButtons, typeCommand } from './adapter';
import { all, byText, clearText, click, disabled, first, pressKey, sleep, textOf, typeInto, visible } from './dom';

const CONTROLS =
  'button,a[role="button"],[role="button"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],[role="option"],[role="switch"],[aria-haspopup],input,textarea,[contenteditable="true"]';
const PRIVATE = 'nav,aside,[class*="sidebar" i],[class*="history" i]';
const MESSAGE = /message|markdown|segment|response|answer|chat-(user|assistant)|query|think/i;

const PERSONAL = /profile|account|avatar|user-menu/i;

const redact = (s: string) => s.replace(/\S+@\S+\.\w+/g, ':email');

/** Names and titles can sit on a button: the account menu, the chat title, chips inside a message. */
function isPrivate(el: Element, messages: string[]) {
  const marks = ['data-testid', 'data-test-id', 'aria-label', 'class'].map((a) => el.getAttribute(a)).join(' ');
  if (PERSONAL.test(marks) || el.closest(PRIVATE) || messages.some((s) => el.closest(s))) return true;
  const title = document.title.toLowerCase();
  return [el.textContent, el.getAttribute('aria-label')].some((v) => {
    const value = v?.replace(/\s+/g, ' ').trim().toLowerCase();
    return !!value && value.length > 8 && title.includes(value);
  });
}

function describe(el: Element, messages: string[]) {
  const hidden = isPrivate(el, messages);
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const attr = (name: string) => el.getAttribute(name) ?? undefined;
  return {
    tag: el.tagName.toLowerCase(),
    id: el.id || undefined,
    testid: attr('data-testid') ?? attr('data-test-id'),
    label: hidden || !attr('aria-label') ? undefined : redact(attr('aria-label')!),
    role: attr('role'),
    popup: attr('aria-haspopup'),
    class: attr('class')?.slice(0, 160),
    disabled: disabled(el) || undefined,
    text: !hidden && !el.matches('textarea,input,[contenteditable]') && text.length <= 40 ? redact(text) || undefined : undefined,
  };
}

const controls = () => [...document.querySelectorAll(CONTROLS)].filter(visible);
const messagesOf = (p: ProviderConfig) => [...p.reply, ...p.user];
const outline = (p: ProviderConfig) => controls().slice(0, 300).map((el) => describe(el, messagesOf(p)));

/** How many visible elements each configured selector finds. */
const counts = (selectors: string[] = []) => selectors.map((selector) => ({ selector, count: all([selector]).length }));

/** Shapes of likely message containers: names only, never text. */
function containers() {
  const seen = new Map<string, number>();
  for (const el of document.querySelectorAll('*')) {
    const testid = el.getAttribute('data-testid') ?? el.getAttribute('data-message-author-role');
    const cls = el.getAttribute('class') ?? '';
    const tag = el.tagName.toLowerCase();
    if (!MESSAGE.test(`${tag} ${cls} ${testid ?? ''}`) || el.closest(PRIVATE)) continue;
    const key = `${tag}${testid ? `[${testid}]` : ''} .${cls.trim().split(/\s+/).slice(0, 6).join('.')}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return [...seen].slice(0, 120).map(([shape, count]) => ({ shape, count }));
}

/** Open each likely menu, list what appeared, and close it again without choosing anything. */
async function menus(p: ProviderConfig) {
  const openers = new Set<HTMLElement>();
  const toolMenus = [...(p.research ?? []), ...(p.chat ?? [])].flatMap((t) => t.menu ?? []);
  for (const selector of [...(p.model?.button ?? []), ...(p.effort?.button ?? []), ...toolMenus]) {
    const el = first([selector]);
    if (el) openers.add(el);
  }
  for (const el of [modelButton(p), ...plusButtons(p)]) if (el) openers.add(el);
  // Also unlisted popups near the message box, in case the configured openers are wrong.
  let area: Element | null | undefined = first(p.composer);
  for (let i = 0; area && i < 5; i++) area = area.parentElement;
  for (const el of area?.querySelectorAll<HTMLElement>('[aria-haspopup]') ?? []) if (visible(el)) openers.add(el);

  const found = [];
  for (const opener of [...openers].slice(0, 10)) {
    if (opener.closest(PRIVATE) || !opener.isConnected) continue;
    const before = new Set(controls());
    const opened = describe(opener, messagesOf(p));
    click(opener);
    await sleep(900);
    found.push({ opener: opened, items: controls().filter((el) => !before.has(el)).slice(0, 60).map((el) => describe(el, messagesOf(p))) });
    pressKey(document.activeElement ?? document.body, 'Escape');
    await sleep(300);
  }
  return found;
}

/** With `passive`, only look: used on a chat tab the user already has open. */
export async function probe(p: ProviderConfig, passive = false) {
  const report = {
    host: location.host,
    path: location.pathname.replace(/[\w-]{12,}/g, ':id'),
    matches: {
      composer: counts(p.composer),
      send: counts(p.send),
      stop: counts(p.stop),
      reply: counts(p.reply),
      user: counts(p.user),
      modelButton: counts(p.model?.button),
      modelOption: counts(p.model?.option),
      effortButton: counts(p.effort?.button),
      signIn: counts(p.signIn.selectors),
      signInText: !!byText(p.signIn.text, document, 'button,a,[role="button"]'),
      chatMenu: counts(p.chatMenu),
    },
    controls: outline(p),
    containers: containers(),
    menus: [] as Awaited<ReturnType<typeof menus>>,
    /** Did the site accept the typed research command? */
    command: undefined as undefined | { known: boolean; controls: ReturnType<typeof outline> },
    typed: undefined as undefined | { send: ReturnType<typeof counts>; controls: ReturnType<typeof outline>; cleared: boolean },
  };
  if (passive) return report;

  report.menus = await menus(p);
  const box = first(p.composer);
  // Never touch a draft the user left in the box.
  if (box && !textOf(box).trim()) {
    await typeInto(box, 'test');
    await sleep(600);
    const send = counts(p.send);
    const near = outline(p);
    await clearText(first(p.composer) ?? box);
    await sleep(200);
    if (p.researchCommand) {
      report.command = { known: await typeCommand(p), controls: outline(p) };
      await clearText(first(p.composer) ?? box);
      await sleep(200);
    }
    report.typed = { send, controls: near, cleared: !textOf(first(p.composer) ?? box).trim() };
  }
  return report;
}
