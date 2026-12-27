# Testing with real accounts

Automated tests use stand-in pages, in Chromium only. The Firefox build has been compiled and linted but never run (the
test Firefox would not start on the build machine).

On 2026-12-24 the installed extension did two short live runs in Brave (chat mode, free accounts), after the page code had
been tried on its own by script.

| | Send and read | Stop (page code only) | Delete |
|---|---|---|---|
| Gemini | yes; its own error message was saved as an answer, fixed since | yes | yes |
| ChatGPT | yes | yes | yes |
| Claude | yes | yes | yes |
| Z.ai | yes, after 6 min: its page stalled until it was reloaded and shown | not tried | yes |
| DeepSeek | yes; code was cut to one line while hidden, fixed since | yes | yes |
| Kimi | no credits. First run reloaded its tab over and over, fixed since; second run reported the limit | not tried | the chat was never saved, so there was nothing to delete |

Not tried live: paid accounts, Firefox.

Sites added on 2026-12-27 (free accounts, chat mode). Each answered one question through the installed extension, which then
deleted the chat. Follow-ups were tried with the page code only, with the tab hidden.

- Grok: free accounts have the models Fast and Build (for code, so never picked). There is no DeepSearch switch.
- Mistral: its chat is at `/work`. In a hidden tab its stop button stays after the answer, so *Rewrite* being enabled is what
  says that it finished.
- Long answers and Stop (a 2500 word essay, through the extension, tab hidden). Grok: *Cancel* stopped it mid-sentence; left
  alone, the whole answer was saved, although the hidden page had drawn only its first line. Mistral: its hidden page froze on
  "Thinking" after the site had finished, so the card never ended. Showing the tab wakes it, which now happens by itself.
  Its message limit was not noticed either; now the card says when it ends. With those fixes the whole essay was saved after
  106 seconds. *Cancel* stopped another mid-sentence. While the page is frozen its stop button is off, so Hydrascope shows
  the tab to press it: a third one, cancelled after 4 seconds, wrote nothing more.
- Qwen: paused, not in the extension. Signing in did not work. Seen while signed out, at `chat.qwen.ai`: the box is
  `textarea.message-input-textarea`, the model button `[aria-label="Select Model"]`, the mode button
  `[aria-label="Select Mode"]`. Messages, sending and delete were not seen.

Models are picked by what each menu says, not by name (`src/core/models.ts`). Tried on the real menus the same day: Gemini
Neon, Claude Opus 5.6, Kimi K3.1 Pro, Mistral Think, Grok Fast. Z.ai: GLM-5.4 failed, and the run went on with GLM-5.3 by
itself. What works after such a failure is used for a day, then the better model is tried again. Kimi K3.1 Pro was selected
but not sent to (no credits).

Follow-ups, same day (chat mode; the question only made sense with the first answer in mind):

- ChatGPT and DeepSeek: sent once, in the same chat, and the new answer was saved with its sources.
- Z.ai: sent once, in the same chat. The first follow-up was saved with its search steps in front of the answer. That is
  fixed, and a second follow-up was saved cleanly.
- Claude: sent once, in the same chat, and the new answer was saved.
- Gemini: sent once, in the same chat, but the reply stayed empty for 24 minutes (Neon, high thinking, with web search).
  First questions were saved, after 80 seconds and after 9 minutes. Saving a Gemini follow-up is not confirmed.
- Kimi: not tried (no credits).

Deep research, same day:

- ChatGPT: a finished report was read in full, also with its tab hidden. It had no citations, so how those are saved is not
  known.
- Gemini, first try: its page said "Searching the web" for 15 minutes, and the chat turned out never to have been saved.
  Now a page that shows nothing for 3 minutes is reloaded, and the card says when the chat is gone.
- Gemini, second try: it answered as a normal chat and the card never finished. The saved mode was empty, probably written
  by the script that drove the menu. An invalid mode now falls back to the site's default, and research is never sent
  unless the site shows that it is on.
- Gemini, by hand: its report took about 30 minutes and opened in a side panel, which is drawn only in view. The page code
  read all of it, with its 228 citations and 95 sources.
- Gemini, third try: the whole path worked. The plan was approved, and 27 minutes later the report was saved with its
  table, linked citations and 26 sources.

## Setup

1. `npm install && npm run build`, then load `dist/chrome-mv3` (see the README).
2. Set each site to English and sign in.
3. Open Hydrascope and allow access.

## Zeroth: sign-ins (no quota used)

On the New research page, press *Check sign-ins*. Each chosen provider should say "signed in".

## First: page checks (no quota used)

Open an existing chat on each site, then in Settings click *Check all sites*. It sends nothing and downloads
`hydrascope-page-check.zip`: button and input names per site, no chat text or titles.
Skim each file, then hand them back so the selectors can be corrected before you spend quota.

