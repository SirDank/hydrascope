// @vitest-environment jsdom
// happy-dom misreads nested :not(:has(...)), which real browsers and jsdom handle.
import { expect, it } from 'vitest';
import { snapshot } from '../../src/adapter/adapter';
import { PROVIDERS } from '../../src/providers/config';

it.each([['true', true], ['false', false]])('Mistral: with Rewrite off = %s, still answering = %s, although a hidden tab keeps the stop button', (off, generating) => {
  document.body.innerHTML = `<button aria-label="Stop generation"></button><div>
    <div data-conversation-item-key="1"><button aria-label="Rewrite" aria-disabled="false"></button></div>
    <div data-conversation-item-key="2"><button aria-label="Rewrite" aria-disabled="${off}"></button></div></div>`;
  expect(snapshot(PROVIDERS.mistral).generating).toBe(generating);
});
