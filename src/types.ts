export type ProviderId = 'gemini' | 'chatgpt' | 'claude' | 'zai' | 'kimi' | 'deepseek' | 'grok' | 'mistral';
export type Mode = 'research' | 'chat';

export type TurnState =
  | 'queued'
  | 'opening'
  | 'sending'
  | 'working'
  | 'needs_user'
  | 'paused'
  | 'needs_attention'
  | 'done'
  | 'failed'
  | 'cancelled';

/** `view`: the site sends the message by itself once its tab is in view. */
export type NeedsUser = 'login' | 'captcha' | 'question' | 'view';

export interface Run {
  id: string;
  title: string;
  prompt: string;
  guidelines: string;
  createdAt: number;
}

export interface Job {
  id: string;
  runId: string;
  provider: ProviderId;
  chatUrl?: string;
  pastChatUrls: string[];
  tabId?: number;
  chatDeleted?: boolean;
}

export interface Turn {
  id: string;
  jobId: string;
  runId: string;
  provider: ProviderId;
  n: number;
  /** The exact text sent, guidelines included. */
  text: string;
  /** What the user typed for a follow-up, without guidelines. */
  task?: string;
  mode: Mode;
  state: TurnState;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  finishedAt?: number;
  needs?: NeedsUser;
  model?: string;
  effort?: string;
  /** Model names that already failed for this turn. */
  failedModels: string[];
  modelOverride?: string;
  autoAnswers: number;
  warnings: string[];
  error?: string;
  partial?: string;
  markdown?: string;
  sources?: { title: string; url: string }[];
  quota?: string;
  resetAt?: string;
  /** User messages on the page before we sent, used to prove acceptance. */
  baseUserCount?: number;
  /** Replies on the page before we sent, so an old reply is never mistaken for the new one. */
  baseReplyCount?: number;
  /** Fingerprint of the last reply before we sent (or when a plan was approved). */
  baseReply?: string;
  /** A limit notice already on the page before we sent. */
  baseLimit?: string;
  /** The tab was reloaded once to restore a missing page script. */
  reloaded?: boolean;
  planApproved?: boolean;
  /** Times its tab was shown for a moment to make the site draw. */
  glances?: number;
  /** Times its tab was taken back to its chat, and when last. */
  returns?: number;
  returnedAt?: number;
  /** When the answer on the page last changed. */
  quietAt?: number;
  /** When its tab was last shown because the answer had gone quiet. */
  wokenAt?: number;
  /** Times a stalled page was revived. */
  nudges?: number;
  stableTicks: number;
  lastSignature?: string;
  lastChangeAt?: number;
}

export interface Settings {
  guidelines: string;
  researchAddition: string;
  enabled: Record<ProviderId, boolean>;
  modes: Record<ProviderId, Mode>;
  modelOverrides: Partial<Record<ProviderId, string>>;
  acceptedRisk: boolean;
}

/** What the content script reports about the page. It never decides anything. */
export interface Snapshot {
  url: string;
  /** The tab is out of view. Some sites do not draw a chat until it has been seen once. */
  hidden: boolean;
  login: 'ok' | 'required' | 'unknown';
  captcha: boolean;
  composer: boolean;
  composerText: string;
  generating: boolean;
  userCount: number;
  replyCount: number;
  /** Length of everything drawn for the last reply, with the thinking and search steps that `replyMarkdown` leaves out. */
  drawn?: number;
  replyMarkdown: string;
  /** False when the last reply sits above the last user message, so it answers an earlier one. */
  replyAfterUser: boolean;
  /** Text of the last few user messages, reduced to letters and digits. */
  userTexts: string[];
  sources: { title: string; url: string }[];
  plan: boolean;
  quota?: string;
  limitMessage?: string;
  resetAt?: string;
  errorMessage?: string;
  /** A finished report is there, but the panel that holds it is not open. */
  reportClosed?: boolean;
  /** Key of a frame that holds the answer, which this page cannot read. */
  frame?: string;
}

/** What a report frame shows. */
export interface FrameReport {
  generating: boolean;
  markdown: string;
  sources: Snapshot['sources'];
}

export interface ConfigureRequest {
  mode: Mode;
  modelOverride?: string;
  failedModels: string[];
  lastGoodModel?: string;
}

export interface ConfigureResult {
  ok: boolean;
  model?: string;
  /** Every model the menu offered. */
  models?: string[];
  effort?: string;
  /** Research is on through a typed command, which `send` must keep in front of the text. */
  command?: boolean;
  warnings: string[];
  error?: string;
}

export interface ActionResult {
  /** Delete was pressed, but the page does not show the result. Opening the chat again does. */
  unsure?: boolean;
  ok: boolean;
  /** The message waits in the box until the tab is in view. */
  held?: boolean;
  /** Key of a frame that must do it too. */
  frame?: string;
  error?: string;
}

export type PageCommand =
  | { cmd: 'snapshot' }
  | { cmd: 'configure'; request: ConfigureRequest }
  | { cmd: 'send'; text: string; research?: boolean; command?: boolean }
  | { cmd: 'approvePlan' } | { cmd: 'openReport' }
  | { cmd: 'stop' }
  | { cmd: 'closePopup' }
  | { cmd: 'deleteChat'; chatUrl: string }
  | { cmd: 'probe'; passive?: boolean };
