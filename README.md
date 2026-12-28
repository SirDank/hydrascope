<div align="center">

<img src="public/icon/128.png" alt="" width="88" height="88">

# Hydrascope

**Ask eight AI chats at once. Keep every answer as Markdown.**

[![Release](https://img.shields.io/github/v/release/SirDank/hydrascope?color=555)](https://github.com/SirDank/hydrascope/releases/latest)
[![CI](https://github.com/SirDank/hydrascope/actions/workflows/ci.yml/badge.svg)](https://github.com/SirDank/hydrascope/actions/workflows/ci.yml)
[![Licence](https://img.shields.io/github/license/SirDank/hydrascope?color=555)](LICENSE)

[Install](#install) · [What it does](#what-it-does) · [Privacy](#privacy) · [What has been tested](#what-has-been-tested) · [Development](#development)

</div>

![A short film: one question splits into eight strands, one for each AI site, and each comes back as a saved answer](docs/video/hydrascope.webp)

<p align="center"><sub><a href="https://github.com/SirDank/hydrascope/raw/main/docs/video/hydrascope.mp4">Download the film with sound</a> (28 seconds, 8.8 MB)</sub></p>

Hydrascope is a browser extension. You write a research task once, and it sends it to Gemini, ChatGPT, Claude, Z.ai, Kimi,
DeepSeek, Grok and Mistral through the accounts you are already signed in to. It watches them work and collects the answers
in one place. No API keys.

> [!WARNING]
> Hydrascope types into AI sites with your own account. Most of them restrict automated use, so an account could be limited
> or closed. Use it at your own risk.

## What it does

- **One task, eight sites.** Choose the sites, write the task and press *Start research*. Your own guidelines are added to it.
- **The best model you have.** It reads each site's menu and picks the strongest model your account can use, at the highest
  thinking level (Claude: medium). You can name a model yourself in Settings.
- **Deep research** on Gemini, ChatGPT and Claude, if your account has it.
- **Tells you when it needs you**: a sign-in, a captcha, a question or a limit that was reached.
- **Follow-ups** go to the same chats, to all the sites or only some.
- **Markdown out.** Copy one answer, or download them all as a `.zip`.
- **Cleans up.** Deletes a run's chats from every site in one action.

It works in background tabs. Some sites only send or fully show a chat while their tab is in view, so it switches to them for
a moment and then back.

### Choose the sites

![The start page: a box for the task, and the eight sites with a tick and a mode each](docs/images/new.png)

### Watch them work

![A run in progress: one question branching out to eight AI sites, some done, two still researching, one at its limit](docs/images/progress.png)

### Read and compare the answers

![A finished answer with a table and its sources, and a tab for each site](docs/images/report.png)

<sub>The film and the pictures show the real extension with example text. The answers were not written by these AIs. Music in the
film: "Entanglement" by Alex McCulloch (OpenGameArt.org), CC0 1.0.</sub>

## Install

It is not in the browser stores yet, so you load it by hand.

**Chrome, Edge, Brave**

1. Download `hydrascope-…-chrome.zip` from the [latest release](https://github.com/SirDank/hydrascope/releases/latest) and
   unpack it into a folder you will keep.
2. Open the extensions page (`chrome://extensions`) and turn on *Developer mode*.
3. Press *Load unpacked* and choose that folder.

**Firefox 140 or later** (not tried yet)

1. Download `hydrascope-…-firefox.zip` and unpack it.
2. Open `about:debugging`, then *This Firefox*, *Load Temporary Add-on*, and choose its `manifest.json`.
   Firefox removes it again when it closes.

**Then**

1. Set each AI site to English and sign in.
2. Click the Hydrascope icon in the toolbar and allow access to the sites.
3. Press *Check sign-ins*. It sends nothing and uses no quota.

## Privacy

- No server and no telemetry. Your tasks go only to the sites you choose, and the answers are kept in your browser.
- It never sees your password and solves no captchas.
- It asks for access to the eight sites, and to `web-sandbox.oaiusercontent.com`, where ChatGPT shows its deep research reports.

## What has been tested

**This is an alpha.** It has been tried on the real sites in Brave, with free accounts only.

| Site | Chat | Deep research |
|---|---|---|
| Gemini | Works | Works |
| ChatGPT | Works | Reads a finished report; a full run has not been tried |
| Claude | Works | Not tried |
| Z.ai, DeepSeek, Grok, Mistral | Works | Not used |
| Kimi | No answer seen yet: the test account had no credits | Not used |

Firefox and paid accounts are untested. The details are in [docs/TESTING.md](docs/TESTING.md).

These sites change often. If one stops working, please [open an issue](https://github.com/SirDank/hydrascope/issues) and say
which site it was and what its card said.

## Development

Needs Node 22.

```sh
npm install
npm run build            # Chrome, Edge, Brave -> dist/chrome-mv3
npm run build:firefox    # Firefox -> dist/firefox-mv3
npm test                 # unit tests
npm run e2e              # a full run in Chromium against stand-in sites
npm run screenshots      # takes the pictures above again
```

`npm run e2e` and `npm run screenshots` use the Chrome build and need `npx playwright install chromium` once.
Everything specific to a site is in [src/providers/config.ts](src/providers/config.ts).

## Licence

[Apache-2.0](LICENSE). Each build holds the licences of what it includes, in `THIRD-PARTY-NOTICES.txt`.

The site logos come from [lobehub/icons](https://github.com/lobehub/lobe-icons) (MIT). The logos and names are trademarks of
their owners, who do not endorse this project.
