export const SITES = [
  'https://gemini.google.com/*',
  'https://chatgpt.com/*',
  'https://claude.ai/*',
  'https://chat.z.ai/*',
  'https://www.kimi.ai/*',
  'https://chat.deepseek.com/*',
  'https://grok.com/*',
  'https://chat.mistral.ai/*',
];
/** Where ChatGPT shows its deep research reports. */
export const FRAMES = ['https://*.web-sandbox.oaiusercontent.com/*'];
/** Everything Hydrascope asks access to. */
export const MATCHES = [...SITES, ...FRAMES];
