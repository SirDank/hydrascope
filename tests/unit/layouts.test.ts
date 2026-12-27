// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as adapter from '../../src/adapter/adapter';
import { shareCode } from '../../src/adapter/code';
import { typeInto } from '../../src/adapter/dom';
import { sleep, useHiddenTimer } from '../../src/adapter/dom';
import { PROVIDERS } from '../../src/providers/config';
import type { ProviderId } from '../../src/types';

const p = PROVIDERS.chatgpt;
const page = (html: string) => (document.body.innerHTML = html);
const composer = '<div id="prompt-textarea" class="ProseMirror" contenteditable="true"></div>';

beforeEach(() => page(''));

describe('layouts seen on the real sites', () => {
  const chat = { mode: 'chat' as const, failedModels: [] };
  /** A box whose only model button reads "<model> <level>", with none of the ids in the config. */
  const pill = (text: string, box: string, menu: string) => {
    page(`<div><div>${box}</div><div><button id="plus" aria-label="Add">+</button><button id="pill">${text}</button></div></div>`);
    document.getElementById('pill')!.addEventListener('click', () => document.body.insertAdjacentHTML('beforeend', `<div role="menu">${menu}</div>`));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('[role="menu"]').forEach((m) => m.remove()); });
  };
  const pressed = (id: string) => document.getElementById(id)!.addEventListener('click', (e) => (e.currentTarget as Element).setAttribute('aria-pressed', 'true'));
  const item = (name: string, id = '') => `<div role="menuitem" id="${id}">${name}</div>`;

  it('Kimi: skips submenu entries and sees the level is already High', async () => {
    pill('<span>Instant</span> <span>High</span>', '<textarea></textarea>', item('K3.1 Pro') + item('K3.2 Flash') + item('Instant') + item('More models') + item('Thinking effort High'));
    expect(await adapter.configure(PROVIDERS.kimi, chat)).toMatchObject({ model: 'K3.1 Pro', effort: 'High', models: ['K3.1 Pro', 'K3.2 Flash', 'Instant'], warnings: [] });
  }, 15000);
  it('Kimi: waits for the model menu, which comes seconds after the message box', async () => {
    page('<div><textarea></textarea></div>');
    setTimeout(() => pill('<span>Instant</span> <span>High</span>', '<textarea></textarea>', item('Instant')), 1500);
    expect(await adapter.configure(PROVIDERS.kimi, chat)).toMatchObject({ model: 'Instant', effort: 'High', warnings: [] });
  }, 15000);
  it('Grok: skips the models that need a paid plan, and closes the menu that stays open after a choice', async () => {
    const entry = (name: string, note = '') => `<div role="menuitemcheckbox" id="${name}"><span>${name}</span><span>${note}</span></div>`;
    page('<div><div class="ProseMirror" role="textbox" contenteditable="true"></div><button id="model-select-trigger" aria-label="Model: Fast" aria-expanded="false">Fast</button></div>');
    const opener = document.getElementById('model-select-trigger')!;
    const clicked: string[] = [];
    opener.addEventListener('click', () => {
      opener.setAttribute('aria-expanded', 'true');
      document.body.insertAdjacentHTML('beforeend', `<div role="menu">${entry('Fast')}${entry('Build')}${entry('Auto', 'Requires SuperGrok')}${entry('Expert', 'Requires SuperGrok')}${entry('Heavy', 'Requires SuperGrok')}</div>`);
      document.querySelector('[role="menu"]')!.addEventListener('click', (e) => clicked.push((e.target as Element).id));
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      opener.setAttribute('aria-expanded', 'false');
      document.querySelector('[role="menu"]')?.remove();
    });
    expect(await adapter.configure(PROVIDERS.grok, chat)).toMatchObject({ ok: true, model: 'Fast', models: ['Fast'], warnings: [] });
    expect(clicked).toEqual(['Fast']);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  }, 15000);
  it('Grok: reads the answer without its heading, thoughts and buttons', () => {
    page(`<div class="ProseMirror" role="textbox" contenteditable="true"></div>
      <div data-testid="user-message"><h2 id="turn-heading-1">You</h2><span data-bubble-text>Name an animal</span></div>
      <div data-testid="assistant-message"><h2 id="turn-heading-2">Grok</h2><div data-trace-slot><button>Thought for 2s</button></div>
        <div data-response-markdown="true"><p>A <strong>zebra</strong>.</p></div></div><button aria-label="Good response"></button>`);
    expect(adapter.snapshot(PROVIDERS.grok)).toMatchObject({ login: 'ok', userCount: 1, userTexts: ['nameananimal'], replyCount: 1, replyMarkdown: 'A **zebra**.', generating: false });
  });
  describe('Mistral', () => {
    const box = '<div class="ProseMirror" contenteditable="true"></div><button aria-label="Stop generation" data-state="closed"></button>';
    const turn = (rewrite: string) => `<div><div data-conversation-item-key="1"><div data-message-author-role="user">Q</div></div>
      <div data-conversation-item-key="2"><div data-message-author-role="assistant"><div dir="auto">
        <div data-state="closed"><button><div data-testid="harness-steps-summary">Thinking</div></button><div data-message-part-type="reasoning">Hmm</div></div>
        <div dir="auto" data-message-part-type="answer"><p>First.</p></div>
        <div dir="auto" data-message-part-type="answer"><table><thead><tr><th><button><span>Name</span><svg></svg></button></th></tr></thead><tbody><tr><td>Zebra</td></tr></tbody></table></div>
      </div><button aria-label="Rewrite" ${rewrite}></button></div></div></div>`;
    it('reads every part of the answer and the headings of sortable tables, without the thoughts', () => {
      page(box + turn('aria-disabled="false"'));
      expect(adapter.snapshot(PROVIDERS.mistral)).toMatchObject({ userCount: 1, replyCount: 1, replyMarkdown: 'First.\n\n| Name |\n| --- |\n| Zebra |' });
    });
  });
  it('sources: drops the site name that a card puts behind the title', () => {
    page('<div data-message-author-role="assistant"><a href="https://www.example.org/a"><span>Zebras</span><span>example.org</span></a></div>');
    expect(adapter.snapshot(p).sources).toEqual([{ title: 'Zebras', url: 'https://www.example.org/a' }]);
  });
  it('free ChatGPT: turns on Think and does not report a missing model menu', async () => {
    page(`<form>${composer}<button id="think" aria-pressed="false">Think</button></form>`);
    pressed('think');
    expect(await adapter.configure(p, chat)).toMatchObject({ ok: true, warnings: [] });
    expect(document.getElementById('think')!.getAttribute('aria-pressed')).toBe('true');
  }, 15000);
  it('free ChatGPT: says nothing when a menu button is there but opens no list', async () => {
    page(`<form>${composer}<button data-testid="model-switcher-dropdown-button">Auto</button><button aria-pressed="true">Think</button></form>`);
    expect(await adapter.configure(p, chat)).toMatchObject({ ok: true, warnings: [] });
  }, 15000);
  it.each(['I seem to be encountering an error. Can I try something else for you?', "I'm having a hard time fulfilling your request. Can I help you with something else instead?"])('Gemini: an apology is an error, not an answer: %s', (text) => {
    page(`<user-query>q</user-query><model-response><div class="markdown"><p>${text}</p></div></model-response>`);
    expect(adapter.snapshot(PROVIDERS.gemini)).toMatchObject({ replyMarkdown: '', errorMessage: text });
  });
  it('DeepSeek: citations keep their number only, and sources never use it as a title', () => {
    const url = 'https://example.org/paper';
    page(`<div class="ds-message"><div class="ds-markdown"><p>Fact.<a href="${url}" aria-label="10"><span class="ds-markdown-cite"><span style="opacity: 0;">-</span><span style="position: absolute;">10</span></span></a></p></div></div>`);
    const seen = adapter.snapshot(PROVIDERS.deepseek);
    expect(seen.replyMarkdown).toBe(`Fact.[10](${url})`);
    expect(seen.sources).toEqual([{ title: 'example.org', url }]);
  });
  it('Kimi: sets the level through its submenu', async () => {
    pill('Instant Standard', '<textarea></textarea>', item('Instant') + item('Thinking effort Standard', 'sub'));
    let picked = '';
    document.addEventListener('click', (e) => {
      const el = e.target as HTMLElement;
      if (el.id === 'sub') document.body.insertAdjacentHTML('beforeend', `<div role="menu">${item('Standard')}${item('High')}</div>`);
      if (el.textContent === 'High') { picked = 'High'; document.getElementById('pill')!.textContent = 'Instant High'; }
    });
    expect((await adapter.configure(PROVIDERS.kimi, chat)).effort).toBe('High');
    expect(picked).toBe('High');
  }, 15000);
  it('Z.ai: prefers the full model to Flash, takes a chosen model and moves the effort slider to its end', async () => {
    pill('GLM-5.3-Flash High', '<textarea></textarea>', `${item('GLM-5.4')}${item('GLM-5.3-Flash')}${item('GLM-5.3')}<div role="slider" tabindex="0" aria-valuenow="1" aria-valuemax="2"></div>`);
    document.addEventListener('keydown', (e) => {
      const el = e.target as Element;
      if (e.key === 'End' && el.getAttribute('role') === 'slider') {
        el.setAttribute('aria-valuenow', '2');
        document.getElementById('pill')!.textContent = 'GLM-5.4 Max';
      }
    });
    expect(await adapter.configure(PROVIDERS.zai, chat)).toMatchObject({ model: 'GLM-5.4', effort: 'Max' });
    expect(await adapter.configure(PROVIDERS.zai, { ...chat, modelOverride: '5.3-flash' })).toMatchObject({ model: 'GLM-5.3-Flash' });
  }, 15000);
  it('Claude: ignores a closed menu left in the page and trusts the level on the button', async () => {
    const entries = item('Opus 5.6 Upgrade') + item('Buy credits') + item('Sonnet 5.6') + item('Effort High');
    page(`<div class="ProseMirror" contenteditable="true"></div><button data-testid="model-selector-dropdown" aria-expanded="false">Sonnet 5.6 High</button>
      <div role="menu" data-closed><div role="menuitemradio" id="stale">Medium Recommended</div></div><div id="live"></div>`);
    const button = document.querySelector('button')!;
    const live = document.getElementById('live')!;
    let tried = false;
    const menu = (html: string) => { live.innerHTML = html && `<div role="menu" data-open data-ending-style>${html}</div>`; button.setAttribute('aria-expanded', String(!!html)); };
    const hits: string[] = [];
    document.body.addEventListener('click', (e) => {
      const el = e.target as HTMLElement;
      const text = el.textContent!;
      hits.push(el.id || text);
      if (el === button) menu(live.innerHTML ? '' : entries);
      else if (text === 'Effort High' && !tried) tried = true;
      else if (text === 'Effort High') menu(item('High') + '<div role="menuitemradio" id="medium" aria-checked="false" class="data-checked bg">Medium Recommended</div>');
      else if (el.id === 'medium') { button.textContent = 'Sonnet 5.6 Medium'; menu(''); }
      else menu('');
    });
    const out = await adapter.configure(PROVIDERS.claude, { ...chat, modelOverride: 'Sonnet 5.6' });
    expect(out).toMatchObject({ model: 'Sonnet 5.6', effort: 'Medium' });
    expect(hits).toContain('medium');
    expect(hits).not.toContain('stale');
    expect(hits.join()).not.toMatch(/Upgrade|credits/);
  }, 15000);
  it('Claude: says so when the level did not change', async () => {
    pill('Sonnet 5.6 High', '<div class="ProseMirror" contenteditable="true"></div>', item('Sonnet 5.6') + item('Medium'));
    const out = await adapter.configure(PROVIDERS.claude, chat);
    expect(out.effort).toBe('High');
    expect(out.warnings).toContain('Could not change the thinking level; used High.');
  }, 15000);
  it('Gemini: takes the one-word model name and finds research under "More tools"', async () => {
    const mode = (title: string, name: string, extra = '') => `<div ${extra}><button role="menuitem" data-test-id="bard-mode-option-${name}"><span>${title}</span><span class="sublabel">${name}</span></button></div>`;
    page(`<form><rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea><button data-test-id="bard-mode-menu-button">Hydrogen High</button><button aria-label="Upload &amp; tools" id="plus">+</button><toolbox-drawer></toolbox-drawer></form><div id="live"></div>`);
    const live = document.getElementById('live')!;
    document.body.addEventListener('click', (e) => {
      const el = (e.target as Element).closest<HTMLElement>('button,[role]');
      if (el?.id === 'plus') live.innerHTML = `<div role="menu">${item('Upload files')}<div role="menuitem" aria-haspopup="menu" aria-expanded="false" id="more">More tools</div></div>`;
      else if (el?.id === 'more') {
        // Opened by the hover, closed by the click that follows: the first try ends closed.
        if (!el.dataset.tried) el.dataset.tried = 'yes';
        else { el.setAttribute('aria-expanded', 'true'); live.insertAdjacentHTML('beforeend', `<div role="menu"><div role="menuitemcheckbox" aria-checked="false" id="dr">Deep research</div></div>`); }
      } else if (el?.id === 'dr') {
        live.innerHTML = '';
        document.querySelector('toolbox-drawer')!.innerHTML = '<button aria-label="Deselect Deep research"><span>Deep research</span></button>';
      }
      else if (el?.matches('[data-test-id="bard-mode-menu-button"]')) live.innerHTML = `<div role="menu">${mode('Everyday', 'Hydrogen')}${mode('Deeper analysis', 'Neon')}${mode('Best', 'Ultra', 'data-test-id="mode-upsell"')}</div>`;
      else live.innerHTML = '';
    });
    const out = await adapter.configure(PROVIDERS.gemini, { mode: 'research', failedModels: [] });
    expect(out).toMatchObject({ ok: true, model: 'Neon', models: ['Hydrogen', 'Neon'] });
  }, 15000);
  it('still sees the message box behind the mark a closed menu leaves on the page', () => {
    page('<div aria-hidden="true" data-aria-hidden="true"><textarea></textarea><button aria-label="Select a model">GLM-5.3-Flash Max</button></div><div role="menu" data-state="closed"></div>');
    expect(adapter.snapshot(PROVIDERS.zai)).toMatchObject({ composer: true, login: 'ok' });
    expect(adapter.modelButton(PROVIDERS.zai)).toBeDefined();
  });
  it('Z.ai: leaves its search steps out of the answer, but counts them as activity', () => {
    const answer = (steps: string, text: string) => {
      document.body.innerHTML = `<textarea id="chat-input"></textarea><div class="chat-user">Q</div>
        <div class="chat-assistant"><div class="markdown-prose"><div class="not-prose toolCallTrace"><ul>${steps}</ul></div>${text}</div></div>`;
      return adapter.snapshot(PROVIDERS.zai);
    };
    const first = answer('<li>Search tungsten</li>', '');
    const second = answer('<li>Search tungsten</li><li>WebFetch</li>', '');
    expect([first.replyMarkdown, second.replyMarkdown]).toEqual(['', '']);
    expect(second.drawn).toBeGreaterThan(first.drawn!);
    expect(answer('<li>WebFetch</li>', '<p>It melts at 3,422 °C.</p>').replyMarkdown).toBe('It melts at 3,422 °C.');
  });
  it('Z.ai: never takes a model in the list for the model button', () => {
    page('<div><textarea></textarea><button aria-label="model-item">GLM-5.4</button><button aria-label="Select a model" id="real">GLM-5.3-Flash Max</button></div>');
    expect(adapter.modelButton(PROVIDERS.zai)?.id).toBe('real');
  });
  it('DeepSeek: reads switches that are plain elements with aria-pressed', async () => {
    page('<textarea></textarea><div aria-pressed="true">DeepThink</div><div aria-pressed="false" id="s">Search</div>');
    pressed('s');
    expect(await adapter.configure(PROVIDERS.deepseek, chat)).toMatchObject({ ok: true, warnings: [] });
    expect(document.getElementById('s')!.getAttribute('aria-pressed')).toBe('true');
  }, 15000);
  it('ChatGPT: turns on Think where a free account has no model picker', async () => {
    page(`<form>${composer}<button id="t" aria-pressed="false" data-state="closed" class="active:bg">Think</button></form>`);
    pressed('t');
    expect((await adapter.configure(p, chat)).ok).toBe(true);
    expect(document.getElementById('t')!.getAttribute('aria-pressed')).toBe('true');
  }, 15000);
  it('waits on the outside timer while the tab is hidden', async () => {
    const asked: number[] = [];
    useHiddenTimer(async (ms) => asked.push(ms));
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    const start = Date.now();
    await sleep(5000);
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    useHiddenTimer(undefined);
    expect(asked).toEqual([5000]);
    expect(Date.now() - start).toBeLessThan(1000);
  });
  it('ChatGPT: reads its message markup', () => {
    page(`<div data-user-message-bubble>Question</div><div data-response-body><p>Answer</p></div>${composer}`);
    expect(adapter.snapshot(p)).toMatchObject({ userCount: 1, replyCount: 1, replyMarkdown: 'Answer', replyAfterUser: true });
  });
  it('ChatGPT: opens the menu of the row, not its Pin button', async () => {
    history.replaceState({}, '', '/c/abc');
    page(`<nav><div><a href="/c/abc">x</a><button id="pin">Pin</button><button id="menu" aria-haspopup="menu">...</button></div></nav>${composer}`);
    const hits: string[] = [];
    document.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => hits.push(b.id)));
    await adapter.deleteChat(p, `${location.origin}/c/abc`);
    expect(hits).toEqual(['menu']);
    history.replaceState({}, '', '/');
  }, 15000);
  it('puts a switch back when it cannot tell that it turned on', async () => {
    page('<textarea></textarea><button id="t">DeepThink</button>');
    let clicks = 0;
    document.getElementById('t')!.addEventListener('click', () => clicks++);
    await adapter.configure(PROVIDERS.deepseek, chat);
    expect(clicks % 2).toBe(0);
  }, 15000);
  it('reads the Kimi quota banner', () => {
    page('<textarea></textarea><div class="chat-input-bar">Your free quota is used up. Refreshes at 2027-01-14. Upgrade</div>');
    expect(adapter.snapshot(PROVIDERS.kimi)).toMatchObject({ limitMessage: expect.stringContaining('quota'), resetAt: '2027-01-14' });
  });

  describe('Claude /deep-research', () => {
    const box = () => document.querySelector<HTMLElement>('.ProseMirror')!;
    const claude = (known: boolean) => {
      page('<div class="ProseMirror" contenteditable="true"></div><button aria-label="Send message">Send</button>');
      const sent: string[] = [];
      box().addEventListener('input', () => {
        const p = box().querySelector('p');
        if (known && p?.textContent === '/deep-research') p.innerHTML = '<span>/deep-research</span>';
      });
      document.querySelector('button')!.addEventListener('click', () => { sent.push(box().textContent!); box().replaceChildren(); });
      return sent;
    };
    it('keeps the recognised command in front of the prompt', async () => {
      const sent = claude(true);
      expect(await adapter.configure(PROVIDERS.claude, { mode: 'research', failedModels: [] })).toMatchObject({ ok: true, command: true });
      await adapter.send(PROVIDERS.claude, 'Compare A and B', { research: true, command: true });
      expect(sent).toEqual(['/deep-research Compare A and B']);
    }, 30000);
    it('picks the command from a suggestion list', async () => {
      claude(false);
      box().addEventListener('input', () => {
        if (document.querySelector('[role="listbox"]') || box().textContent !== '/deep-research') return;
        document.body.insertAdjacentHTML('beforeend', '<div role="listbox"><div role="option">/design</div><div role="option" id="pick">/deep-research Search widely and write a long report</div></div>');
        document.getElementById('pick')!.addEventListener('click', () => {
          document.querySelector('[role="listbox"]')!.remove();
          box().innerHTML = '<p><span>/deep-research</span></p>';
        });
      });
      expect(await adapter.typeCommand(PROVIDERS.claude)).toBe(true);
    }, 15000);
    it('sends nothing when the site does not know the command', async () => {
      const sent = claude(false);
      expect((await adapter.configure(PROVIDERS.claude, { mode: 'research', failedModels: [] })).ok).toBe(false);
      expect((await adapter.send(PROVIDERS.claude, 'x', { research: true, command: true })).ok).toBe(false);
      expect(sent).toEqual([]);
      expect(box().textContent).toBe('');
    }, 30000);
  });

  describe('research chip without any state', () => {
    const research = { mode: 'research' as const, failedModels: [] };
    const chipPage = (html: string) => {
      page(`<form>${html}<button data-testid="send-button">Send</button></form>`);
      document.getElementById('chip')!.addEventListener('click', () => document.getElementById('chip')!.remove());
      const sent: string[] = [];
      document.querySelector('[data-testid="send-button"]')!.addEventListener('click', () => {
        sent.push(document.getElementById('prompt-textarea')!.textContent!);
        document.body.insertAdjacentHTML('afterbegin', '<div data-message-author-role="user">x</div>');
      });
      return sent;
    };
    const outside = `<button id="chip">Deep research</button>${composer}`;
    const inside = '<div id="prompt-textarea" contenteditable="true"><p><span id="chip">Deep research</span></p></div>';

    it('is left on for research and removed for chat', async () => {
      chipPage(outside);
      expect((await adapter.configure(p, research)).ok).toBe(true);
      expect(document.getElementById('chip')).not.toBeNull();
      await adapter.configure(p, chat);
      expect(document.getElementById('chip')).toBeNull();
    }, 15000);
    it('survives typing when it sits inside the message box', async () => {
      const sent = chipPage(inside);
      expect((await adapter.send(p, 'Compare', { research: true })).ok).toBe(true);
      expect(sent).toEqual(['Deep research Compare']);
    }, 15000);
    it('stops the send when research is no longer on', async () => {
      const sent = chipPage(outside);
      document.getElementById('chip')!.remove();
      expect((await adapter.send(p, 'Compare', { research: true })).error).toMatch(/Nothing was sent/);
      expect(sent).toEqual([]);
    }, 15000);
    it('is turned on again when the page drops it while starting up', async () => {
      page(`<button data-testid="composer-plus-btn" aria-haspopup="menu">+</button>${composer}`);
      let chosen = 0;
      document.querySelector('button')!.addEventListener('click', () => {
        document.body.insertAdjacentHTML('beforeend', '<div role="menu"><div role="menuitemradio" aria-checked="false">Deep research</div></div>');
        document.querySelector('[role="menuitemradio"]')!.addEventListener('click', () => {
          chosen++;
          document.querySelector('[role="menu"]')!.remove();
          document.getElementById('prompt-textarea')!.insertAdjacentHTML('beforebegin', '<button id="chip">Deep research</button>');
          if (chosen === 1) setTimeout(() => document.getElementById('chip')!.remove(), 300);
        });
      });
      expect((await adapter.configure(p, research)).ok).toBe(true);
      expect(chosen).toBe(2);
      expect(document.getElementById('chip')).not.toBeNull();
    }, 15000);
    it('stops the send when typing turned research off', async () => {
      const sent = chipPage(outside);
      document.getElementById('prompt-textarea')!.addEventListener('input', () => document.getElementById('chip')?.remove());
      expect((await adapter.send(p, 'Compare', { research: true })).error).toMatch(/Nothing was sent/);
      expect(sent).toEqual([]);
    }, 15000);
  });
});

