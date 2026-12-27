// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as adapter from '../../src/adapter/adapter';
import { listenInFrame, markFrame, readFrame } from '../../src/adapter/frame';
import { withFrame } from '../../src/core/host';
import { PROVIDERS } from '../../src/providers/config';
import { FRAMES, MATCHES, SITES } from '../../src/providers/matches';
import { snap } from './helpers';

vi.mock('wxt/browser', () => ({ browser: {} }));

const page = (html: string) => (document.body.innerHTML = html);
const plan = '<div><h2>Plan</h2><p>Step one</p></div><button>Stop research</button>';
const report = `<div>Research completed in 3m</div><button aria-haspopup="menu">Export</button>
  <div role="button"><div><h1>Title</h1><p>Text with <a href="https://example.org/x">a source</a>.</p><h2>Part</h2></div></div>`;
const tell = (key: unknown) => window.dispatchEvent(new MessageEvent('message', { data: { type: 'hydrascope:frame', key } }));

beforeEach(() => page(''));

describe('reading a report frame', () => {
  it('waits while the plan is on screen', () => {
    page(plan);
    expect(readFrame('x')).toEqual({ generating: true, markdown: '', sources: [] });
  });
  it('reads the finished report without the controls around it', () => {
    page(report);
    const read = readFrame('x')!;
    expect(read.generating).toBe(false);
    expect(read.markdown).toMatch(/^# Title/);
    expect(read.markdown).toContain('## Part');
    expect(read.markdown).not.toMatch(/Export|completed/);
    expect(read.sources).toEqual([{ title: 'a source', url: 'https://example.org/x' }]);
  });
  it('does not take a heading for a report before it can be exported', () => {
    page('<div><h2>Plan</h2></div>');
    expect(readFrame('x')).toMatchObject({ generating: false, markdown: '' });
  });
  it('leaves the answer to the inner frame', () => {
    page('<iframe></iframe>');
    expect(readFrame('x')).toBeUndefined();
  });
});

describe('commands to a frame', () => {
  it('answers only to its own key', () => {
    page(report);
    const answer = listenInFrame();
    expect(answer({ cmd: 'readFrame' })).toBeUndefined();
    expect(answer({ cmd: 'readFrame', key: 'a' })).toBeUndefined();
    tell(7);
    tell('a');
    expect(answer({ cmd: 'readFrame', key: 'b' })).toBeUndefined();
    expect(answer({ cmd: 'readFrame', key: 'a' })).toMatchObject({ markdown: expect.stringContaining('# Title') });
  });
  it('hears its key again after the page it is in was rewritten', () => {
    page(report);
    const added = vi.spyOn(window, 'addEventListener');
    const answer = listenInFrame();
    const [, heed] = added.mock.calls.at(-1)!;
    window.removeEventListener('message', heed as EventListener);
    tell('a');
    expect(answer({ cmd: 'readFrame', key: 'a' })).toBeUndefined();
    tell('a');
    expect(answer({ cmd: 'readFrame', key: 'a' })).toMatchObject({ generating: false });
    added.mockRestore();
  });
  it('stops research once asked, and only when it is running', () => {
    page(plan);
    const answer = listenInFrame();
    tell('a');
    const pressed = vi.fn();
    document.querySelector('button')!.addEventListener('click', pressed);
    expect(answer({ cmd: 'stopFrame', key: 'a' })).toEqual({ ok: true });
    expect(pressed).toHaveBeenCalledTimes(1);
    page(report);
    expect(answer({ cmd: 'stopFrame', key: 'a' })).toBeUndefined();
  });
});

describe('the chat page', () => {
  const user = '<div data-message-author-role="user">q</div>';
  const frame = '<div data-response-body><iframe title="Deep research"></iframe></div>';
  it('points at the frame below our last message, with a key that stays the same', () => {
    page(user + frame);
    // The test page does not load frames.
    const post = vi.fn();
    Object.defineProperty(document.querySelector('iframe'), 'contentWindow', { value: { postMessage: post } });
    const key = adapter.snapshot(PROVIDERS.chatgpt).frame;
    expect(key).toBeTruthy();
    expect(adapter.snapshot(PROVIDERS.chatgpt).frame).toBe(key);
    expect(post).toHaveBeenLastCalledWith({ type: 'hydrascope:frame', key }, '*');
  });
  it('ignores the report of an earlier question', () => {
    page(user + frame + user);
    expect(adapter.snapshot(PROVIDERS.chatgpt).frame).toBeUndefined();
  });
  it('has no key without a frame', () => expect(markFrame(undefined)).toBeUndefined());
});

describe('withFrame', () => {
  it('replaces the reply only once there is a report', () => {
    const base = snap({ replyMarkdown: '' });
    expect(withFrame(base)).toBe(base);
    expect(withFrame(base, { generating: true, markdown: '', sources: [] })).toMatchObject({ generating: true, replyMarkdown: '' });
    const sources = [{ title: 'a', url: 'https://example.org' }];
    expect(withFrame(base, { generating: false, markdown: '# R', sources })).toMatchObject({ generating: false, replyMarkdown: '# R', sources });
  });
});

it('asks access to the frames but never treats them as a chat site', () => {
  expect(MATCHES).toEqual([...SITES, ...FRAMES]);
  expect(SITES.some((s) => s.includes('oaiusercontent'))).toBe(false);
});
