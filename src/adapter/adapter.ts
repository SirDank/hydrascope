/** Reads and acts on one provider page. Holds no state: the background decides everything. */
import { squash } from '../core/match';
import { rankModels, soundsLikeModel } from '../core/models';
import type { ProviderConfig, Toggle } from '../providers/config';
import type { ActionResult, ConfigureRequest, ConfigureResult, Snapshot } from '../types';
import { all, appendText, byText, clearText, CLICKABLE, click, disabled, first, labelOf, nameOf, openMenu, pressKey, textOf, typeInto, visible, sleep, waitFor, within } from './dom';
import { markFrame } from './frame';
import { sourcesOf, toMarkdown } from './markdown';

const CAPTCHA = [
  'iframe[src*="challenges.cloudflare.com"]',
  'iframe[src*="hcaptcha.com/captcha"]',
  'iframe[title*="recaptcha challenge" i]',
  '#challenge-form',
  '#challenge-running',
];
const NOTICES = '[role="alert"],[role="status"],[class*="toast" i],[class*="banner" i],[class*="limit" i],[class*="error" i],[class*="input-bar" i]';
const DIALOGS = '[role="dialog"],[role="alertdialog"],[data-testid*="dialog" i]';
const LIMIT =
  /(reached|hit|exceeded|used up|out of)[^.\n]{0,40}\b(limit|quota|credits)\b|\b(limit|quota|credits)\b[^.\n]{0,20}(reached|exceeded|used up)|no [^.\n]{0,20}(research(es)?|credits) (left|remaining)|used (all )?your messages|too many requests|次数已用完|达到.{0,6}上限/i;
const FAILURE =
  /something went wrong|error (occurred|generating)|encounter(ed|ing) an error|hard time fulfilling your request|(model|server|service)[^.\n]{0,30}(unavailable|not available|overloaded|is busy|at capacity)|failed to (generate|respond)|network error|服务器繁忙/i;
