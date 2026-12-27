import type { Snapshot } from '../../src/types';

export const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  url: 'https://x/c/1', hidden: false, login: 'ok', captcha: false, composer: true, composerText: '', generating: false,
  userCount: 1, replyCount: 1, replyMarkdown: '# Report\n\nText.', replyAfterUser: true, userTexts: [], sources: [], plan: false, ...over,
});
