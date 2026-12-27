/** Stand-ins for the eight provider sites: enough DOM for the adapters, no accounts needed. */
const SITES = {
  'gemini.google.com': {
    chat: '/app/',
    composer: '<rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea>',
    send: '<button aria-label="Send message">Send</button>',
    user: '<user-query></user-query>',
    reply: '<model-response><div class="markdown"></div></model-response>',
    model: ['<button data-test-id="bard-mode-menu-button">Mode</button>', ['Flash', 'Pro']],
    research: true,
    plan: true,
    // Like the real one: the chat only gets a card, and the report opens in a side panel once the tab is in view.
    panel: true,
  },
  'chatgpt.com': {
    chat: '/c/',
    composer: '<div id="prompt-textarea" contenteditable="true"></div>',
    send: '<button data-testid="send-button">Send</button>',
    user: '<div data-message-author-role="user"></div>',
    reply: '<div data-message-author-role="assistant"><div class="markdown"></div></div>',
    // Like the real one: the opener shares its test id prefix with the options, which appear late.
    model: ['<button data-testid="model-switcher-dropdown-button">ChatGPT 5</button>', ['GPT-5', 'GPT-5 Pro']],
    optionId: 'model-switcher-',
    menuDelay: 200,
    research: true,
    // Like the real one: a deep research report is two frames deep, on another address.
    reportFrame: 'https://connector-1.web-sandbox.oaiusercontent.com/',
  },
  'claude.ai': {
    chat: '/chat/',
    // Like the real one: a chat stays blank until its tab has been seen.
    drawsOnceSeen: true,
    composer: '<div class="ProseMirror" contenteditable="true"></div>',
    send: '<button aria-label="Send message">Send</button>',
    user: '<div data-testid="user-message"></div>',
    reply: '<div class="font-claude-response"></div>',
    model: ['<button data-testid="model-selector-dropdown">Model</button>', ['Sonnet 5', 'Haiku 5', 'Medium', 'High']],
    toggles: ['Web search'],
  },
  'chat.z.ai': {
    chat: '/c/',
    // Like the real one: a message waits in the box until the tab is in view.
    sendsInView: true,
    composer: '<textarea id="chat-input"></textarea>',
    send: '<button id="send-message-button">Send</button>',
    user: '<div class="chat-user"></div>',
    reply: '<div class="chat-assistant"><div class="markdown-prose"></div></div>',
    model: ['<button id="model-selector-z">Model</button>', ['GLM-4.6', 'GLM-5.3-Flash', 'GLM-5.3']],
    toggles: ['Web search'],
  },
  'www.kimi.ai': {
    chat: '/chat/',
    composer: '<div class="chat-input-editor" contenteditable="true"></div>',
    send: '<div class="send-button-container">Send</div>',
    user: '<div class="segment-user"></div>',
    reply: '<div class="segment-assistant"><div class="markdown-container"></div></div>',
    model: ['<button class="current-model">K2</button>', ['K2 Instant', 'K2 Thinking']],
  },
  'chat.deepseek.com': {
    chat: '/a/chat/s/',
    // Like the real one: code is drawn in full only in view.
    cutsCodeWhileHidden: true,
    composer: '<textarea id="chat-input"></textarea>',
    send: '<button aria-label="Send message">Send</button>',
    user: '<div class="ds-message"></div>',
    reply: '<div class="ds-message"><div class="ds-markdown"></div></div>',
    toggles: ['DeepThink', 'Search'],
  },
  'grok.com': {
    chat: '/c/',
    composer: '<div class="ProseMirror" role="textbox" contenteditable="true"></div>',
    send: '<button data-testid="chat-submit" aria-label="Send">Send</button>',
    user: '<div data-testid="user-message"><span data-bubble-text></span></div>',
    reply: '<div data-testid="assistant-message"><div data-response-markdown="true"></div></div>',
    // Like the real one: free accounts see the paid models, which only lead to an offer.
    model: ['<button id="model-select-trigger" aria-label="Model: Fast">Fast</button>', ['Fast', 'Build', 'Expert Requires SuperGrok']],
  },
  'chat.mistral.ai': {
    chat: '/work/',
    composer: '<div class="ProseMirror" contenteditable="true"></div>',
    send: '<button aria-label="Send">Send</button>',
    user: '<div data-message-author-role="user"></div>',
    reply: '<div data-message-author-role="assistant"><div dir="auto" data-message-part-type="answer"></div></div>',
    model: ['<button aria-label="Choose model">Fast</button>', ['Fast', 'Think']],
  },
};