const QUOTA = /\b(\d+)\s+(deep research(?:es)?|research(?:es)?|queries|messages|uses)?\s*(left|remaining)\b/i;
const RESET = /(?:try again|resets?|refresh(?:es)?|available again|come back|unlocks?)\s+(?:at|after|in|on)\s+([^.(\n]{2,40})/i;

const SIDEBAR = 'nav,aside,[class*="sidebar" i],[class*="history" i]';
const MENU = '[role="menu"],[role="listbox"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],[role="option"]';
/** Entries of a model menu that set the thinking level instead. */
const LEVELS = 'minimal|low|medium|standard|extra high|extra|high|max|extended|adaptive';
const LEVEL = new RegExp(`^(${LEVELS})( thinking| effort)?\\b`, 'i');
const LEVEL_MENU = /^(thinking )?(effort|level)\b/i;
const MORE_MENU = /^more( tools)?$/i;
/** The entry can go on with its keyboard shortcut: "Delete ⌘ ⇧ ⌫". */
const DELETE = /^delete( chat| conversation)?(\s*([⌘⇧⌥⌃⌫⌦]|ctrl|shift).*)?$|^删除/i;
/** Never click these: they lead to a purchase or another menu. */
const NOT_A_MODEL = /upgrade|subscribe|\bbuy\b|^more models\b|requires? [^.]*(credits|plan|pro|plus|premium|super|subscription)/i;
/** What a locked model opens instead of being chosen. */
const OFFER = /upgrade|subscribe|unlock|\bcredits\b|\bplans?\b/i;

const inMessage = (p: ProviderConfig, el: Element) => within(el, [...p.reply, ...p.user]);

/** In the site's sidebar or header. A wrapper that also holds the message box is neither. */
function inChrome(p: ProviderConfig, el: Element): boolean {
  const composer = first(p.composer);
  for (let area = el.closest(`${SIDEBAR},header`); area; area = area.parentElement?.closest(`${SIDEBAR},header`) ?? null) {
    if (!composer || !area.contains(composer)) return true;
  }
  return false;
}

/** A switch or menu entry, never a chat title in the sidebar or something inside an answer. */
const control = (p: ProviderConfig, label: RegExp) => byText(label, document, undefined, (el) => !inMessage(p, el) && !inChrome(p, el));

/** "Neon High" is a model and its thinking level. */
function splitLevel(text: string): { name: string; level?: string } {
  const match = text.match(new RegExp(`^(.+?)\\s*(${LEVELS})$`, 'i'));
  return match ? { name: match[1]!, level: match[2] } : { name: text };
}

/** The first group of buttons around the message box that `pick` finds something in, nearest first. */
function besideComposer(p: ProviderConfig, pick: (el: HTMLElement) => boolean): HTMLElement[] {
  const composer = first(p.composer);
  let area = composer?.parentElement;
  for (let i = 0; area && i < 7; i++, area = area.parentElement) {
    const found = [...area.querySelectorAll<HTMLElement>(`${CLICKABLE},[aria-haspopup]`)].filter(
      (el) => visible(el) && !disabled(el) && !composer!.contains(el) && !el.closest(MENU) && !inMessage(p, el) && !inChrome(p, el) && pick(el),
    );
    if (found.length) return found;
  }
  return [];
}

/** The button that shows the model. All sites put it beside the message box, often as "Model Level". */
export function modelButton(p: ProviderConfig): HTMLElement | undefined {
  if (!p.model) return undefined;
  const modes = [...(p.research ?? []), ...(p.chat ?? [])];
  return (
    p.model.button.map((s) => all([s]).find((el) => !el.closest(MENU))).find(Boolean) ??
    besideComposer(p, (el) => {
      const text = nameOf(el);
      if (!text || text.length > 40 || /upgrade|subscribe|\b(get|try)\b/i.test(text) || modes.some((t) => t.label.test(text))) return false;
      return !!splitLevel(text).level || soundsLikeModel(text);
    })[0]
  );
}

/** The "+" beside the message box, where sites keep modes and tools. */
export const plusButtons = (p: ProviderConfig) =>
  besideComposer(p, (el) => el !== modelButton(p) && (/^\+$|\b(add|tools|attach|upload|plus)\b/i.test(labelOf(el)) || (el.hasAttribute('aria-haspopup') && !nameOf(el)))).slice(0, 3);

function signInOf(p: ProviderConfig): HTMLElement | undefined {
  const isChat = (el: Element) => el instanceof HTMLAnchorElement && p.chatPath.test(el.pathname);
  return (
    p.signIn.selectors.flatMap((s) => all([s])).find((el) => !inMessage(p, el)) ??
    byText(p.signIn.text, document, 'button,a,[role="button"]', (el) => !inMessage(p, el) && !isChat(el))
  );
}

function notices(p: ProviderConfig, replies: HTMLElement[]): string[] {
  const composer = first(p.composer);
  // A dialog answers what was just done, so it comes before a banner that is always there.
  return [...document.querySelectorAll(DIALOGS), ...document.querySelectorAll([NOTICES, ...(p.notice ?? [])].join())]
    .filter((el) => visible(el) && !(composer && el.contains(composer)) && !replies.some((r) => r.contains(el) || el.contains(r)))
    .map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim())
    .filter((t) => t.length > 0 && t.length < 400);
}

/** The plan's start button, only below our last message so an older plan is never restarted. */
function planButton(p: ProviderConfig): HTMLElement | undefined {
  const lastUser = all(p.user).at(-1);
  return [...document.querySelectorAll<HTMLElement>(CLICKABLE)].reverse().find(
    (el) =>
      p.approvePlan!.test(labelOf(el)) &&
      visible(el) &&
      (!lastUser || !!(lastUser.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)),
  );
}

/** The key of the frame with the latest answer. A frame above our last message answers an earlier one. */
function reportFrame(p: ProviderConfig): string | undefined {
  const frame = p.frame ? [...document.querySelectorAll<HTMLIFrameElement>(p.frame)].at(-1) : undefined;
  const lastUser = all(p.user).at(-1);
  if (!frame || (lastUser && !(lastUser.compareDocumentPosition(frame) & Node.DOCUMENT_POSITION_FOLLOWING))) return undefined;
  return markFrame(frame);
}

const titleIn = (root: Element, selector: string) => squash(root.querySelector(selector)?.textContent ?? '');

/** The report behind the newest answer, when that answer is a card for a finished one. `body` is missing while its panel is closed. */
function panelReport(p: ProviderConfig, answer?: Element): { card: HTMLElement; root?: Element; body?: Element } | undefined {
  if (!p.panel || !answer) return undefined;
  const card = [...document.querySelectorAll<HTMLElement>(p.panel.card)].at(-1);
  if (!card?.matches(p.panel.done) || !(answer.contains(card) || answer.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)) return undefined;
  const title = titleIn(card, p.panel.cardTitle);
  // Another report of the same chat may be the one that is open.
  const root = [...document.querySelectorAll(p.panel.root)].find((el) => visible(el) && titleIn(el, p.panel!.title) === title);
  const body = root?.querySelector(p.panel.body);
  return { card, root, body: body?.textContent?.trim() ? body : undefined };
}