describe('answers as the real sites build them', () => {
  const md = (id: keyof typeof PROVIDERS, html: string) => {
    page(html);
    return adapter.snapshot(PROVIDERS[id]).replyMarkdown;
  };
  const code = '```python\nprint("a")\nprint("b")\n```';

  it('Claude: keeps only the answer, not the status line, warning, time or toolbar', () => {
    const text = md('claude', `<div data-testid="user-message">q</div><div data-testid="assistant-message" data-is-streaming="false"><h3 class="sr-only">Claude responded: Hi</h3>
      <div><div data-testid="TurnStatus"><span>Deciding how to reply.</span></div><div class="standard-markdown"><h2>Hi</h2>
      <div><div role="group"><div><button>Copy</button></div><div>python</div><div><pre><code class="language-python">print("a")\nprint("b")</code></pre></div></div></div></div>
      <div role="status" data-testid="message-warning">Web search is off.</div></div><div role="toolbar"><button>Retry</button><time>1 minute ago</time></div></div>`);
    expect(text).toBe(`## Hi\n\n${code}`);
  });
  it('DeepSeek: reads the answer, not the thinking, and fences code that has no <code>', () => {
    page(`<div class="ds-message"><div><div class="ds-collapsible-text">q</div></div></div><div class="ds-message"><div><div class="ds-think-content"><div class="ds-markdown"><p>Hmm</p></div></div></div>
      <div class="ds-markdown ds-assistant-message-main-content"><ul><li><p>Red</p></li><li><p>Blue</p></li></ul><div class="md-code-block"><div><span>python</span><div role="button">Copy</div><div role="button">Download</div></div>
      <pre><span>print</span>("a")\nprint("b")</pre></div></div></div>
      <textarea></textarea><div role="button" class="ds-button ds-button--primary ds-button--circle"><svg><path d="M2 4.88C2 3.6"></path></svg></div>`);
    expect(adapter.snapshot(PROVIDERS.deepseek)).toMatchObject({ userCount: 1, replyCount: 1, generating: true, replyMarkdown: `-   Red\n-   Blue\n\n${code}` });
    document.querySelector('path')!.setAttribute('d', 'M8.3 0.98');
    expect(adapter.snapshot(PROVIDERS.deepseek).generating).toBe(false);
  });
  it('DeepSeek: thinking alone is not an answer yet', () => {
    page('<div class="ds-message"><div class="ds-collapsible-text">q</div></div><div class="ds-message"><div class="ds-think-content"><div class="ds-markdown">Hmm</div></div></div><textarea></textarea>');
    expect(adapter.snapshot(PROVIDERS.deepseek)).toMatchObject({ userCount: 1, replyCount: 0 });
  });

  const editor = (lines: string, attr = '') => `<div data-response-body><div><div><div>Python</div><button>Run</button></div><div ${attr}><div class="cm-editor"><div class="cm-content">${lines}</div></div></div></div>
    <table><tbody><tr><th><p>Item</p></th><th><p>Value</p></th></tr><tr><td><p>A</p></td><td><p>1</p></td></tr></tbody></table></div>`;
  it('ChatGPT: reads code from its editor and tables with paragraphs in the cells', () => {
    const text = md('chatgpt', editor('<div class="cm-line">print("a")</div><div class="cm-line">print("b")</div>'));
    expect(text).toContain(code);
    expect(text).toContain('| Item | Value |\n| --- | --- |\n| A | 1 |');
  });
  it('ChatGPT: takes the whole code from the page, and says so when it cannot', () => {
    const drawn = '<div class="cm-line">print("a")</div><div class="cm-gap"></div>';
    expect(md('chatgpt', editor(drawn))).toContain('did not show the rest of this code');
    shareCode();
    page(editor(drawn));
    Object.assign(document.querySelector('.cm-content')!, { cmTile: { root: { view: { state: { doc: 'print("a")\nprint("b")' } } } } });
    expect(adapter.snapshot(PROVIDERS.chatgpt).replyMarkdown).toContain(code);
  });
  it('leaves a sentence before a code block alone', () => {
    expect(md('chatgpt', '<div data-response-body><div><p>Run this now:</p><pre><code>ls</code></pre></div></div>')).toBe('Run this now:\n\n```\nls\n```');
  });
  it('Kimi: a dialog about credits is a limit even under the standing banner', () => {
    page(`<div class="limit-banner">Your free quota is used up. Refreshes at 2027-01-14.</div><div class="chat-input-editor" contenteditable="true"></div>
      <div data-testid="confirm-dialog">Tips Credits used up. <button>Got it</button></div>`);
    const s = adapter.snapshot(PROVIDERS.kimi);
    expect(s.limitMessage).toContain('Credits used up');
    expect(s.resetAt).toBe('2027-01-14');
  });
});