## Then: one provider at a time

Start with **DeepSeek** (no scarce quota). Use a short task such as "Compare SQLite and Postgres for a small app".

| Step | Expected | If not |
|---|---|---|
| Start | The tab opens, the model and toggles are set, the prompt is sent once | Note the error shown on the card |
| While running | The card shows "Researching" or "Answering" with a text preview | Note what the tab shows |
| Finish | The report appears, matches the page, and *Download .zip* holds it | Note what is missing or extra |
| Follow-up | Goes to the same chat | |
| Delete run | Only that chat disappears | **Stop testing delete and report it** |

Repeat for ChatGPT, Gemini, Claude, Z.ai, Kimi, Grok and Mistral. Run the whole list again in Firefox.

## Hidden tabs

Sites behave differently in a tab nobody has looked at. Seen live:

- Claude and DeepSeek accept a message but do not show the chat until the tab has been in view for about 0.3 s.
- Gemini, in a tab never seen, keeps the message in the box and sends it when the tab is shown.
- Z.ai checks for a person on every send. The check runs only in view, so each send needs the tab shown for about a second.

- DeepSeek draws only part of a code block while hidden. So every finished answer is read once more with its tab in view.
  If that was not possible, the card says that code may be cut short.
- Z.ai can stop drawing an answer while hidden. After 20 quiet seconds the tab is shown for up to 3 s, then again at about
  40, 80 and 160 seconds.
- Gemini can take minutes over a prompt that needs web search, even in view and when sent by hand. Four chats that were
  still empty after 40 seconds had their answer when opened again later. One reply stayed empty for 24 minutes, through many
  reloads, and one chat was never saved.
- So a Gemini chat with no news is reloaded after 1 minute, then after 2, then every 4, five times at most. Z.ai, and
  research that shows nothing, are reloaded once after 3 minutes. If our message is missing after a reload, the chat is
  reloaded again.
- `innerText` is empty for an answer in a hidden Gemini tab. The extension reads the elements instead.

- Gemini draws the side panel with a deep research report only in view. Hydrascope shows the tab to open it.

Not seen live, but guarded against: a browser may freeze a background tab. After 8 s without a reply Hydrascope shows the
tab to wake it.

The end-to-end test covers hidden tabs with stand-ins that behave like Claude, Z.ai and DeepSeek, and
a report frame like ChatGPT's.

Hydrascope shows the tab for up to 3 s, then returns to the one you were on. It does this up to three times per
message (plus once to send, if the site held it, once to read the finished answer, and whenever Z.ai goes quiet),
and never in a minimized window. It cannot help when the browser window is fully
covered by others: the tab stays hidden. If that is not enough, the card says "Open the tab to send".

## Known unknowns

- ChatGPT keeps only the visible lines of long code in the page. The full text is read from its editor by
  `code.content.ts`, tested on the real editor library but not on ChatGPT itself. If it fails, the report says that code is missing.
- Stopping ChatGPT within half a second of sending did not stop it. A few seconds later it did.

- If the adapter cannot find your own messages on a site, it will not save the chat address, so follow-up and delete
  stay unavailable there. That is deliberate: it never guesses which chat is yours.
- ChatGPT draws a deep research report two frames deep, on another address. `frame.content.ts` reads it there. It counts a
  report as finished when the frame has an *Export* button.
- Model and thinking menus differ by account. A warning on the card means the current setting was used.
- Claude's "+" menu does not open in a hidden tab, so web search cannot be confirmed there; the card says so.
- Z.ai offers no deep research. Kimi has it on a page of its own (`/deep-research`), which Hydrascope does not use yet.
  Both always run as chats.
- Free ChatGPT accounts have no model menu in a plain chat. Hydrascope turns on *Think* there.
- Claude research is started by typing `/deep-research`. If Claude does not mark it as a command, nothing is sent.
- A site may ignore the request to name the chat "Hydrascope: ...".
- Deep research must show as on (a pressed switch, or a chip with its name) or the run stops with "could not turn on deep
  research". If a site shows it another way, run the page check.
- Turning research off relies on the same signs. In chat mode, check that a leftover research chip is not used.
- Delete uses the chat's row in the sidebar, or the open chat's own menu at the top. If a site offers neither, the card says
  "chat menu not found" and keeps the address.
- A hidden Gemini tab can stay on a chat that was just deleted. Hydrascope then opens the address again to make sure.

## Also check

- A run finishes while you work in another tab, and with the browser minimized.
- Close a provider tab mid-run: Hydrascope reopens the chat and does not resend.

## Before the first delete test

Delete works through each site's own menu. Watch it the first time on every site, with a chat you do not mind losing
nearby in the sidebar.