/** Gemini numbers its citations and lists the links apart. Put each link where its number is. */
function readPanel(p: ProviderConfig, root: Element, body: Element): Pick<Snapshot, 'replyMarkdown' | 'sources'> {
  const links = [...root.querySelectorAll<HTMLAnchorElement>(p.panel!.source)];
  const copy = body.cloneNode(true) as Element;
  for (const cite of copy.querySelectorAll<HTMLElement>(p.panel!.cite)) {
    const n = Number(Object.values(cite.dataset)[0]);
    const link = links[n - 1];
    if (!link) continue;
    const a = document.createElement('a');
    a.href = link.href;
    a.textContent = String(n);
    cite.replaceChildren(' ', a);
  }
  const sources = new Map<string, string>();
  for (const link of links) {
    const text = link.cloneNode(true) as Element;
    text.querySelectorAll(p.panel!.sourceSite).forEach((site) => site.remove());
    const title = (text.textContent ?? '').replace(/opens in a new window/i, '').replace(/\s+/g, ' ').trim();
    if (!sources.has(link.href)) sources.set(link.href, title.slice(0, 120) || new URL(link.href).host);
  }
  return { replyMarkdown: toMarkdown(copy, p.strip), sources: [...sources].map(([url, title]) => ({ title, url })) };
}

/** Never when the card says it is open: a second click would close it. */
export function openReport(p: ProviderConfig): ActionResult {
  const report = panelReport(p, all(p.reply).at(-1));
  if (!report) return { ok: false };
  if (!report.body && !report.card.matches(p.panel!.open)) click(report.card);
  return { ok: true };
}

export function snapshot(p: ProviderConfig): Snapshot {
  const replies = all(p.reply);
  const last = replies.at(-1);
  const report = panelReport(p, last);
  const { replyMarkdown, sources } = report?.body
    ? readPanel(p, report.root!, report.body)
    // Without its panel there is only a note saying that it is ready.
    : { replyMarkdown: last && !report ? toMarkdown(last, p.strip) : '', sources: last && !report ? sourcesOf(last, location.host) : [] };
  const composer = first(p.composer);
  const signIn = signInOf(p);
  const messages = notices(p, replies);
  // Sites often print errors and limits where the answer would be. Only a short reply that opens with one counts.
  const flat = replyMarkdown.replace(/\s+/g, ' ');
  const asNotice = [LIMIT, FAILURE].some((r) => (flat.match(r)?.index ?? 99) < 60) && flat.length < 250;
  if (asNotice) messages.push(flat);
  const users = all(p.user);
  const lastUser = users.at(-1);
  const limitMessage = messages.find((m) => LIMIT.test(m));
  const errorMessage = messages.find((m) => FAILURE.test(m));
  const plan = p.approvePlan ? planButton(p) : undefined;
  const quota = messages.map((m) => m.match(QUOTA)?.[0]).find(Boolean);
  return {
    url: location.href,
    hidden: document.hidden,
    login: signIn ? 'required' : composer ? 'ok' : 'unknown',
    // Cloudflare's full-page check has no frame to look for, only its title and script.
    captcha: !!first(CAPTCHA) || (!composer && /^just a moment/i.test(document.title)),
    composer: !!composer,
    composerText: composer ? textOf(composer).trim() : '',
    generating: !!first(p.stop),
    userCount: users.length,
    userTexts: users.slice(-3).map((u) => squash(u.textContent ?? '')),
    replyCount: replies.length,
    drawn: last?.textContent?.length ?? 0,
    replyMarkdown: asNotice ? '' : replyMarkdown,
    replyAfterUser: !last || !lastUser || !!(lastUser.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING),
    sources,
    plan: !!plan && !disabled(plan),
    quota,
    limitMessage,
    resetAt: limitMessage && messages.filter((m) => LIMIT.test(m)).map((m) => m.match(RESET)?.[1]?.trim()).find(Boolean),
    errorMessage,
    frame: reportFrame(p),
    reportClosed: !!report && !report.body,
  };
}

