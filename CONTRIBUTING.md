# Contributing

Cairn is a Codegeist 2026 entry and is not taking outside changes during judging. Bug reports are welcome through the support address on the site.

For anyone reading the code:
- `npm ci`, then `npx tsc --noEmit` and `npx vitest run` (both must stay clean).
- `src/core/` is pure TypeScript with no Forge imports; adapters, resolvers and UI sit around it.
- Never put a number in the UI or a report that the engine did not compute. A count of zero means "missing", not 0.
- User-facing words are plain: say "funder profile" or "evidence map", never "template", and keep jargon out of the UI.
- No secrets, tokens or personal data in the repo or in logs.
