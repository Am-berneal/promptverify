# Contributing to PromptVerify

This project is early and the contribution surface is intentionally small right now — most of what's useful to add is **detection coverage**, not new architecture.

## Adding a new Scanner pattern

Patterns currently live inline in `src/scanner.ts`:

- `LIKELY_UNTRUSTED_NAME` — the regex deciding which interpolated identifiers look user-controlled (e.g. `input`, `req.body`). Extending this is usually a one-line change.
- `isStructurallyDelimited` — decides whether an interpolation is already safely wrapped. If you're adding support for a different delimiter convention (not just `<tag>...</tag>`), this is the function to extend.

If/when the pattern set grows past a handful of regexes, the plan is to split these into a dedicated `src/patterns/` directory — that refactor hasn't happened yet, so for now, edit `scanner.ts` directly.

## Running the checks before you open a PR

```bash
npm install
npm run build
npm test            # offline smoke test — Scanner/Analyst/Fixer, no Ollama needed
node bin/cli.js scan ./demo   # sanity check against the bundled demo app
```

`npm test` currently covers 4 checks (Scanner/Analyst/Fixer only — see the README's "What's real vs. simulated" section for what's *not* covered yet: Consensus and Verifier, both of which need a local Ollama instance to test against).

## What's genuinely useful to contribute right now

- New OWASP LLM Top 10 categories beyond the 2 currently detected (LLM01, LLM02)
- Additional languages beyond JS/TS
- Genuine multi-model-family Consensus (see `runConsensus`'s `models` option in `src/consensus.ts`)
- More smoke-test coverage, especially anything that can test Consensus/Verifier behavior without requiring a live Ollama instance in CI (e.g. a mock Ollama server)

## What to hold off on

Please open an issue before a PR for anything that adds a new output format, integration surface (CI action, VS Code extension, etc.), or dependency — those are deliberately out of scope for now (see the README's roadmap) so the core detection/verification loop doesn't get diluted before it's solid.