/** A stated position wins. Class names are only a hint: "data-checked:..." styles are there in both positions. */
function isOn(el: Element): boolean {
  const stated = [...['aria-pressed', 'aria-checked', 'aria-selected'].map((a) => el.getAttribute(a)), el.getAttribute('data-state')];
  if (stated.some((s) => ['true', 'on', 'checked', 'active'].includes(s ?? ''))) return true;
  if (stated.some((s) => ['false', 'off', 'unchecked', 'inactive'].includes(s ?? ''))) return false;
  return /(^|[\s_-])(selected|active|checked|is-on)([\s_-]|$)/i.test(el.getAttribute('class') ?? '');
}

const closeMenus = () => pressKey(document.activeElement ?? document.body, 'Escape');

async function findToggle(p: ProviderConfig, t: Toggle): Promise<{ el: HTMLElement; inMenu: boolean } | undefined> {
  const direct = control(p, t.label);
  if (direct) return { el: direct, inMenu: false };
  const openers = new Set([...(t.menu ?? []).map((selector) => first([selector])), ...plusButtons(p)]);
  for (const opener of openers) {
    if (!opener?.isConnected) continue;
    const wanted = () => control(p, t.label);
    const more = () => control(p, MORE_MENU);
    await openMenu(opener, () => wanted() ?? more());
    const el = wanted() ?? (more() && (await openMenu(more()!, wanted)));
    if (el) return { el, inMenu: true };
    closeMenus();
  }
  return undefined;
}

/** Nothing but the mode's name: "Upgrade to use Deep research" does not count. */
const namesOnly = (el: Element, label: RegExp) =>
  [labelOf(el), el.textContent ?? ''].some((name) => label.test(name) && squash(name.replace(label, '')) === '');

/** Labels outside menus that name the mode, such as the chip a site adds beside the message box. */
const chips = (p: ProviderConfig, t: Toggle) =>
  [...document.querySelectorAll(`${CLICKABLE},span,div`)].filter(
    (el) =>
      (el.childElementCount === 0 || el.matches(CLICKABLE)) &&
      namesOnly(el, t.label) && visible(el) &&
      // Not the title inside a menu entry that also has a description.
      namesOnly(el.closest(CLICKABLE) ?? el, t.label) && !el.closest(`${MENU},${NOTICES},[role="dialog"],[role="tooltip"]`) && !inMessage(p, el) && !inChrome(p, el),
  );

/**
 * The chip for a mode chosen from a menu. It exists only while the mode is on, often with no state of its own.
 * Sites that always show the switch, such as Kimi, have no `menu` and never count.
 */
function modeChip(p: ProviderConfig, t: Toggle): HTMLElement | undefined {
  const composer = first(p.composer);
  if (!t.menu || !composer) return undefined;
  let area: Element = composer.closest('form,fieldset') ?? composer;
  for (let i = 0; area === composer || (i < 8 && !area.matches('form,fieldset')); i++) {
    if (!area.parentElement || area.parentElement === document.body) break;
    area = area.parentElement;
  }
  const off = '[aria-pressed="false"],[aria-checked="false"],[data-state="off"],[data-state="unchecked"]';
  return chips(p, t).find((el) => (area.contains(el) || area === composer) && !el.closest(off)) as HTMLElement | undefined;
}

const shownOn = (p: ProviderConfig, t: Toggle): HTMLElement | undefined => {
  const el = control(p, t.label);
  return modeChip(p, t) ?? (el && isOn(el) ? el : undefined);
};

/** True only when the page shows the switch in the wanted position. */
async function setToggle(p: ProviderConfig, t: Toggle, on: boolean): Promise<boolean> {
  const lit = shownOn(p, t);
  if (!!lit === on) return true;
  if (lit) {
    const box = first(p.composer);
    // Inside the message box the chip is text: clear it.
    if (box?.contains(lit)) await clearText(box);
    else click(lit);
    return !!(await waitFor(() => !shownOn(p, t), 1500));
  }
  const found = await findToggle(p, t);
  if (!found) return false;
  if (isOn(found.el)) {
    if (found.inMenu) closeMenus();
    return true;
  }
  const before = new Set(chips(p, t));
  click(found.el);
  const changed = () => {
    const now = found.el.isConnected ? found.el : control(p, t.label);
    return (!!now && isOn(now)) || chips(p, t).some((el) => !before.has(el));
  };
  const done = !!(await waitFor(changed, 1500));
  if (found.inMenu) closeMenus();
  // It may have been on in a way we cannot see. Put it back.
  else if (!done && found.el.isConnected) click(found.el);
  return done;
}

