/**
 * Everything that is specific to one AI site. When a site changes, fix it here.
 * docs/TESTING.md says which parts were checked on the live pages.
 */
import type { Mode, ProviderId } from '../types';

export interface Toggle {
  name: string;
  label: RegExp;
  /** Only some accounts have it: say nothing when it is missing. */
  optional?: boolean;
  /** Openers to try when the toggle is inside a menu. */
  menu?: string[];
}

export interface ProviderConfig {
  id: ProviderId;
  name: string;
  home: string;
  /** Matches the pathname of one saved conversation. */
  chatPath: RegExp;
  defaultMode: Mode;
  research?: Toggle[];
  /** Typed in front of the prompt to start research. Tried before `research`. */
  researchCommand?: string;
  /** Switches wanted in chat mode, such as web search. */
  chat?: Toggle[];
  composer: string[];
  send: string[];
  stop: string[];
  reply: string[];
  user: string[];
  /** A frame from another address that holds a deep research report. */
  frame?: string;
  /** Removed from a reply before conversion (thinking traces, toolbars). */
  strip?: string[];
  /** `skip`: entries that are not for chats. `late`: the menu appears seconds after the message box, and a message sent before that is lost. */
  model?: { button: string[]; option: string[]; skip?: RegExp; late?: boolean };
  /** Highest (or wanted) thinking level: open `button` or the model menu, then click the first label that exists or drag `slider` to its end. */
  effort?: { button: string[]; choose: RegExp[]; slider?: boolean };
  signIn: { selectors: string[]; text: RegExp };
  /** Where it says that a limit is reached, if nothing about that spot says so. */
  notice?: string[];
  /** Its page can get stuck without an answer that the site has finished. A reload shows it, or shows that the chat was never saved. */
  stalls?: boolean;
  /** It stops drawing an answer while its tab is hidden. */
  sleeps?: boolean;
  approvePlan?: RegExp;
  /**
   * Reports that open in a side panel, from a card in the chat. The panel is drawn only in view.
   * The number in a `cite` element's data attribute is the position of its link among the `source` links.
   */
  panel?: { card: string; done: string; open: string; cardTitle: string; root: string; title: string; body: string; cite: string; source: string; sourceSite: string };
  /** Conversation menu for the open chat, used when the sidebar row is not found. */
  chatMenu: string[];
}

const MENU_OPTION = ['[role="menuitemradio"]', '[role="option"]', '[role="menuitem"]'];
const SIGN_IN = /^(log ?in|sign ?in|sign up|登录)$/i;

