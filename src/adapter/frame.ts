/**
 * ChatGPT shows deep research in a frame from another address, which its own page cannot read. A second copy of this
 * code runs inside that frame. A chat can hold several, so the page marks the one it means with a key, and only the
 * frame holding that key answers the background.
 */
import type { FrameReport } from '../types';
import { byText, click, visible } from './dom';
import { sourcesOf, toMarkdown } from './markdown';

const MARK = 'hydrascope:frame';
const keys = new WeakMap<Element, string>();

/** Runs in the chat page. The key for the frame, or undefined when there is none. */
export function markFrame(frame: HTMLIFrameElement | undefined): string | undefined {
  if (!frame?.contentWindow) return undefined;
  const key = keys.get(frame) ?? crypto.randomUUID();
  keys.set(frame, key);
  // Sent every time: the frame may have loaded, or loaded again, since.
  frame.contentWindow.postMessage({ type: MARK, key }, '*');
  return key;
}

const STOP = /^stop( research)?$/i;
/** Only a finished report can be exported. Until then the frame shows a plan, which has a heading too. */
const FINISHED = /^export$/i;

/** What this frame shows. Undefined for the wrapper around the real content. */
export function readFrame(host: string): FrameReport | undefined {
  const generating = !!byText(STOP);
  const finished = !generating && !!byText(FINISHED);
  if (!generating && !finished && document.querySelector('iframe')) return undefined;
  // The report has no name of its own, but it is the one place with real headings.
  const report = finished ? [...document.querySelectorAll('h1,h2,h3')].find(visible)?.parentElement : undefined;
  return { generating, markdown: report ? toMarkdown(report) : '', sources: report ? sourcesOf(report, host) : [] };
}

/** Runs inside the frame. Returns what answers a command, or undefined when the command is not for this frame. */
export function listenInFrame(): (command: { cmd: string; key?: string }) => unknown {
  let mine: string | undefined;
  const heed = (event: MessageEvent) => {
    const data = event.data as { type?: string; key?: string } | null;
    if (data?.type !== MARK || typeof data.key !== 'string') return;
    mine = data.key;
    // The report is one frame further in.
    for (const inner of document.querySelectorAll('iframe')) inner.contentWindow?.postMessage(data, '*');
  };
  addEventListener('message', heed);
  return ({ cmd, key }) => {
    // Repeated, because ChatGPT writes its page into this frame later, which removes every listener set before.
    addEventListener('message', heed);
    if (!key || key !== mine) return undefined;
    if (cmd === 'readFrame') return readFrame(location.host);
    const button = cmd === 'stopFrame' && byText(STOP);
    if (!button) return undefined;
    click(button);
    return { ok: true };
  };
}
