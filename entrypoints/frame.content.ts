import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { listenInFrame } from '../src/adapter/frame';
import { FRAMES } from '../src/providers/matches';

export default defineContentScript({
  matches: FRAMES,
  allFrames: true,
  matchAboutBlank: true,
  matchOriginAsFallback: true,
  runAt: 'document_start',
  main() {
    const answer = listenInFrame();
    browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (sender.id !== browser.runtime.id) return;
      const result = answer(message as { cmd: string; key?: string });
      // Silence lets the right frame answer.
      if (result !== undefined) sendResponse(result);
    });
  },
});