/** The menus as they were on 2026-12-27, one entry per line: role, then the lines it shows. */
describe('the best model, by what each menu says', () => {
  const RADIO = 'menuitemradio';
  const CHECK = 'menuitemcheckbox';
  const PLAIN = 'menuitem';
  const LOCKED = 'Requires SuperGrok';
  const MENUS: [string, ProviderId, string[][], string][] = [
    ['Gemini', 'gemini', [[RADIO, 'Auto', 'Adapts to your needs'], [RADIO, 'Helium', 'Everyday help'], [RADIO, 'Neon', 'Deeper analysis'], [RADIO, 'Carbon', 'Code & complex work'], [PLAIN, 'Thinking level']], 'Neon'],
    ['Claude', 'claude', [[PLAIN, 'Fable 5.2', 'Requires usage credits', 'For your toughest challenges', 'Buy credits'], [RADIO, 'Opus 5.6', 'For complex work and everyday tasks'], [RADIO, 'Sonnet 5.6', 'Most efficient for simpler tasks'], [RADIO, 'Haiku 5.5', 'Fastest for quick answers'], [PLAIN, 'Effort', 'Medium'], [PLAIN, 'More models']], 'Opus 5.6'],
    ['Claude with credits', 'claude', [[RADIO, 'Fable 5.2', 'For your toughest challenges'], [RADIO, 'Opus 5.6', 'For complex work and everyday tasks']], 'Fable 5.2'],
    ['Kimi', 'kimi', [[RADIO, 'K3.1 Pro', 'Complex tasks and professional work, all-around flagship'], [RADIO, 'K3.2 Flash', 'More efficient for everyday tasks'], [RADIO, 'Instant', 'Fast chat, quick replies'], [PLAIN, 'More models'], [PLAIN, 'Thinking effort', 'High']], 'K3.1 Pro'],
    ['free Grok', 'grok', [[CHECK, 'Fast'], [CHECK, 'Build'], [CHECK, 'Auto', LOCKED], [CHECK, 'Expert', LOCKED], [CHECK, 'Heavy', LOCKED], [PLAIN, 'Premium for ₹99', 'Unlock extended capabilities']], 'Fast'],
    ['paid Grok', 'grok', [[CHECK, 'Fast'], [CHECK, 'Build'], [CHECK, 'Auto'], [CHECK, 'Expert'], [CHECK, 'Heavy']], 'Heavy'],
    ['Mistral', 'mistral', [[PLAIN, 'Fast', 'Get answers fast'], [PLAIN, 'Think', 'Handle complex tasks'], [PLAIN, 'Upgrade'], [PLAIN, 'Mistral 5 Flash', 'Preview'], [PLAIN, 'Mistral Large 4'], [PLAIN, 'GLM 5.3'], [PLAIN, 'Managed by Mistral']], 'Think'],
  ];
  const BOX: Partial<Record<ProviderId, string>> = { kimi: '<textarea></textarea>', gemini: '<rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea>' };
  const BUTTON: Partial<Record<ProviderId, string>> = { gemini: 'data-test-id="bard-mode-menu-button"', claude: 'data-testid="model-selector-dropdown"', kimi: 'data-testid="model-select-trigger"', grok: 'id="model-select-trigger"', mistral: 'aria-label="Choose model"' };
  const choose = async (id: ProviderId, entries: string[][], onPick: (name: string) => void = () => {}) => {
    page(`<div>${BOX[id] ?? '<div class="ProseMirror" role="textbox" contenteditable="true"></div>'}<button ${BUTTON[id]}>Current</button></div>`);
    const close = () => document.querySelector('[role="menu"]')?.remove();
    document.querySelector('button')!.addEventListener('click', () => {
      close();
      document.body.insertAdjacentHTML('beforeend', `<div role="menu">${entries.map(([role, ...lines]) => `<div role="${role}">${lines.map((l) => `<div>${l}</div>`).join('\n')}</div>`).join('')}</div>`);
      document.querySelector('[role="menu"]')!.addEventListener('click', (e) => onPick((e.target as Element).firstElementChild!.textContent!));
    });
    return adapter.configure(PROVIDERS[id], { mode: 'chat', failedModels: [] });
  };
  it.each(MENUS)('%s', async (_site, id, entries, best) => {
    expect((await choose(id, entries)).model).toBe(best);
  }, 15000);
  // Grok describes nothing: its names are all there is to go by.
  it.each(MENUS.filter(([, id]) => id !== 'grok'))('%s, after every described model got a new name', async (_site, id, entries, best) => {
    const NAMES = ['Quill', 'Umber', 'Sorrel', 'Tansy', 'Wren', 'Osier', 'Larch'];
    const renamed = new Map(entries.filter(([role, , about]) => about && (role === RADIO || id === 'mistral')).map(([, name], i) => [name!, NAMES[i]!]));
    expect((await choose(id, entries.map(([role, name, ...rest]) => [role!, renamed.get(name!) ?? name!, ...rest]))).model).toBe(renamed.get(best));
  }, 15000);
  it('takes the next best when a model only opens an offer', async () => {
    const picked: string[] = [];
    const out = await choose('grok', [[CHECK, 'Fast'], [CHECK, 'Expert']], (name) => {
      picked.push(name);
      if (name !== 'Expert') return;
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog" id="offer">Upgrade your plan <button>Close</button></div>');
      document.querySelector('#offer button')!.addEventListener('click', () => document.getElementById('offer')!.remove());
    });
    expect(picked).toEqual(['Expert', 'Fast']);
    expect(out).toMatchObject({ ok: true, model: 'Fast' });
    expect(document.getElementById('offer')).toBeNull();
  }, 15000);
});