export const PROVIDERS: Record<ProviderId, ProviderConfig> = {
  gemini: {
    id: 'gemini',
    name: 'Gemini',
    home: 'https://gemini.google.com/app',
    chatPath: /^\/app\/[\w-]+$/,
    defaultMode: 'research',
    stalls: true,
    research: [{ name: 'deep research', label: /deep research/i, menu: ['button[aria-label*="Tools" i]', 'toolbox-drawer button', 'button[aria-label*="Upload" i]'] }],
    composer: ['rich-textarea .ql-editor', 'div.ql-editor[contenteditable="true"]', '[role="textbox"][contenteditable="true"]'],
    send: ['button[aria-label="Send message"]', 'button.send-button'],
    stop: ['button[aria-label*="Stop" i]'],
    reply: ['model-response .markdown', '.markdown-main-panel'],
    panel: {
      card: 'model-response gem-processing-card', done: '.completed', open: '.selected', cardTitle: '.card-title',
      root: 'deep-research-immersive-panel', title: '.title-text', body: '.markdown',
      cite: '[data-turn-source-index]', source: '.used-sources a[href]', sourceSite: '[data-test-id="domain-name"]',
    },
    user: ['user-query'],
    strip: ['model-thoughts', 'sources-carousel-inline', 'sources-list'],
    model: {
      button: ['button[data-test-id="bard-mode-menu-button"]', 'bard-mode-switcher button'],
      option: ['[data-test-id^="bard-mode-option"]', ...MENU_OPTION],
    },
    effort: { button: [], choose: [/\b(extra high|extended|highest|max)\b/i, /^high/i] },
    signIn: { selectors: ['a[href*="accounts.google.com/ServiceLogin"]', 'a[aria-label="Sign in"]'], text: SIGN_IN },
    approvePlan: /^start research$/i,
    chatMenu: ['conversation-actions-icon button', 'button[data-test-id="actions-menu-button"]', 'button[data-test-id="conversation-actions-button"]'],
  },
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT',
    home: 'https://chatgpt.com/',
    chatPath: /^\/c\/[\w-]+$/,
    defaultMode: 'research',
    research: [{ name: 'deep research', label: /deep research/i, menu: ['button[data-testid="composer-plus-btn"]', 'button[aria-label*="Add files" i]'] }],
    // Free accounts have this instead of a model picker.
    chat: [{ name: 'Think', label: /^think$/i, optional: true }],
    composer: ['#prompt-textarea', '.ProseMirror[contenteditable="true"]'],
    send: ['button[data-testid="send-button"]', 'button[aria-label*="Send" i]'],
    stop: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop" i]'],
    reply: ['[data-response-body]', '[data-message-author-role="assistant"] .markdown', '[data-message-author-role="assistant"]'],
    user: ['[data-user-message-bubble]', '[data-message-author-role="user"]'],
    frame: 'iframe[title="Deep research"]',
    model: {
      button: ['button[aria-label="Select ChatGPT model"]', 'button[data-testid="model-switcher-dropdown-button"]', 'button[aria-label*="Model selector" i]'],
      option: ['[data-testid^="model-switcher-"]', ...MENU_OPTION],
    },
    effort: { button: ['button[aria-label*="effort" i]', 'button[aria-label*="Thinking" i]'], choose: [/\b(max|extra high|heavy)\b/i, /\b(high|extended)\b/i] },
    signIn: { selectors: ['button[data-testid="login-button"]'], text: SIGN_IN },
    approvePlan: /^(start|start research)$/i,
    chatMenu: ['button[data-chat-title-menu]', 'button[data-testid="conversation-options-button"]', 'button[aria-label*="conversation options" i]'],
  },
  claude: {
    id: 'claude',
    name: 'Claude',
    home: 'https://claude.ai/new',
    chatPath: /^\/chat\/[\w-]+$/,
    defaultMode: 'chat',
    researchCommand: '/deep-research',
    research: [{ name: 'deep research', label: /^(deep )?research$/i, menu: ['button[aria-label*="tools" i]', 'button[aria-label*="Add" i]'] }],
    chat: [{ name: 'web search', label: /web search/i, menu: ['button[aria-label*="tools" i]', 'button[aria-label*="Add" i]'] }],
    composer: ['.ProseMirror[contenteditable="true"]', '[data-testid="chat-input"]'],
    send: ['button[aria-label="Send message"]', 'button[aria-label*="Send" i]'],
    stop: ['button[aria-label*="Stop" i]'],
    reply: ['[data-testid="assistant-message"]', '.font-claude-response', '[data-is-streaming]'],
    user: ['[data-testid="user-message"]'],
    strip: ['[data-testid="TurnStatus"]', '[data-testid="message-warning"]', '[class*="thinking" i]', 'details'],
    model: {
      button: ['button[data-testid="model-selector-dropdown"]'],
      option: MENU_OPTION,
    },
    // Medium is deliberate: it is the free tier's sensible default.
    effort: { button: ['button[data-testid="model-selector-dropdown"]'], choose: [/^medium\b/i] },
    signIn: { selectors: ['input[data-testid="email"]', 'a[href^="/login"]'], text: SIGN_IN },
    chatMenu: ['button[data-testid="chat-menu-trigger"]', 'button[data-testid="chat-title-button"]'],
  },
  zai: {
    id: 'zai',
    name: 'Z.ai',
    home: 'https://chat.z.ai/',
    stalls: true,
    sleeps: true,
    chatPath: /^\/c\/[\w-]+$/,
    defaultMode: 'chat',
    composer: ['textarea#chat-input', 'textarea'],
    send: ['button#send-message-button', 'button[type="submit"]', 'button[aria-label*="Send" i]'],
    stop: ['button[aria-label*="Stop" i]', '#stop-response-button'],
    reply: ['.chat-assistant .markdown-prose', '.markdown-prose:not(.chat-user)', '.chat-assistant'],
    user: ['.chat-user', '.user-message'],
    strip: ['.toolCallTrace', '[class*="thinking" i]', 'details'],
    model: {
      button: ['button[id^="model-selector"]', 'button[aria-label*="model" i]:not([aria-label="model-item"])'],
      option: ['button[aria-label="model-item"]', 'button[data-value]', ...MENU_OPTION],
    },
    effort: { button: ['button[aria-label*="effort" i]'], choose: [/^max/i, /^high/i], slider: true },
    signIn: { selectors: ['a[href*="/auth"]'], text: SIGN_IN },
    chatMenu: ['button[aria-label="Chat Menu"]', 'button#chat-context-menu-button'],
  },
  kimi: {
    id: 'kimi',
    name: 'Kimi',
    // kimi.com is for mainland China and has separate accounts.
    home: 'https://www.kimi.ai/',
    chatPath: /^\/chat\/[\w-]+$/,
    defaultMode: 'chat',
    // Web search is automatic. Deep research is a page of its own, which Hydrascope does not use yet.
    composer: ['.chat-input-editor[contenteditable="true"]', '[role="textbox"][contenteditable="true"]', 'textarea'],
    send: ['.send-button-container:not(.stop)', '.send-button', 'button[aria-label*="Send" i]'],
    stop: ['.send-button-container.stop', 'button[aria-label*="Stop" i]'],
    reply: ['.segment-assistant .markdown-container', '.segment-assistant .segment-content'],
    user: ['.segment-user'],
    strip: ['[class*="thinking" i]', '[class*="think-stage" i]'],
    model: {
      button: ['[data-testid="model-select-trigger"]', '.current-model', '.model-switcher', 'button[aria-label*="model" i]'],
      option: ['.model-item', ...MENU_OPTION],
      late: true,
    },
    effort: { button: [], choose: [/^high/i] },
    signIn: { selectors: ['.login-button', '.user-info .not-login'], text: SIGN_IN },
    chatMenu: ['.chat-header-actions button'],
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    home: 'https://chat.deepseek.com/',
    chatPath: /^\/a\/chat\/s\/[\w-]+$/,
    defaultMode: 'chat',
    chat: [{ name: 'DeepThink', label: /deep ?think/i }, { name: 'search', label: /^search$|smart search|联网搜索/i }],
    composer: ['textarea#chat-input', 'textarea'],
    // One unnamed round button sends and stops. Only its icon tells which: a rounded square is stop.
    send: ['.ds-button--primary.ds-button--circle:not(.ds-button--disabled):not(:has(path[d^="M2 4.88"]))', '[aria-label*="Send" i]'],
    stop: ['.ds-button--primary.ds-button--circle:has(path[d^="M2 4.88"])', '[aria-label*="Stop" i]'],
    reply: ['.ds-assistant-message-main-content', '.ds-message > .ds-markdown'],
    user: ['.ds-message:has(.ds-collapsible-text)', '.ds-message:not(:has(.ds-markdown))'],
    // Citations hold an invisible dash before their number.
    strip: ['.ds-think-content', '[class*="think" i]', '.ds-markdown-cite > [style*="opacity: 0"]'],
    signIn: { selectors: ['.ds-sign-up-form__register-button', '.ds-sign-in-form'], text: SIGN_IN },
    chatMenu: [],
  },
  grok: {
    id: 'grok',
    name: 'Grok',
    home: 'https://grok.com/',
    chatPath: /^\/c\/[\w-]+$/,
    defaultMode: 'chat',
    // Web search is automatic. The site no longer has a DeepSearch switch.
    composer: ['.ProseMirror[role="textbox"]', '.ProseMirror[contenteditable="true"]'],
    send: ['button[data-testid="chat-submit"]', 'button[aria-label="Send"]'],
    stop: ['button[data-testid="composer-stop"]', 'button[aria-label="Stop"]'],
    reply: ['[data-testid="assistant-message"] [data-response-markdown]', '[data-testid="assistant-message"]'],
    user: ['[data-testid="user-message"] [data-bubble-text]', '[data-testid="user-message"]'],
    strip: ['[data-trace-slot]', '[id^="turn-heading"]'],
    model: {
      button: ['button#model-select-trigger', 'button[aria-label^="Model:" i]'],
      option: ['[role="menuitemcheckbox"]', ...MENU_OPTION],
      // Build writes code projects.
      skip: /^build$/i,
    },
    signIn: { selectors: ['a[href*="/sign-in"]'], text: SIGN_IN },
    chatMenu: ['button[data-testid="conversation-actions-trigger"]'],
  },
  mistral: {
    id: 'mistral',
    name: 'Mistral',
    home: 'https://chat.mistral.ai/work',
    stalls: true,
    sleeps: true,
    // Not /work/temporary-chat.
    chatPath: /^\/work\/[0-9a-f]{8}-[0-9a-f-]+$/,
    defaultMode: 'chat',
    composer: ['.ProseMirror[contenteditable="true"]'],
    send: ['button[aria-label="Send"]'],
    // Hidden, the stop button stays after the answer. Rewrite, under the newest message, is off until it is finished.
    stop: ['body:not(:has([data-conversation-item-key]:last-child button[aria-label="Rewrite"]:not([aria-disabled="true"]))) button[aria-label="Stop generation"]'],
    // An answer can come in several parts, so read what holds them all.
    reply: ['[data-message-author-role="assistant"] [dir="auto"]:has([data-message-part-type="answer"])', '[data-message-author-role="assistant"]'],
    user: ['[data-message-author-role="user"]'],
    // The steps, then the buttons and the time below the message.
    strip: ['[data-state]:has(> button [data-testid="harness-steps-summary"])', 'div:has(> div > button[aria-label="Rewrite"])'],
    notice: ['[data-chat-shell-bottom-slot] div:has(> p + p)'],
    model: { button: ['button[aria-label="Choose model"]'], option: MENU_OPTION },
    signIn: { selectors: ['a[href^="/login"]'], text: SIGN_IN },
    chatMenu: [],
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

export function providerForHost(host: string): ProviderConfig | undefined {
  return Object.values(PROVIDERS).find((p) => new URL(p.home).host === host);
}
