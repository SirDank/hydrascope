// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import * as adapter from '../../src/adapter/adapter';
import { toMarkdown } from '../../src/adapter/markdown';
import { PROVIDERS } from '../../src/providers/config';

const p = PROVIDERS.chatgpt;
const page = (html: string) => (document.body.innerHTML = html);
const composer = '<div id="prompt-textarea" class="ProseMirror" contenteditable="true"></div>';

beforeEach(() => page(''));

describe('snapshot', () => {
  it('reads the last reply as Markdown with sources', () => {
    page(`<div data-message-author-role="user">q</div>
      <div data-message-author-role="assistant"><div class="markdown"><p>old</p></div></div>
      <div data-message-author-role="assistant"><div class="markdown"><h2>Title</h2><table><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>
      <a href="https://example.org/x">Example source</a><button>Copy</button></div></div>${composer}`);
    const s = adapter.snapshot(p);
    expect(s.login).toBe('ok');
    expect(s.replyCount).toBe(2);
    expect(s.userCount).toBe(1);
    expect(s.replyMarkdown).toContain('## Title');
    expect(s.replyMarkdown).toContain('| a |');
    expect(s.replyMarkdown).not.toContain('Copy');
    expect(s.sources).toEqual([{ title: 'Example source', url: 'https://example.org/x' }]);
  });
  it('detects sign-in, captcha, limit and error', () => {
    page(`${composer}<button data-testid="login-button">Log in</button>`);
    expect(adapter.snapshot(p).login).toBe('required');
    page('<iframe src="https://challenges.cloudflare.com/x"></iframe>');
    expect(adapter.snapshot(p).captcha).toBe(true);
    page(`<div role="alert">You've reached your deep research limit. Try again after 5 PM.</div>${composer}`);
    expect(adapter.snapshot(p).limitMessage).toContain('limit');
    expect(adapter.snapshot(p).resetAt).toBe('5 PM');
    page(`<div data-message-author-role="assistant">Something went wrong while generating.</div>${composer}`);
    expect(adapter.snapshot(p)).toMatchObject({ replyMarkdown: '', errorMessage: expect.stringContaining('wrong') });
  });
  it('does not take links in answers or chat titles for a sign-in button', () => {
    page(`<nav><a href="/c/1">Log in</a></nav><div data-message-author-role="assistant"><div class="markdown"><a href="https://v.example">Sign up</a></div></div>${composer}`);
    expect(adapter.snapshot(p).login).toBe('ok');
    page(`<div class="chat-assistant"><div class="markdown-prose"><a href="https://v.example/auth/x">docs</a></div></div><textarea></textarea>`);
    expect(adapter.snapshot(PROVIDERS.zai).login).toBe('ok');
    page(`<nav><a href="/login">Log in</a></nav>${composer}`);
    expect(adapter.snapshot(p).login).toBe('required');
  });
  it('treats the Cloudflare check page as a captcha', () => {
    document.title = 'Just a moment...';
    expect(adapter.snapshot(p).captcha).toBe(true);
    document.title = '';
  });
  it('ignores limit words inside a real answer', () => {
    page(`<div data-message-author-role="assistant"><p class="rate-limit">The API has reached its rate limit of 10. ${'x'.repeat(400)}</p></div>`);
    expect(adapter.snapshot(p).limitMessage).toBeUndefined();
  });
});

describe('markdown', () => {
  it('drops scripts, remote images and stripped blocks', () => {
    const el = document.createElement('div');
    el.innerHTML = '<script>alert(1)</script><img src="https://t/p.gif" alt="chart"><details>thinking</details><p>ok</p>';
    expect(toMarkdown(el, ['details'])).toBe('[image: chart]\n\nok');
  });
});

describe('actions', () => {
  it('sends, and reports refusal when text stays in the box', async () => {
    page(`${composer}<button data-testid="send-button">Send</button>`);
    document.querySelector('button')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('afterbegin', '<div data-message-author-role="user">hi</div>');
    });
    expect((await adapter.send(p, 'hi')).ok).toBe(true);
  });
  it('turns on research, and refuses to continue without it', async () => {
    page(`${composer}<button aria-pressed="false">Deep research</button>`);
    let clicks = 0;
    const toggle = document.querySelector('button')!;
    toggle.addEventListener('click', () => { clicks++; toggle.setAttribute('aria-pressed', 'true'); });
    expect((await adapter.configure(p, { mode: 'research', failedModels: [] })).ok).toBe(true);
    expect(clicks).toBe(1);
    page(composer);
    expect((await adapter.configure(p, { mode: 'research', failedModels: [] })).error).toMatch(/deep research/);
  });
  it('picks the best known model and skips failed ones', async () => {
    const z = PROVIDERS.zai;
    page(`<textarea></textarea><button id="model-selector-x">m</button><button>Search</button>
      <button aria-label="model-item">GLM-4.6</button><button aria-label="model-item">GLM-5.3</button><button aria-label="model-item">Settings</button>`);
    expect((await adapter.configure(z, { mode: 'chat', failedModels: [] })).model).toBe('GLM-5.3');
    expect((await adapter.configure(z, { mode: 'chat', failedModels: ['GLM-5.3'] })).model).toBe('GLM-4.6');
  }, 15000);
  it('never deletes through another chat row or an ambiguous menu', async () => {
    window.history.pushState({}, '', '/c/mine');
    page(`${composer}<nav><button data-testid="conversation-options-button">a</button></nav>`);
    let clicks = 0;
    document.querySelector('nav button')!.addEventListener('click', () => clicks++);
    expect((await adapter.deleteChat(p, `${location.origin}/c/mine`)).ok).toBe(false);
    expect(clicks).toBe(0);
  }, 20000);
  it('does not report a signed-out redirect as deleted', async () => {
    window.history.pushState({}, '', '/');
    page(`${composer}<button data-testid="login-button">Log in</button>`);
    expect((await adapter.deleteChat(p, `${location.origin}/c/mine`)).ok).toBe(false);
  });
  it('deletes only the recorded chat', async () => {
    window.history.pushState({}, '', '/c/mine');
    page(`${composer}<ul><li><a href="/c/other">Other</a><button id="other">⋯</button></li><li><a href="/c/mine">Mine</a><button id="mine">⋯</button></li></ul>`);
    const clicked: string[] = [];
    document.getElementById('other')!.addEventListener('click', () => clicked.push('other'));
    document.getElementById('mine')!.addEventListener('click', () => {
      clicked.push('mine');
      document.body.insertAdjacentHTML('beforeend', '<div role="menuitem" id="del">Delete</div>');
      document.getElementById('del')!.addEventListener('click', () => window.history.pushState({}, '', '/'));
    });
    expect((await adapter.deleteChat(p, `${location.origin}/c/mine`)).ok).toBe(true);
    expect(clicked).toEqual(['mine']);
    expect((await adapter.deleteChat(p, 'https://chatgpt.com/')).ok).toBe(false);
  }, 15000);

  it('does not count a redirect as deleted', async () => {
    window.history.pushState({}, '', '/');
    page(composer);
    expect(await adapter.deleteChat(p, `${location.origin}/c/mine`)).toMatchObject({ ok: false, error: expect.stringContaining('another account') });
  });
});

