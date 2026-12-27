# Hydrascope

A browser extension that sends one research task to several AI chats, watches them work and keeps every answer as Markdown.

Providers: Gemini, ChatGPT, Claude, Z.ai, Kimi, DeepSeek, Grok, Mistral. Browsers: Chrome, Edge, Brave and Firefox.

> **Status: alpha.** Tried on the real sites in Brave with free accounts only. Firefox and paid accounts are untested.
> See [docs/TESTING.md](docs/TESTING.md) for what has and has not been checked.

> **Terms of service.** Hydrascope types into AI sites with your own account. Most of them restrict automated use, so an
> account could be limited or closed. Use it at your own risk.

## What it does

- Sends your task, plus editable guidelines, to the providers you choose.
- Works in background tabs, and uses its finished tabs again. Some sites only send or fully show a chat while
  their tab is in view, so it switches to each one for a moment and then back.
- Uses deep research where offered and picks the best model your account can use, by what each site's menu says, and the highest thinking level (Claude: medium).
- Shows each provider's progress and tells you when one needs a sign-in, a captcha or an answer.
- Sends follow-ups to the same chats.
- Downloads a run's reports as one `.zip` of Markdown files, only when you click *Download .zip*.
- Deletes a run's chats from every site in one action.

It never sees your password, solves no captchas, and has no server or telemetry.

It asks for access to the eight sites and to `web-sandbox.oaiusercontent.com`, where ChatGPT shows its deep research reports.

## Install

Download the zip for your browser from [Releases](https://github.com/SirDank/hydrascope/releases) and unpack it, then load it
as described below. Or build it yourself.

## Build from source

Needs Node 22.

```sh
npm install
npm run build            # Chrome, Edge, Brave -> dist/chrome-mv3
npm run build:firefox    # Firefox -> dist/firefox-mv3
```

- **Chrome, Edge, Brave:** open the extensions page, turn on Developer mode, choose *Load unpacked* and pick `dist/chrome-mv3`.
- **Firefox 140+:** open `about:debugging`, *This Firefox*, *Load Temporary Add-on*, and pick `dist/firefox-mv3/manifest.json`.

Set each AI site to English and sign in, then click the Hydrascope toolbar icon.

## License

[Apache-2.0](LICENSE)

Each build holds the licences of what it includes, in `THIRD-PARTY-NOTICES.txt`. The site logos come from [lobehub/icons](https://github.com/lobehub/lobe-icons) (MIT). The logos and names are trademarks
of their owners, who do not endorse this project.
