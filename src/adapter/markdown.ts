import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { FULL_CODE, readCode } from './code';

const service = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
service.use(gfm);
service.remove(['script', 'style', 'button', 'noscript', 'textarea']);
service.addRule('svg', { filter: (node) => node.nodeName.toLowerCase() === 'svg', replacement: () => '' });
service.addRule('image', {
  filter: 'img',
  replacement: (_c, node) => {
    const alt = (node as Element).getAttribute('alt')?.trim();
    return alt ? `[image: ${alt}]` : '';
  },
});

const CONTROLS = 'button,[role="button"]:not(a),[role="toolbar"],[role="status"]';
const PROSE = 'p,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote';

/** Sites wrap code in a box with the language and buttons above it, and not all of them use <code>. */
function plainCode(root: Element): void {
  for (const code of root.querySelectorAll('pre,.cm-content')) {
    const lines = [...code.querySelectorAll('.cm-line')];
    let text = lines.length ? lines.map((l) => l.textContent).join('\n') : (code.textContent ?? '');
    const full = code.closest(`[${FULL_CODE}]`)?.getAttribute(FULL_CODE);
    if (full) text = full;
    else if (code.querySelector('.cm-gap')) text += '\n[Hydrascope: the page did not show the rest of this code. Copy it from the chat.]';
    let box: Element = code;
    let label = '';
    // Climb while the parent adds nothing but a short label.
    for (let up = box.parentElement; up && up !== root && !up.matches('li,td,blockquote'); up = up.parentElement) {
      if (up.querySelectorAll('pre,.cm-content').length > 1 || up.querySelector(PROSE)) break;
      const rest = (up.textContent ?? '').replace(code.textContent ?? '', '').trim();
      if (rest.length > 20) break;
      box = up;
      label = rest;
    }
    const named = code.querySelector('[class*="language-"]')?.className.match(/language-([\w+#-]+)/)?.[1];
    const pre = document.createElement('pre');
    const inner = document.createElement('code');
    const language = named ?? (/^[\w+#.-]+$/.test(label) ? label.toLowerCase() : '');
    if (language) inner.className = `language-${language}`;
    inner.textContent = text.replace(/\n$/, '');
    pre.append(inner);
    box.replaceWith(pre);
  }
}

const unwrap = (el: Element) => el.replaceWith(...el.childNodes);

/** Paragraphs inside table cells break the table; a lone one inside a list item spreads the list out. */
function flatten(root: Element): void {
  for (const cell of root.querySelectorAll('th,td')) {
    for (const block of cell.querySelectorAll('p,div')) {
      block.append(' ');
      unwrap(block);
    }
  }
  for (const item of root.querySelectorAll('li')) {
    const own = [...item.querySelectorAll('p')].filter((p) => p.closest('li') === item);
    if (own.length !== 1) continue;
    let up = own[0]!.parentElement!;
    unwrap(own[0]!);
    while (up !== item && up.matches('div')) {
      const next = up.parentElement!;
      unwrap(up);
      up = next;
    }
  }
}

export function toMarkdown(element: Element, strip: string[] = []): string {
  if (element.querySelector('.cm-content')) readCode();
  const copy = element.cloneNode(true) as Element;
  // Sortable tables, as on Mistral, have a button around each heading.
  copy.querySelectorAll('th button').forEach((b) => b.textContent?.trim() && unwrap(b));
  for (const selector of [...strip, CONTROLS, '.sr-only']) copy.querySelectorAll(selector).forEach((n) => n.remove());
  plainCode(copy);
  flatten(copy);
  return service.turndown(copy as HTMLElement).replace(/\n[ \t]+(?=\n)/g, '\n').trim();
}

export function sourcesOf(element: Element, ownHost: string): { title: string; url: string }[] {
  const seen = new Map<string, string>();
  element.querySelectorAll('a[href^="http"]').forEach((a) => {
    const url = a.getAttribute('href')!;
    let host: string;
    try {
      host = new URL(url).host;
    } catch {
      return;
    }
    if (host === ownHost || seen.has(url)) return;
    const whole = (a.textContent ?? '').replace(/\s+/g, ' ').trim();
    // Source cards put the site right behind the title.
    const site = host.replace(/^www\./, '');
    const text = (whole.endsWith(site) && whole.slice(0, -site.length).trim()) || whole;
    // A bare citation number says nothing.
    seen.set(url, text.length > 2 && !/^\W*\d+\W*$/.test(text) ? text.slice(0, 120) : host);
  });
  return [...seen].map(([url, title]) => ({ title, url }));
}
