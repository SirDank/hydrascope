# Contributing

```sh
npm run dev          # Chrome with reload
npm run dev:firefox
npm run lint && npm run typecheck && npm test
npm run build && npm run e2e    # needs: npx playwright install chromium
```

## Layout

| Path | What lives there |
|---|---|
| `src/core` | State machine, orchestrator, storage. The background owns all state |
| `src/adapter` | Reads and acts on a provider page. Stateless |
| `src/providers/config.ts` | Everything specific to one site |
| `entrypoints` | Background, content script, dashboard |

## A site changed

1. In the extension, open Settings and run the check for that site. It saves an outline of the page's controls.
2. Update that provider in `src/providers/config.ts`.
3. Add a test in `tests/unit/adapter.test.ts` with a trimmed, anonymized piece of the page.

## Rules

- Never resend a prompt that may have been accepted.
- Never delete a chat whose address Hydrascope did not record.
- Treat page content as untrusted.
- Do not add captcha solving or anything that disguises the browser.
- Do not copy GPL or AGPL code.