describe('delete, on layouts seen live', () => {
  let over = new AbortController();
  beforeEach(() => {
    over.abort();
    over = new AbortController();
  });
  const run = async (id: 'zai' | 'deepseek', path: string, html: string) => {
    history.replaceState(null, '', path);
    page(html);
    const hits: string[] = [];
    document.body.addEventListener('click', (e) => {
      const name = (e.target as HTMLElement).id;
      hits.push(name);
      if (name === 'menu') document.body.insertAdjacentHTML('beforeend', '<div role="menu"><div class="ds-dropdown-menu-option" id="rename">Rename</div><div class="ds-dropdown-menu-option" id="delete">Delete</div></div>');
      if (name === 'delete') document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><button id="confirm">Delete</button></div>');
      if (name === 'confirm') history.replaceState(null, '', '/');
    }, over);
    const result = await adapter.deleteChat(PROVIDERS[id], `${location.origin}${path}`);
    return { ok: result.ok, hits: hits.filter(Boolean) };
  };
  it('Z.ai: uses the row marked as open, which is not a link', async () => {
    const row = (current: string, id: string) => `<li><button ${current}>chat</button><button aria-haspopup="menu" id="${id}"></button><button id="quick" aria-label="Delete chat"></button></li>`;
    expect(await run('zai', '/c/abc', `<textarea></textarea><ul class="sidebar">${row('', 'other')}${row('aria-current="page"', 'menu')}</ul>`)).toEqual({ ok: true, hits: ['menu', 'delete', 'confirm'] });
  });
  const linked = async (after: () => void) => {
    history.replaceState(null, '', '/app/abc');
    page(`<rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea><div><div id="row"><a href="/app/abc">t</a><button aria-haspopup="menu" id="menu"></button></div><div><a href="/app/other">o</a></div></div>`);
    document.getElementById('menu')!.addEventListener('click', () => document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button role="menuitem" id="all">Delete all chats</button><button role="menuitem" id="delete">Delete ⌫ Delete</button></div>'));
    let all = false;
    document.body.addEventListener('click', (e) => {
      all ||= (e.target as HTMLElement).id === 'all';
      if ((e.target as HTMLElement).id === 'delete') after();
    }, over);
    return { ok: (await adapter.deleteChat(PROVIDERS.gemini, `${location.origin}/app/abc`)).ok, all };
  };
  it('Gemini: counts a chat as deleted when its row leaves the list', async () => {
    expect(await linked(() => document.getElementById('row')!.remove())).toEqual({ ok: true, all: false });
  }, 20000);
  it('Gemini: uses the menu at the top when the sidebar lists no chats', async () => {
    history.replaceState(null, '', '/app/abc');
    page('<rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea><conversation-actions-icon><button aria-haspopup="true" id="menu" aria-label="Open menu for X"></button></conversation-actions-icon>');
    document.getElementById('menu')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="menu"><div role="menuitem" id="delete">Delete</div></div>');
      document.getElementById('delete')!.addEventListener('click', () => history.replaceState(null, '', '/app'));
    });
    expect((await adapter.deleteChat(PROVIDERS.gemini, `${location.origin}/app/abc`)).ok).toBe(true);
  }, 20000);
  it('Mistral: uses the row of the chat, not the tab at the top that leads to it too', async () => {
    const path = '/work/00000000-0000-4000-8000-000000000001';
    history.replaceState(null, '', path);
    page(`<div class="ProseMirror" contenteditable="true"></div><div data-sidebar="content"><div role="tablist"><a role="tab" href="${path}">Work</a><a role="tab" href="/code">Code</a></div>
      <button aria-label="More options" aria-haspopup="menu" id="project"></button><ul><li><a href="${path}">t<button>Pin</button><button aria-label="More options" aria-haspopup="menu" id="menu"></button></a></li></ul></div>`);
    document.getElementById('menu')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="menu"><div role="menuitem" id="delete">Delete</div></div>');
      document.getElementById('delete')!.addEventListener('click', () => history.replaceState(null, '', '/work'));
    });
    expect((await adapter.deleteChat(PROVIDERS.mistral, `${location.origin}${path}`)).ok).toBe(true);
  }, 20000);
  it('Grok: finds Delete with its keyboard shortcut in the name', async () => {
    history.replaceState(null, '', '/c/abc');
    page('<div class="ProseMirror" role="textbox" contenteditable="true"></div><header><button data-testid="conversation-actions-trigger" aria-haspopup="menu" id="menu"></button></header>');
    document.getElementById('menu')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="menu"><div role="menuitem">Archive</div><div role="menuitem" id="delete"><span>Delete</span><kbd>⌘</kbd><kbd>⇧</kbd><kbd>⌫</kbd></div></div>');
      document.getElementById('delete')!.addEventListener('click', () => history.replaceState(null, '', '/'));
    });
    expect((await adapter.deleteChat(PROVIDERS.grok, `${location.origin}/c/abc`)).ok).toBe(true);
  }, 20000);
  it('does not report success while the chat is still listed', async () => {
    expect(await linked(() => {})).toEqual({ ok: false, all: false });
  }, 20000);
  it('DeepSeek: finds menu entries that have no role', async () => {
    expect(await run('deepseek', '/a/chat/s/abc', '<textarea></textarea><div><a href="/a/chat/s/abc">t<div role="button" id="menu"></div></a></div>')).toEqual({ ok: true, hits: ['menu', 'delete', 'confirm'] });
  });
});