/** Looks again a moment later, in case a page still starting up drops the mode. */
async function turnOnToStay(p: ProviderConfig, t: Toggle): Promise<boolean> {
  for (let tries = 0; tries < 3; tries++) {
    if (!(await setToggle(p, t, true))) return false;
    // Without a menu the switch itself is on the page, and was just read.
    if (!t.menu) return true;
    await sleep(800);
    if (shownOn(p, t)) return true;
  }
  return false;
}

/** Close an advert that covers the page, by its own way out. Never a button that accepts something. */
export function closePopup(p: ProviderConfig): ActionResult {
  const covered = !first(p.composer) && p.composer.some((selector) => document.querySelector(selector));
  for (const dialog of covered ? all(['[role="dialog"]']) : []) {
    const out = byText(/^(close|dismiss|not now|maybe later|no,? thanks)$/i, dialog);
    if (out) {
      click(out);
      return { ok: true };
    }
  }
  return { ok: false };
}

/** Is the typed command one the site knows? It then marks it, rather than leaving it as plain text. */
function commandShown(p: ProviderConfig): boolean {
  const wanted = squash(p.researchCommand!);
  return [...(first(p.composer)?.querySelectorAll('*') ?? [])].some((el) => !/^(P|DIV|BR)$/.test(el.tagName) && squash(el.textContent ?? '') === wanted);
}

export async function typeCommand(p: ProviderConfig): Promise<boolean> {
  const box = first(p.composer);
  if (!box || !p.researchCommand) return false;
  await typeInto(box, p.researchCommand);
  const wanted = squash(p.researchCommand);
  const suggestion = () => [...document.querySelectorAll<HTMLElement>('[role="option"],[role^="menuitem"]')].find((el) => squash(nameOf(el)).startsWith(wanted) && visible(el));
  await waitFor(() => commandShown(p) || suggestion(), 2000);
  const option = suggestion();
  if (option && !commandShown(p)) click(option);
  if (await waitFor(() => commandShown(p), 1000)) return true;
  await clearText(first(p.composer) ?? box);
  return false;
}

/** The first line. Gemini puts the purpose there and the model below it: "Deeper analysis", "Neon". */
function modelName(el: Element): string {
  const below = el.querySelector('.sublabel')?.textContent?.trim();
  if (below && !/\s/.test(below)) return below;
  return ((el as HTMLElement).innerText || el.textContent || '').trim().split(/\n|\s{2,}/)[0]!.trim().slice(0, 60);
}

/** Accounts that cannot choose a model, such as free ChatGPT, have a switch instead. Nothing is missing then. */
const noPicker = (p: ProviderConfig) => (p.chat ?? []).some((t) => t.optional && control(p, t.label));

/** The words of an entry, spaced even where only the layout keeps them apart. */
function wordsOf(el: Element): string {
  const words: string[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) words.push(walker.currentNode.textContent!.trim());
  return words.filter(Boolean).join(' ');
}

/** The models in an open menu. Entries that can be checked are choices; plain ones may be settings or links, so they must read like a model. */
function modelsIn(options: HTMLElement[], current: string): Map<string, { el: HTMLElement; about: string }> {
  const models = new Map<string, { el: HTMLElement; about: string }>();
  for (const el of options) {
    const name = modelName(el);
    const words = wordsOf(el);
    if (!name || disabled(el) || NOT_A_MODEL.test(words) || LEVEL.test(name) || LEVEL_MENU.test(name)) continue;
    if (el.getAttribute('role') === 'menuitem' && name.toLowerCase() !== current && (el.hasAttribute('aria-haspopup') || !soundsLikeModel(words))) continue;
    models.set(name, { el, about: words.replace(name, '') });
  }
  return models;
}

/** The dialog a locked model opened, if any. */
const offerIn = (before: Set<Element>) => [...document.querySelectorAll<HTMLElement>(DIALOGS)].find((el) => !before.has(el) && visible(el) && OFFER.test(el.textContent ?? ''));