function page(sites) {
  const site = sites[location.host];
  const bar = document.getElementById('bar');
  const el = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html;
    return t.content.firstElementChild;
  };
  const toggle = (label) => {
    const b = el('<button aria-pressed="false"></button>');
    b.textContent = label;
    b.onclick = () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true');
    bar.append(b);
  };
  if (site.research) toggle('Deep research');
  (site.toggles || []).forEach(toggle);
  if (site.model) {
    const [html, names] = site.model;
    const opener = el(html);
    bar.append(opener);
    const open = () => {
      for (const name of names) {
        const option = el('<button role="menuitemradio" class="model-item" aria-checked="false"></button>');
        if (location.host === 'chat.z.ai') option.setAttribute('aria-label', 'model-item');
        if (site.optionId) option.setAttribute('data-testid', site.optionId + name);
        option.textContent = name;
        option.onclick = () => document.querySelectorAll('.model-item').forEach((o) => o.remove());
        bar.append(option);
      }
      const close = (e) => {
        if (e.key === 'Escape') document.querySelectorAll('.model-item').forEach((o) => o.remove());
      };
      document.addEventListener('keydown', close, { once: true });
    };
    opener.onclick = () => (site.menuDelay ? setTimeout(open, site.menuDelay) : open());
  }
  const composer = el(site.composer);
  const box = composer.matches('textarea,[contenteditable]') ? composer : composer.firstElementChild;
  const send = el(site.send);
  bar.append(composer, send);

  const store = JSON.parse(sessionStorage.getItem('chats') || '{}');
  const save = () => sessionStorage.setItem('chats', JSON.stringify(store));
  const id = () => (location.pathname.startsWith(site.chat) ? location.pathname.slice(site.chat.length) : null);
  let seen = !document.hidden;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || (seen && !site.cutsCodeWhileHidden && !site.panel)) return;
    seen = true;
    draw();
  });
  function draw() {
    if (site.drawsOnceSeen && !seen) return;
    const thread = document.getElementById('thread');
    thread.replaceChildren(
      ...(store[id()] || []).map((m) => {
        const node = el(m.role === 'user' ? site.user : site.reply);
        const target = node.firstElementChild || node;
        if (m.role === 'user') target.textContent = m.text;
        else target.innerHTML = m.html;
        if (m.panel && !document.hidden && !document.querySelector('deep-research-immersive-panel')) document.body.append(el(m.panel));
        if (site.cutsCodeWhileHidden && document.hidden) target.querySelectorAll('pre').forEach((pre) => (pre.textContent = 'first'));
        return node;
      }),
    );
    const history = document.getElementById('history');
    history.replaceChildren(
      ...Object.keys(store).map((key) => {
        const row = el('<li><a>chat</a><button>...</button></li>');
        row.firstElementChild.setAttribute('href', site.chat + key);
        row.lastElementChild.onclick = () => {
          const remove = el('<div role="menuitem">Delete</div>');
          remove.onclick = () => {
            delete store[key];
            save();
            remove.remove();
            if (id() === key) window.history.pushState({}, '', '/');
            draw();
          };
          document.body.append(remove);
        };
        return row;
      }),
    );
  }
  send.onclick = () => {
    const text = box.value ?? box.textContent;
    if (!text.trim()) return;
    if (site.sendsInView && document.hidden) {
      sessionStorage.setItem('held', '1');
      document.addEventListener('visibilitychange', send.onclick, { once: true });
      return;
    }
    if (box.value !== undefined) box.value = '';
    else box.textContent = '';
    if (!id()) window.history.pushState({}, '', site.chat + crypto.randomUUID());
    const messages = (store[id()] ||= []);
    messages.push({ role: 'user', text });
    save();
    draw();
    const n = messages.filter((m) => m.role === 'user').length;
    const findings = `<h2>Findings ${n} from ${location.host}</h2><table><thead><tr><th>Option</th><th>Verdict</th></tr></thead><tbody><tr><td>A</td><td>Good</td></tr></tbody></table><p>See <a href="https://example.org/source">the primary source</a>.</p><pre>first line\nlast line</pre>`;
    const answer = () => {
      if (site.reportFrame && [...bar.querySelectorAll('[aria-pressed="true"]')].some((b) => b.textContent === 'Deep research')) {
        const report = `${site.reportFrame}#${encodeURIComponent(JSON.stringify({ ready: Date.now() + 4000, findings }))}`;
        messages.push({ role: 'assistant', html: `<iframe title="Deep research" src="${report}"></iframe>` });
        save();
        draw();
        return;
      }
      const stop = el('<button aria-label="Stop generating" data-testid="stop-button">Stop</button>');
      bar.append(stop);
      setTimeout(() => {
        if (site.panel && n === 1) messages.push({
          role: 'assistant',
          html: "I've completed your research.<gem-processing-card class=\"completed selected\"><span class=\"card-title\">Report</span></gem-processing-card>",
          panel: `<deep-research-immersive-panel><h2 class="title-text">Report</h2><div class="markdown">${findings}<p>Cited.<sup data-turn-source-index="1"></sup></p></div><div class="used-sources"><a href="https://example.org/cited">Cited source</a></div></deep-research-immersive-panel>`,
        });
        else messages.push({
          role: 'assistant',
          html: `${findings}<img src="https://tracker.invalid/pixel.gif">`,
        });
        save();
        stop.remove();
        draw();
      }, 2500);
    };
    // Gemini shows a plan and waits to be told to start (first turn only).
    if (site.plan && n === 1) {
      const start = el('<button>Start research</button>');
      start.onclick = () => {
        start.remove();
        answer();
      };
      document.getElementById('thread').append(start);
    } else answer();
  };
  draw();
}

