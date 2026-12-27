import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import * as adapter from '../src/adapter/adapter';
import { useHiddenTimer } from '../src/adapter/dom';
import { probe } from '../src/adapter/probe';
import { providerForHost } from '../src/providers/config';
import { SITES } from '../src/providers/matches';
import type { PageCommand } from '../src/types';

export default defineContentScript({
  matches: SITES,
  runAt: 'document_idle',
  main() {
    const provider = providerForHost(location.host);
    if (!provider) return;
    useHiddenTimer((ms) => browser.runtime.sendMessage({ type: 'sleep', ms }));
    const run = async (message: PageCommand) => {
      switch (message.cmd) {
        case 'snapshot':
          return adapter.snapshot(provider);
        case 'configure':
          return adapter.configure(provider, message.request);
        case 'send':
          return adapter.send(provider, message.text, message);
        case 'approvePlan':
          return adapter.approvePlan(provider);
        case 'openReport':
          return adapter.openReport(provider);
        case 'stop':
          return adapter.stop(provider);
        case 'closePopup':
          return adapter.closePopup(provider);
        case 'deleteChat':
          return adapter.deleteChat(provider, message.chatUrl);
        case 'probe':
          return probe(provider, message.passive);
      }
    };
    browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
      // Messages with a key are for a report frame. Answering them here would drown out its reply.
      if (sender.id !== browser.runtime.id || 'key' in message) return;
      run(message as PageCommand).then(sendResponse, (error) => sendResponse({ ok: false, error: String(error) }));
      return true;
    });
  },
});