async function chooseModel(p: ProviderConfig, req: ConfigureRequest, out: ConfigureResult): Promise<void> {
  const config = p.model;
  const opener = modelButton(p);
  if (!config || !opener) {
    if (req.failedModels.length) out.error = `No other model is available on ${p.name}.`;
    else if (config && !noPicker(p)) out.warnings.push('Model menu not found; used the current model.');
    return;
  }
  const options = await openMenu(opener, () => {
    for (const selector of config.option) {
      // The button that opens the menu can match too.
      const found = all([selector]).filter((el) => !el.contains(opener) && !opener.contains(el) && !el.closest('[data-test-id*="upsell" i]'));
      if (found.length) return found;
    }
    return undefined;
  }, 2500);
  if (!options) {
    closeMenus();
    if (req.failedModels.length) out.error = `No other model is available on ${p.name}.`;
    else if (!noPicker(p)) out.warnings.push('Model list did not open; used the current model.');
    return;
  }
  const models = modelsIn(options.filter((el) => !config.skip?.test(modelName(el))), splitLevel(nameOf(opener)).name.toLowerCase());
  out.models = [...models.keys()];
  const wanted = req.modelOverride?.toLowerCase();
  if (wanted && !out.models.some((n) => n.toLowerCase().includes(wanted))) {
    out.warnings.push(`${p.name} does not offer "${req.modelOverride}".${out.models.length ? ` It has: ${out.models.join(', ')}.` : ''}`);
  }
  const [best] = rankModels([...models].map(([name, { about }]) => ({ name, about })), {
    override: req.modelOverride,
    lastGood: req.lastGoodModel,
    failed: req.failedModels,
  });
  if (!best) {
    closeMenus();
    if (req.failedModels.length) out.error = `Every model on ${p.name} failed.`;
    else out.warnings.push('No known model in the list; used the current model.');
    return;
  }
  const dialogs = new Set(document.querySelectorAll(DIALOGS));
  click(models.get(best)!.el);
  out.model = best;
  const offer = await waitFor(() => offerIn(dialogs), 600);
  if (!offer) return;
  // Not part of this account. Leave the offer, and take the next best.
  const close = byText(/^(close|dismiss|not now|maybe later|no,? thanks)$/i, offer);
  if (close) click(close);
  else closeMenus();
  await waitFor(() => !offerIn(dialogs), 1500);
  out.model = undefined;
  if (wanted && best.toLowerCase().includes(wanted)) out.warnings.push(`${best} is not part of this ${p.name} account.`);
  await chooseModel(p, { ...req, modelOverride: undefined, lastGoodModel: undefined, failedModels: [...req.failedModels, best] }, out);
}