describe('a site that only sends in view', () => {
  it('reports the message as held when the tab is hidden', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    page('<textarea></textarea><button id="send-message-button">Send</button>');
    expect(await adapter.send(PROVIDERS.zai, 'hi')).toEqual({ ok: false, held: true });
    hidden.mockRestore();
  }, 15000);
});

describe('an advert over the page', () => {
  const advert = (buttons: string) => `<form aria-hidden="true"><div class="ProseMirror" contenteditable="true"></div></form><div role="dialog"><h2>New</h2>${buttons}</div>`;
  const clicked = () => {
    const hits: string[] = [];
    document.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => hits.push(b.textContent!)));
    adapter.closePopup(PROVIDERS.claude);
    return hits;
  };
  it('is closed by its own way out, and nothing else is ever pressed', () => {
    page(advert('<button>Try voice mode</button><button>Not now</button>'));
    expect(clicked()).toEqual(['Not now']);
    page(advert('<button>Accept</button><button>Continue</button>'));
    expect(clicked()).toEqual([]);
    page('<div class="ProseMirror" contenteditable="true"></div><div role="dialog"><button>Close</button></div>');
    expect(clicked()).toEqual([]);
  });
});

describe('typing into an editor like Kimi\'s', () => {
  it('pastes, so line breaks stay, and never enters the text twice when it shows late', async () => {
    page('<div class="chat-input-editor" contenteditable="true" data-lexical-editor="true"></div>');
    const box = document.querySelector<HTMLElement>('.chat-input-editor')!;
    let pastes = 0;
    box.addEventListener('paste', (e) => {
      e.preventDefault();
      pastes++;
      const text = (e as ClipboardEvent).clipboardData!.getData('text/plain');
      setTimeout(() => box.append(text), 150);
    });
    await typeInto(box, 'one\n\ntwo');
    expect(box.textContent).toBe('one\n\ntwo');
    expect(pastes).toBe(1);
  });
});
