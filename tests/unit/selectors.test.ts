// @vitest-environment jsdom
// happy-dom misreads nested :not(:has(...)), which real browsers and jsdom handle.
import { expect, it } from 'vitest';
import { snapshot, stop } from '../../src/adapter/adapter';
import { PROVIDERS } from '../../src/providers/config';

it.each([['true', true], ['false', false]])('Mistral: with Rewrite off = %s, still answering = %s, although a hidden tab keeps the stop button', (off, generating) => {
  document.body.innerHTML = `<button aria-label="Stop generation"></button><div>
    <div data-conversation-item-key="1"><button aria-label="Rewrite" aria-disabled="false"></button></div>
    <div data-conversation-item-key="2"><button aria-label="Rewrite" aria-disabled="${off}"></button></div></div>`;
  expect(snapshot(PROVIDERS.mistral).generating).toBe(generating);
});

const chat = (last: string, notice = '') => `<div data-conversation-item-key="1"><div data-message-author-role="user">Task</div></div>
  ${last}<div data-chat-shell-bottom-slot="">${notice}<form><div class="ProseMirror" contenteditable="true"></div></form></div>`;

it('Mistral: the time under a message is not an answer', () => {
  document.body.innerHTML = chat(`<div data-conversation-item-key="2"><div data-message-author-role="assistant"><div>
    <div dir="auto"><div><div data-state="closed"><button><div data-testid="harness-steps-summary">Thinking</div></button></div></div></div>
    <div inert=""><div><button aria-label="Like"></button><button aria-label="Rewrite" aria-disabled="true"></button></div><div><div><div>4:20pm</div></div></div></div>
  </div></div></div>`);
  expect(snapshot(PROVIDERS.mistral).replyMarkdown).toBe('');
});

it('Mistral: its notice above the message box says when messages are used up, and until when', () => {
  document.body.innerHTML = chat('', `<div><div><div><div><p>You've used your messages for now</p><p>More messages unlock at <span>6:56 PM</span> (in 2 hours 37 minutes).</p></div><button>Upgrade to Pro</button></div></div></div>`);
  expect(snapshot(PROVIDERS.mistral)).toMatchObject({ limitMessage: expect.stringContaining('used your messages'), resetAt: '6:56 PM' });
});

it.each([['true', false], ['false', true]])('Stop: with the button off = %s, says that it was pressed = %s', async (off, pressed) => {
  document.body.innerHTML = `<button aria-label="Stop generation" aria-disabled="${off}"></button>`;
  let clicks = 0;
  document.querySelector('button')!.addEventListener('click', () => clicks++);
  expect((await stop(PROVIDERS.mistral)).ok).toBe(pressed);
  expect(clicks).toBe(pressed ? 1 : 0);
});