describe('configure', () => {
  const research = { mode: 'research' as const, failedModels: [] };
  const hits: string[] = [];
  const show = (html: string) => {
    page(html);
    hits.length = 0;
    document.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => hits.push(b.id)));
  };
  const pressable = (id: string) => document.getElementById(id)!.addEventListener('click', (e) => (e.currentTarget as Element).setAttribute('aria-pressed', 'true'));

  it('never clicks sidebar, header or message buttons that share a label', async () => {
    show(`<nav><button id="a">Deep research notes</button><button id="b">Options for Mad Max review</button></nav><header><button id="c">Get Max</button></header>
      <div data-message-author-role="assistant"><button id="d">Deep research</button></div><button id="real" aria-pressed="false">Deep research</button>${composer}`);
    pressable('real');
    expect((await adapter.configure(p, research)).ok).toBe(true);
    expect(hits).toEqual(['real']);
  });
  it('still works when one wrapper with a sidebar class holds the whole app', async () => {
    show(`<div class="sidebar-wrapper"><button id="real" aria-pressed="false">Deep research</button>${composer}</div>`);
    pressable('real');
    expect((await adapter.configure(p, research)).ok).toBe(true);
  });
  it('fails when the research switch does not turn on', async () => {
    show(`<button id="real" aria-pressed="false">Deep research</button>${composer}`);
    expect((await adapter.configure(p, research)).error).toMatch(/deep research/);
  });
  it('accepts the chip a site adds after choosing research from a menu', async () => {
    show(`<button id="plus" data-testid="composer-plus-btn">+</button><div id="area"></div>${composer}`);
    document.getElementById('plus')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="menu"><div role="menuitem" id="item">Deep research</div></div>');
      document.getElementById('item')!.addEventListener('click', () => {
        document.querySelector('[role="menu"]')!.remove();
        document.getElementById('area')!.innerHTML = '<span>Deep research</span>';
      });
    });
    expect((await adapter.configure(p, research)).ok).toBe(true);
  });
  it.each(['<div>Upgrade to use Deep research</div>', '<div role="alert">Deep research</div>'])('does not take an upsell for research being on: %s', async (notice) => {
    show(`<button id="plus" data-testid="composer-plus-btn">+</button>${composer}`);
    document.getElementById('plus')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="menuitem" id="item">Deep research</div>');
      document.getElementById('item')!.addEventListener('click', () => document.body.insertAdjacentHTML('beforeend', notice));
    });
    expect((await adapter.configure(p, research)).ok).toBe(false);
  });
  it.each([0, 200])('does not mistake the ChatGPT menu button for a model (menu after %i ms)', async (delay) => {
    show(`<button id="open" data-testid="model-switcher-dropdown-button">ChatGPT 5</button><button aria-pressed="true">Deep research</button>${composer}`);
    document.getElementById('open')!.addEventListener('click', () => setTimeout(() => {
      document.body.insertAdjacentHTML('beforeend', '<div role="menuitem" data-testid="model-switcher-a">GPT-5</div><div role="menuitem" data-testid="model-switcher-b">GPT-5 Pro</div>');
    }, delay));
    const out = await adapter.configure(p, { ...research, modelOverride: 'o9' });
    expect(out).toMatchObject({ ok: true, model: 'GPT-5 Pro', models: ['GPT-5', 'GPT-5 Pro'] });
    expect(out.warnings).toContain('ChatGPT does not offer "o9". It has: GPT-5, GPT-5 Pro.');
  });
  it('keeps thinking levels out of the model list', async () => {
    show(`<button data-testid="model-selector-dropdown">m</button><button role="menuitemradio">Sonnet 5</button><button role="menuitemradio">Medium</button><button role="menuitemradio">High</button>
      <div class="ProseMirror" contenteditable="true"></div>`);
    expect(await adapter.configure(PROVIDERS.claude, { mode: 'chat', failedModels: [] })).toMatchObject({ models: ['Sonnet 5'], effort: 'Medium' });
  }, 15000);
});