/** Move a level slider to its top end. */
async function slideToEnd(p: ProviderConfig): Promise<boolean> {
  const slider = all(['[role="slider"]', 'input[type="range"]']).find((el) => !inMessage(p, el) && !inChrome(p, el));
  if (!slider) return false;
  if (slider instanceof HTMLInputElement) {
    await typeInto(slider, slider.max || '100');
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  const atEnd = () => slider.getAttribute('aria-valuenow') === slider.getAttribute('aria-valuemax');
  slider.focus();
  if (!atEnd()) pressKey(slider, 'End');
  for (let i = 0; i < 10 && !(await waitFor(atEnd, 200)); i++) pressKey(slider, 'ArrowRight');
  return atEnd();
}

async function chooseEffort(p: ProviderConfig, out: ConfigureResult): Promise<void> {
  const effort = p.effort;
  if (!effort) return;
  /** The level written on the model button. */
  const shown = () => {
    const button = modelButton(p);
    return button && splitLevel(nameOf(button)).level;
  };
  const choice = () => {
    const button = modelButton(p);
    for (const wanted of effort.choose) {
      const el = byText(wanted, document, undefined, (e) => e !== button && LEVEL.test(labelOf(e)) && !disabled(e) && !inMessage(p, e) && !inChrome(p, e));
      if (el) return el;
    }
    return undefined;
  };
  const already = shown();
  if (already && effort.choose[0]!.test(already)) {
    out.effort = already;
    return;
  }
  for (const opener of new Set([undefined, ...effort.button.map((selector) => first([selector])), modelButton(p)])) {
    if (opener) {
      if (!opener.isConnected) continue;
      const submenu = () => control(p, LEVEL_MENU);
      await openMenu(opener, () => choice() || submenu() || (effort.slider && first(['[role="slider"]', 'input[type="range"]'])), 1200);
      if (!choice() && submenu()) {
        await openMenu(submenu()!, choice, 1200);
      }
      if (effort.slider && !choice() && (await slideToEnd(p))) {
        closeMenus();
        out.effort = shown() ?? 'highest';
        return;
      }
    }
    const el = choice();
    if (el) {
      // Only the level: entries can go on with "Recommended" or a description.
      const level = labelOf(el).match(LEVEL)![0];
      if (!isOn(el)) click(el);
      if (opener) closeMenus();
      // Where the button names the level, trust the button.
      const applied = !already || (await waitFor(() => shown()?.toLowerCase() === level.toLowerCase(), 2000));
      out.effort = applied ? level : shown();
      if (!applied) out.warnings.push(`Could not change the thinking level; used ${out.effort ?? 'the current one'}.`);
      return;
    }
    if (opener) closeMenus();
  }
  out.effort = shown();
  // Already at the best level this account offers.
  if (out.effort && effort.choose.some((wanted) => wanted.test(out.effort!))) return;
  if (!out.effort && noPicker(p)) return;
  out.warnings.push(out.effort ? `Could not change the thinking level; used ${out.effort}.` : 'Thinking level control not found; used the current level.');
}

export async function configure(p: ProviderConfig, req: ConfigureRequest): Promise<ConfigureResult> {
  const out: ConfigureResult = { ok: false, warnings: [] };
  if (!(await waitFor(() => first(p.composer), 15000))) {
    return { ...out, error: `${p.name}: message box not found.` };
  }
  if (p.model?.late) await waitFor(() => modelButton(p), 8000);
  await chooseModel(p, req, out);
  if (out.error) return out;
  await chooseEffort(p, out);
  // Grok's menu stays open after a choice.
  if (modelButton(p)?.getAttribute('aria-expanded') === 'true') closeMenus();
  if (req.mode === 'research') {
    if (!p.research?.length) return { ...out, error: `${p.name} has no deep research mode.` };
    if (p.researchCommand && (await typeCommand(p))) return { ...out, ok: true, command: true };
    for (const t of p.research) {
      // Never fall back to a normal chat when research was asked for.
      if (!(await turnOnToStay(p, t))) return { ...out, error: `${p.name}: could not turn on deep research.` };
    }
  } else {
    for (const t of p.research ?? []) if (!(await setToggle(p, t, false))) out.warnings.push('Could not turn off deep research.');
    for (const t of p.chat ?? []) {
      if (t.optional && !(await waitFor(() => control(p, t.label), 1000))) continue;
      if (!(await setToggle(p, t, true))) out.warnings.push(`Could not confirm that ${t.name} is on; used the site's current setting.`);
    }
  }
  return { ...out, ok: true };
}

export async function send(p: ProviderConfig, text: string, { research = false, command = false } = {}): Promise<ActionResult> {
  const composer = first(p.composer);
  if (!composer) return { ok: false, error: `${p.name}: message box not found.` };
  const before = { users: all(p.user).length, url: location.href };
  const lost = { ok: false, error: `${p.name}: could not turn on deep research. Nothing was sent.` };
  const researchOn = () => (p.research ?? []).some((t) => shownOn(p, t));
  const wasOn = research && !command && researchOn();
  // Sent now, it would be answered as a normal chat.
  if (research && !command && !wasOn && p.research?.some((t) => t.menu)) return lost;
  if (command) {
    if (!commandShown(p) && !(await typeCommand(p))) return lost;
    appendText(first(p.composer)!, ` ${text}`);
    if (!commandShown(p)) {
      await clearText(first(p.composer)!);
      return lost;
    }
  } else if (wasOn && p.research!.some((t) => composer.contains(modeChip(p, t) ?? null))) {
    // The chip sits inside the message box, so replacing its content would turn research off.
    appendText(composer, ` ${text}`);
  } else await typeInto(composer, text);
  const button = await waitFor(() => {
    const b = first(p.send);
    return b && !disabled(b) ? b : undefined;
  }, 3000);
  if (wasOn && !researchOn()) {
    await clearText(first(p.composer) ?? composer);
    return lost;
  }
  if (button) click(button);
  else pressKey(composer, 'Enter');
  const accepted = () => all(p.user).length > before.users || location.href !== before.url || !!first(p.stop);
  // Some sites hold a message until their tab is in view: Gemini in a tab never seen, Z.ai for its check of every send.
  const held = document.hidden;
  await waitFor(accepted, held ? 4000 : 12000);
  // Only text still sitting in the box proves nothing was sent. Anything else counts as sent.
  const box = first(p.composer);
  if (!accepted() && box && textOf(box).trim().length > 0) {
    if (held) return { ok: false, held };
    return { ok: false, error: `${p.name} did not accept the message.` };
  }
  return { ok: true };
}

export function approvePlan(p: ProviderConfig): ActionResult {
  const button = p.approvePlan && planButton(p);
  if (!button) return { ok: false, error: 'Start button not found.' };
  click(button);
  return { ok: true };
}

export async function stop(p: ProviderConfig): Promise<ActionResult> {
  const frame = reportFrame(p);
  // Just after a send, the button may not be there yet.
  const button = await waitFor(() => first(p.stop), frame ? 0 : 3000);
  // A frozen page keeps it switched off.
  if (button && disabled(button)) return { ok: false, error: 'Stop button is off.', frame };
  if (button) click(button);
  return { ok: true, frame };
}

/** Not a tab: Mistral's "Work" tab leads to the open chat too. */
const rowLink = (path: string) =>
  [...document.querySelectorAll('a[href]:not([role="tab"])')].find((a) => new URL(a.getAttribute('href')!, location.origin).pathname === path);

/** The menu button of this chat's own sidebar row. Never a neighbouring chat's. */
function rowMenu(path: string, chatPath: RegExp): HTMLElement | undefined {
  const isChatLink = (a: Element) => chatPath.test(new URL(a.getAttribute('href')!, location.origin).pathname);
  const link = rowLink(path);
  if (!link) {
    // Rows that are not links, as on Z.ai: only the one row marked as the open chat.
    const open = [...document.querySelectorAll('li [aria-current="page"]')].filter((el) => !el.matches('a[href]'));
    const menus = open.length === 1 ? open[0]!.closest('li')!.querySelectorAll<HTMLElement>('[aria-haspopup="menu"]') : [];
    return menus.length === 1 ? menus[0] : undefined;
  }
  let row: Element | null | undefined = link;
  for (let depth = 0; row && depth < 6; depth++, row = row.parentElement) {
    const links = [...row.querySelectorAll('a[href]')].filter(isChatLink);
    if (links.some((a) => a !== link)) return undefined;
    // Rows can hold other buttons, such as Pin. The menu is the one that opens something.
    const button = row.querySelector('[aria-haspopup="menu"],[aria-haspopup="true"]') ?? row.querySelector('button,[role="button"]');
    if (button && button !== link) return button as HTMLElement;
  }
  return undefined;
}

export async function deleteChat(p: ProviderConfig, chatUrl: string): Promise<ActionResult> {
  const path = new URL(chatUrl).pathname;
  if (!p.chatPath.test(path)) return { ok: false, error: 'Not a saved chat address.' };
  await waitFor(() => first(p.composer) ?? (closePopup(p), undefined), 10000);
  const signedOut = () => {
    const now = snapshot(p);
    return now.captcha || now.login !== 'ok';
  };
  if (signedOut()) return { ok: false, error: `${p.name}: sign in first.` };
  // A redirect means the chat is gone, or that it belongs to another account. Only the user can tell which.
  const missing = { ok: false, error: `${p.name} did not open this chat. It may already be deleted, or belong to another account.` };
  if (location.pathname !== path) return missing;
  let menu = await waitFor(() => rowMenu(path, p.chatPath), 5000);
  if (location.pathname !== path) return missing;
  if (!menu) {
    // The open chat's own menu only: never one in a list of chats, and never a guess between several.
    const header = all(p.chatMenu).filter((el) => !el.closest(SIDEBAR));
    if (header.length === 1) menu = header[0];
  }
  if (!menu) return { ok: false, error: `${p.name}: chat menu not found.` };
  // Other chats' rows can hold delete buttons of their own: only an entry that this menu brought up counts.
  const listed = !!rowLink(path);
  const entries = `${CLICKABLE},[role="menu"] [class*="menu-option" i]`;
  const before = new Set(document.querySelectorAll(entries));
  click(menu);
  const item = await waitFor(() => byText(DELETE, document, entries, (el) => !before.has(el) && (!!el.closest('[role="menu"]') || !el.closest('li'))), 3000);
  if (!item) {
    closeMenus();
    return { ok: false, error: `${p.name}: delete option not found.` };
  }
  click(item);
  const confirm = await waitFor(() => {
    for (const dialog of document.querySelectorAll('[role="dialog"],[role="alertdialog"],.modal,[class*="modal" i]')) {
      const b = byText(/^(delete|confirm|yes|删除|确定)\b/i, dialog);
      if (b && b !== item) return b;
    }
    return undefined;
  }, 3000);
  if (confirm) click(confirm);
  // Gemini can stay on the deleted chat's address in a hidden tab. Its row leaving the list, for good, says the same.
  let unlisted = 0;
  const gone = await waitFor(() => {
    unlisted = listed && !rowLink(path) ? unlisted + 1 : 0;
    return location.pathname !== path || unlisted >= 10;
  }, 8000);
  return gone ? { ok: true } : { ok: false, unsure: true, error: `${p.name}: could not confirm the chat was deleted.` };
}
