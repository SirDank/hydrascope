export const CLICKABLE =
  'button,[role="button"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],[role="option"],[role="switch"],[role="checkbox"],[aria-pressed]';

const timer = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let elsewhere: ((ms: number) => Promise<unknown>) | undefined;

/** Browsers slow the timers of a long-hidden tab to one a minute. `wait` must run outside the page. */
export const useHiddenTimer = (wait: typeof elsewhere) => {
  elsewhere = wait;
};

export function sleep(ms: number): Promise<void> {
  if (!elsewhere || !document.hidden) return timer(ms);
  const never = new Promise<void>(() => {});
  return Promise.race([timer(ms), elsewhere(ms).then(() => {}, () => never)]);
}

/** In a background tab closing animations never finish, so closed menus stay in the page.
 * A reopened one can even keep `data-ending-style`, so that says nothing. */
const CLOSED = ['menu', 'listbox', 'dialog'].map((role) => `[role="${role}"][data-state="closed"]`).join() + ',[data-closed]';

/** An open menu marks everything around it hidden to screen readers, and in a background tab the mark stays after it closes. */
const BEHIND_MENU = '[data-aria-hidden],[data-base-ui-inert]';

/** Layout-independent visibility: background tabs do not render, so sizes cannot be trusted. */
export function visible(el: Element): boolean {
  for (let n: Element | null = el; n; n = n.parentElement) {
    if (n.hasAttribute('hidden') || n.matches(CLOSED)) return false;
    if (n.getAttribute('aria-hidden') === 'true' && !n.matches(BEHIND_MENU)) return false;
    const style = (n as HTMLElement).style;
    if (style?.display === 'none' || style?.visibility === 'hidden') return false;
  }
  return true;
}

function query(selector: string, root: ParentNode): Element[] {
  try {
    return [...root.querySelectorAll(selector)];
  } catch {
    return []; // an engine without :has()
  }
}

/** Matches of the first selector that matches anything, outermost elements only. */
export function all(selectors: string[], root: ParentNode = document): HTMLElement[] {
  for (const selector of selectors) {
    const found = query(selector, root).filter(visible);
    if (found.length) {
      return found.filter((el) => !found.some((o) => o !== el && o.contains(el))) as HTMLElement[];
    }
  }
  return [];
}

/** `closest` for a list of selectors, skipping any this engine cannot parse. */
export const within = (el: Element, selectors: string[]) =>
  selectors.some((selector) => {
    try {
      return !!el.closest(selector);
    } catch {
      return false;
    }
  });

export const first = (selectors: string[], root: ParentNode = document) => all(selectors, root)[0];

/** Visible text. `innerText` keeps a name apart from the description under it; `textContent` would join them. */
export const nameOf = (el: Element) => ((el as HTMLElement).innerText || el.textContent || '').replace(/\s+/g, ' ').trim();

export const labelOf = (el: Element) => (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim() || nameOf(el);

/** A clickable element whose visible text or aria-label matches. Short labels only, so content never matches. */
export function byText(
  pattern: RegExp, root: ParentNode = document, selector = CLICKABLE, accept: (el: Element) => boolean = () => true,
): HTMLElement | undefined {
  return query(selector, root).find((el) => {
    if (!visible(el) || !accept(el)) return false;
    const names = [labelOf(el), nameOf(el)];
    return names.some((n) => n.length > 0 && n.length <= 40 && pattern.test(n));
  }) as HTMLElement | undefined;
}

export const disabled = (el: Element) =>
  (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('disabled');

export function click(el: HTMLElement): void {
  const init = { bubbles: true, cancelable: true, composed: true, button: 0 };
  const Pointer = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
  // Submenus open on hover.
  for (const type of ['pointerover', 'pointerenter', 'pointermove']) el.dispatchEvent(new Pointer(type, init));
  for (const type of ['mouseover', 'mouseenter', 'mousemove']) el.dispatchEvent(new MouseEvent(type, init));
  el.dispatchEvent(new Pointer('pointerdown', init));
  el.dispatchEvent(new MouseEvent('mousedown', init));
  el.dispatchEvent(new Pointer('pointerup', init));
  el.dispatchEvent(new MouseEvent('mouseup', init));
  el.click();
}

/** Open a menu and wait for what is wanted in it. An open menu is left alone: another click would close it. */
export async function openMenu<T>(el: HTMLElement, wanted: () => T | undefined | false, timeout = 1500): Promise<T | undefined> {
  if (el.getAttribute('aria-expanded') !== 'true') click(el);
  // Some submenus take the hover as open and the click as close. A second, plain click opens them.
  if (el.matches('[role^="menuitem"]') && !(await waitFor(wanted, 700)) && el.isConnected) el.click();
  return waitFor(wanted, timeout);
}

const KEY_CODES: Record<string, number> = { Backspace: 8, Enter: 13, Escape: 27, End: 35, ArrowRight: 39 };

export function pressKey(el: Element, key: string): void {
  const init = { key, code: key, keyCode: KEY_CODES[key], bubbles: true, cancelable: true };
  el.dispatchEvent(new KeyboardEvent('keydown', init));
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}

export const textOf = (el: HTMLElement) =>
  isField(el) ? el.value : (el.textContent ?? '');

type Field = HTMLTextAreaElement | HTMLInputElement;
const isField = (el: HTMLElement): el is Field => el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;

function setValue(el: Field, text: string): void {
  el.focus();
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, text);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
}

/** Lexical editors, such as Kimi's, drop line breaks from typed text but keep them in pasted text. */
function paste(el: HTMLElement, text: string): boolean {
  if (!el.hasAttribute('data-lexical-editor') || typeof DataTransfer !== 'function') return false;
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  return !el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
}

/** Put text into a textarea or rich editor so the page's framework notices. */
export async function typeInto(el: HTMLElement, text: string): Promise<void> {
  if (isField(el)) return setValue(el, text);
  el.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(el);
  selection?.removeAllRanges();
  selection?.addRange(range);
  // Some editors follow the selection, and show new text, only a moment later.
  await sleep(50);
  // execCommand is deprecated but remains the one input path rich editors accept from scripts.
  const inserted = paste(el, text) || (typeof document.execCommand === 'function' && document.execCommand('insertText', false, text));
  if (inserted && (await waitFor(() => textOf(el).trim(), 1000, 50))) return;
  el.replaceChildren(
    ...text.split('\n').map((line) => {
      const p = document.createElement('p');
      p.textContent = line;
      return p;
    }),
  );
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
}

export async function clearText(el: HTMLElement): Promise<void> {
  if (isField(el)) return setValue(el, '');
  el.focus();
  window.getSelection()?.selectAllChildren(el);
  await sleep(50);
  if (typeof document.execCommand !== 'function' || !document.execCommand('delete')) el.replaceChildren();
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
  await sleep(50);
  // Kimi's editor puts the text back, but does listen to the key.
  if (textOf(el).trim()) pressKey(el, 'Backspace');
}

/** Add text after what a rich editor already holds. */
export function appendText(el: HTMLElement, text: string): void {
  el.focus();
  const selection = window.getSelection();
  selection?.selectAllChildren(el);
  selection?.collapseToEnd();
  if (typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)) return;
  (el.lastElementChild ?? el).append(text);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
}

export async function waitFor<T>(get: () => T | undefined | false, timeout = 5000, every = 100): Promise<T | undefined> {
  // The site's own timers are slow too while its tab is hidden.
  const end = Date.now() + timeout * (document.hidden ? 2 : 1);
  for (;;) {
    const value = get();
    if (value) return value;
    if (Date.now() >= end) return undefined;
    await sleep(every);
  }
}
