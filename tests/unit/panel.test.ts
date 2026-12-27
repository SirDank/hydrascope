// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import * as adapter from '../../src/adapter/adapter';
import { PROVIDERS } from '../../src/providers/config';

const p = PROVIDERS.gemini;
const page = (html: string) => (document.body.innerHTML = html);
const ask = '<user-query>q</user-query>';
const card = (title: string, state = 'completed selected') =>
  `<model-response><div class="markdown">I've completed your research.<gem-processing-card class="${state}"><span class="card-title">${title}</span></gem-processing-card></div></model-response>`;
const link = (url: string, title: string) => `<a href="${url}"><div data-test-id="domain-name">site</div>${title}<span> Opens in a new window</span></a>`;
const panel = (title: string) => `<deep-research-immersive-panel><h2 class="title-text">${title}</h2>
  <div class="markdown"><h1>${title} report</h1><p>One.<source-footnote><sup data-turn-source-index="2"></sup></source-footnote> Two.<sup data-turn-source-index="9"></sup></p></div>
  <div class="used-sources">${link('https://a.example/1', 'First')}${link('https://b.example/2', 'Second')}</div>
  <div class="unused-sources">${link('https://c.example/3', 'Third')}</div></deep-research-immersive-panel>`;

beforeEach(() => page(''));

describe('a report in a side panel', () => {
  it('is read with its citations and the sources it used', () => {
    page(ask + card('A') + panel('A'));
    const s = adapter.snapshot(p);
    expect(s.reportClosed).toBe(false);
    expect(s.replyMarkdown).toMatch(/^# A report/);
    expect(s.replyMarkdown).toContain('One. [2](https://b.example/2) Two.');
    expect(s.replyMarkdown).not.toContain('completed your research');
    expect(s.sources).toEqual([{ title: 'First', url: 'https://a.example/1' }, { title: 'Second', url: 'https://b.example/2' }]);
  });
  it('is reported as closed, never as the note in the chat', () => {
    page(ask + card('A'));
    expect(adapter.snapshot(p)).toMatchObject({ reportClosed: true, replyMarkdown: '' });
  });
  it('is not taken from the panel of another report', () => {
    page(ask + card('A') + ask + card('B') + panel('A'));
    expect(adapter.snapshot(p)).toMatchObject({ reportClosed: true, replyMarkdown: '' });
  });
  it('does not hide a later answer', () => {
    page(`${ask + card('A')}${ask}<model-response><div class="markdown"><p>Later</p></div></model-response>${panel('A')}`);
    expect(adapter.snapshot(p)).toMatchObject({ reportClosed: false, replyMarkdown: 'Later' });
  });
  it('is left alone while research runs', () => {
    page(ask + card('A', ''));
    expect(adapter.snapshot(p).reportClosed).toBe(false);
  });
  it('is opened by its card, once', () => {
    page(ask + card('A', 'completed'));
    let clicks = 0;
    const el = document.querySelector('gem-processing-card')!;
    el.addEventListener('click', () => { clicks++; el.classList.add('selected'); });
    adapter.openReport(p);
    adapter.openReport(p);
    expect(clicks).toBe(1);
  });
});