// The test browser reports every tab as visible. Real background tabs are hidden, and sites behave differently there,
// so `document.hidden` follows the active tab, both for the page and for the extension's own script in it.
// The page sets it before anything else: from outside it can come too late on a slow machine.
export const HIDDEN = `Object.defineProperty(document, 'hidden', { configurable: true, get: () => document.documentElement?.dataset.active !== '1' })`;

export const fakeSite = () => `<!doctype html><meta charset="utf-8"><title>Fake provider</title><script>${HIDDEN}</script>
<body><nav><button>Deep research on Mad Max</button><button>Search</button><ul id="history"></ul></nav><main id="thread"></main><div id="bar"></div>
<script>(${page.toString()})(${JSON.stringify(SITES)});</script>`;

/** What ChatGPT's report frame holds: a plan until the report is ready. */
function content({ ready, findings }) {
  document.body.innerHTML = '<div><h2>Research plan</h2><p>Look at the options</p></div><button>Stop research</button>';
  setTimeout(() => {
    document.body.innerHTML = `<div>Research completed in 3m</div><button aria-haspopup="menu">Export</button><div role="button"><div>${findings}</div></div>`;
  }, Math.max(0, ready - Date.now()));
}

/** The wrapper around it. Like the real one, it writes the page into a blank frame, which wipes listeners set there before. */
function wrapper(html) {
  const inner = document.createElement('iframe');
  document.body.append(inner);
  setTimeout(() => {
    inner.contentDocument.open();
    inner.contentDocument.write(html.replace('DATA', () => decodeURIComponent(location.hash.slice(1)).replaceAll('</', '<\\/')));
    inner.contentDocument.close();
  }, 500);
}

const written = `<!doctype html><body><script>(${content.toString()})(DATA);</script>`;
export const fakeFrame = () =>
  `<!doctype html><meta charset="utf-8"><body><script>(${wrapper.toString()})(${JSON.stringify(written).replaceAll('</', '<\\/')});</script>`;
