import { defineContentScript } from 'wxt/utils/define-content-script';
import { shareCode } from '../src/adapter/code';

export default defineContentScript({
  matches: ['https://chatgpt.com/*'],
  world: 'MAIN',
  main: () => shareCode(),
});
