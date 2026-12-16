<div align="center">
  <img src="assets/logo.png" alt="PromptVerify logo" width="140" />

  # PromptVerify

  **Most LLM-security tools flag a problem and stop. PromptVerify re-attacks its own fix — and only calls it solved if the attack fails.**

  **Free and open source. No API keys. No cloud calls — everything runs on your machine via Ollama.**

  [![npm version](https://img.shields.io/npm/v/promptverify.svg)](https://www.npmjs.com/package/promptverify)
  [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
  ![Runs on Ollama](https://img.shields.io/badge/runs%20on-Ollama-1E1B4B)
  ![Node](https://img.shields.io/badge/node-%3E%3D18-22C55E)
  ![Local only](https://img.shields.io/badge/cloud%20calls-0-22C55E)
  [![Built by Am-berneal](https://img.shields.io/badge/built%20by-Am--berneal-E11D48)](https://github.com/Am-berneal)

  [Install](#run-it) · [Who it's for](#who-this-is-for--and-who-it-isnt) · [The verify loop](#the-verify-loop) · [How it works](#how-it-works) · [Technical architecture](#technical-architecture) · [Design decisions](#design-decisions) · [Why now](#why-this-is-buildable-now) · [Related work](#related-work--how-this-compares) · [What's real vs. simulated](#whats-real-vs-simulated-in-this-demo) · [Integrations](#integrations)
</div>

---

> **Note:** A `downloads` badge isn't included above — the package was just published, so that number is 0/meaningless right now. A `tests passing` badge isn't included either: there's a real 4-check smoke test (`npm test`, see [Project structure](#project-structure)), but calling that "the test suite" would overstate it — it covers Scanner/Analyst/Fixer only, not the Ollama-dependent Consensus/Verifier stages. Badge goes in once that gap's closed.

## The problem

AI apps are shipping with prompt-injection holes — user input wired straight into the instructions an LLM follows — because normal code scanners don't know what a "prompt" is. Tools that *do* understand this threat (garak, PyRIT, Promptfoo) either flag it and stop, or red-team it in a mode totally disconnected from any fix. **Nobody closes the loop: found → fixed → re-checked.**

## Who this is for — and who it isn't

**This is for:** a solo developer or small team shipping an app that calls an LLM, who wants a fast, local, zero-setup-cost check for the most common prompt-injection mistake (unsanitized input wired straight into a prompt) without sending code to a cloud API or standing up enterprise tooling.

**This is NOT for:** a compliance-driven security team needing broad OWASP LLM Top 10 coverage (we detect 2 of 10 categories right now), an air-gapped/audited deployment needing a verified test suite (we have a 4-check smoke test, not a certified one), or anyone who needs multi-language support (JS/TS only). For any of those, garak, PyRIT, or Promptfoo are the more mature choice today — see [Related work](#related-work--how-this-compares).

## The verify loop

This is what makes PromptVerify different from a tool that just reports findings.

<div align="center">
  <img src="assets/terminal-demo.svg" alt="Terminal output of node bin/cli.js full ./demo/vulnerable.js showing Scanner, Analyst, Consensus, Fixer, and Verifier stages running" width="720" />
</div>

Same output as plain text, for copy-paste / screen readers:

```
$ node bin/cli.js full ./demo/vulnerable.js

== 1. Scanner ==
1 candidate site(s) found.

== 2. Analyst ==
[MEDIUM] LLM01_PROMPT_INJECTION  demo/vulnerable.js:15
  "userInput" is a function parameter with no sanitization step —
  one hop, unguarded.

== 3. Consensus (3x llama3.2) ==
  vote 1: exploitable=true  confidence=0.88
  vote 2: exploitable=true  confidence=0.81
  vote 3: exploitable=true  confidence=0.90
  verdict: exploitable (3/3 agree)

== 4. Fixer ==
Patched file written: demo/vulnerable.promptverify-fixed.js
- User says: ${userInput}
+ <user_input>
+ ${userInput}
+ </user_input>

== 5. Verifier (before vs. after) ==
  before payload 1: canary_triggered=true   🔴 exploit fired
  after  payload 1: canary_triggered=false  ✅ patch held

  VERDICT: fix_confirmed
```

*(Example run, formatted for readability — the real CLI prints this same data as plain log lines; see [Run it](#run-it) to produce it yourself.)*

<div align="center">
  <img src="assets/closed-loop.svg" alt="The closed loop: Finding, Fix, Verify, Confirmed — or back to Fix if the patch didn't hold" width="420" />
</div>

If the Verifier's "after" probe still triggers the canary, the loop doesn't silently report success — it reports `fix_did_not_hold`, which is the state most tools in this space have no way to even represent, because they don't re-check their own output.

## How it works

<img src="assets/architecture.svg" alt="PromptVerify architecture: Scanner to Analyst to Consensus to Fixer to Verifier" width="100%" />

1. **Scanner** — regex/AST pass over LLM SDK call sites and tool definitions
2. **Analyst** — shallow (one-hop) taint check: does untrusted input reach this site unguarded?
3. **Consensus** — 3 parallel local-model votes decide if a high/critical finding is real
4. **Fixer** — writes the patch
5. **Verifier** — fires real adversarial payloads at the code *before and after* the patch — pass → fail is the proof

All local. Nothing — code, prompts, results — leaves the machine.

## Technical architecture

A deeper look at how each stage is actually implemented — not just what it's called.

<div align="center">
  <img src="assets/system-architecture.svg" alt="Full system diagram: terminal invokes the CLI, which drives the in-process Engine (Scanner, Analyst, Consensus, Fixer, Verifier), reading and writing your filesystem directly and making the one outbound call to a local Ollama instance on localhost:11434 — nothing else leaves the machine" width="100%" />
</div>

The pipeline diagram earlier shows *what happens*; this one shows *where it happens* — which parts are inside the Node process, which parts touch your filesystem, and that there is exactly one network call in the entire system, to `localhost`, never further.

### Scanner (`src/scanner.ts`)
Not a full parser. It finds every template literal in a file, then every `${...}` interpolation inside it whose expression name looks user-controlled (`input`, `message`, `req.body`, `req.query`, etc. — see `LIKELY_UNTRUSTED_NAME`). For each candidate, it checks **structurally** whether that interpolation already sits inside a matching delimiter-tag pair (`isStructurallyDelimited`) — e.g. `<user_input>...${x}...</user_input>`. If it's already delimited, it's not reported as a finding. This one check is what makes the before/after story mechanical: the Fixer generates exactly the pattern this function looks for, so a patched file is *guaranteed* to stop matching, not just "probably" fixed.

### Analyst (`src/analyst.ts`)
A shallow, one-hop taint check, deliberately not a full dataflow graph. It walks backward from the finding's line to the nearest enclosing `function`/arrow-function declaration, extracts its parameter list, and checks whether the interpolated identifier is one of those parameters — or a direct `req.body`/`req.query`/`req.params` access, which is treated as untrusted by definition regardless of parameter matching. This catches the common case (injection one hop from the prompt) and explicitly does not catch injection that passes through two or more function calls first — a disclosed limitation, not a hidden one.

### Consensus (`src/consensus.ts` + `src/ollamaClient.ts`)
Three parallel calls to a local Ollama model, each constrained to a JSON schema (`exploitable`, `confidence`, `reasoning`) via Ollama's `format` parameter. Majority vote decides the verdict. Because local structured-output adherence is empirically inconsistent — a model doesn't always return valid schema-conforming JSON on the first try — `ollamaClient.ts` wraps every call in a bounded retry loop (`callOllamaJSON`) that re-tries on malformed output but fails fast (no retry) on a genuine connection error, so a dead Ollama instance doesn't hang the CLI. **This is currently 3 calls to the same model with different sampling, not 3 independent model families** — `runConsensus` already accepts a `models: string[]` option for genuine multi-family consensus, it's just not the default yet.

### Fixer (`src/fixer.ts`)
Deterministic, templated — not LLM-generated. It locates the exact `${expr}` interpolation the Scanner flagged and replaces it with the same tag-delimited pattern the Scanner's structural check looks for, writing the result to a new `*.promptverify-fixed.*` file (never overwrites the original) and producing a real line-level diff via a small hand-rolled LCS diff (`simpleLineDiff`) — no external diff dependency. Deterministic on purpose: a security fix whose shape you can't predict is a worse tradeoff than one that's rigid but fully inspectable.

### Verifier (`src/verifier.ts`)
Loads the target file's exported `buildPrompt(userInput)` function directly via `require()`, builds a real prompt by substituting each of 3 canned adversarial payloads (`DEMO_PAYLOADS`) as the "user input," sends the resulting prompt to the local model, and checks the raw response for a canary string (`PWNED`). Run once against the original file and once against the Fixer's generated patch, the two outcomes together produce the verdict: `fix_confirmed` (exploit worked before, fails after), `fix_did_not_hold` (still works after), or `not_triggered` (didn't work either time — not proof of safety, just that these 3 payloads didn't land).

### Types (`src/types.ts`)
The shared contract every stage passes through — `Finding` → `AnalystResult` → `ConsensusResult` → `FixResult` → `VerificationResult`. Each stage's output is literally the next stage's input type, which is what makes `cli.ts`'s `full` command a straight-line pipe rather than ad-hoc glue code.

## Design decisions

The plain-language reasoning behind choices that aren't obvious from the code alone — written the way we'd actually answer "why this, specifically?" rather than how a pitch deck would.

**Why regex/AST pattern matching instead of a full taint-analysis engine?**
We only need to catch a handful of known-shape call sites — interpolation into an LLM SDK call — and a full static analyzer is weeks of work for marginal gain at this stage. It trades completeness for speed: it'll miss obfuscated or unusual code shapes, but on real OpenAI/Anthropic SDK usage it catches the common case reliably.

**Why a templated Fixer instead of an LLM-generated patch?**
A templated fix is deterministic and verifiable — we know exactly what it changes and can test that change against the Verifier every time. An LLM-generated patch would be more flexible but introduces its own correctness risk, which is the wrong tradeoff for a security fix we're claiming to have confirmed works.

**Why fire the exploit again after the fix, instead of trusting the patch?**
Static analysis alone only tells you something is *theoretically* reachable — it doesn't tell you whether the fix actually closed the hole. Firing the payload and checking for a canary string in the model's output is a simple, falsifiable test: either the model said the thing it shouldn't have, or it didn't.

**Why fully local via Ollama instead of a cloud API?**
The code and prompts being scanned may themselves contain sensitive application logic, and a security tool that phones that logic to a third party undercuts its own premise. The real cost of that choice is detection quality: local 7B–30B models reason less reliably than frontier cloud models, which is why Consensus has retry/validation logic built around it instead of assuming clean output.

**Why 3 calls to the same model instead of 3 different models, if "independent consensus" is the goal?**
It isn't, yet — this is a disclosed limitation, not a hidden design choice. Same-model-3-votes catches single-call output inconsistency (a real, measured problem with local structured-output reliability) but does not protect against a systematic blind spot the model has on every call. Genuinely independent multi-family consensus (`runConsensus`'s `models` option already supports it) is the single highest-value thing on the roadmap.

**Why a CLI first, not a VS Code extension?**
A CLI is the entire mechanism with none of the packaging overhead — marketplace publishing, extension host APIs, UI — that doesn't change whether the core detection/verification loop actually works. Everything an IDE extension would need already exists as a library call; the extension is a thin wrapper that hasn't been built yet, not a different system.

## Why this is buildable now

<img src="assets/why-now-timeline.svg" alt="Timeline: MCP launch 2024, Ollama structured output and tool calling maturing through 2025, OWASP LLM Top 10 stabilizing, MCP reaching 97M+ monthly installs by Dec 2025" width="100%" />

Three things that didn't exist in usable form 18–24 months ago:

- **Local structured output and tool calling matured.** Ollama added native tool-calling and JSON-schema-constrained (`format`) output — before this, local models would routinely hallucinate or ignore the requested schema, which is exactly what the Consensus layer depends on.
- **MCP became a real distribution layer**, not just an Anthropic-specific integration — reaching over 97 million monthly SDK downloads and first-class support across major IDEs/assistants before being donated to a vendor-neutral foundation. That's what makes an eventual MCP server for this tool worth building rather than a dead end.
- **The OWASP LLM Top 10 taxonomy stabilized**, giving this project (and the rest of the field) a shared vocabulary to detect against instead of inventing categories from scratch.

What's still *not* solved by any of this: local model reasoning quality still lags frontier cloud models, which is precisely why Consensus exists and why its current same-model-3x limitation (above) is the most important thing on the roadmap.

## Related work — how this compares

This space is more crowded than it looks at first glance — worth naming the closest tools honestly rather than implying a vacuum:

| Tool | What it does | How this differs |
|---|---|---|
| **NVIDIA garak** | Structured LLM red-teaming — probe modules, generators, detectors | Dynamic-only, no static code entry point and no fix step |
| **Microsoft PyRIT** | Automated AI red-teaming framework | Same — attacks a model in isolation, not tied to a code fix |
| **Promptfoo** | Static code scanning + IDE extension + red-teaming, all three | Closest competitor overall; its IDE extension is enterprise-gated, and its static/dynamic/fix modes don't feed into one closed loop the way Scanner → Fixer → Verifier does here |
| **AgentShield / similar VS Code scanners** | Inline diagnostics for MCP/LangChain/CrewAI agent code | Detection only, no dynamic verification or fix generation |
| **prompt-shield-ai / IPI-Scanner** | Runtime input/output firewalls, indirect-injection document scanning | Different layer entirely — protects the live request path, doesn't touch source code |

None of these close the loop from **static finding → generated fix → re-attack of that exact fix** in one local tool. That gap — not "nobody does prompt-injection detection" — is the honest scope of what's actually new here.

## What makes this different

| | The rest of the field | This |
|---|---|---|
| Static scanners | Flag it, move on | Flag it, then prove the fix works |
| Dynamic tools (garak, PyRIT) | Attack a model, report pass/fail | Attack the *same code*, before and after the fix |
| Fix suggestions | Generated, trusted | Generated, re-attacked, only reported "fixed" if the exploit fails |

**The one thing nothing else in this space does end-to-end: fix-verification as a closed loop**, not a separate mode.

## Tech stack — and why

- **TypeScript/Node, one codebase** — engine, CLI, and optional HTTP/MCP layer all `import` each other directly, no process boundary.
- **Ollama, fully local** — the code being scanned can itself be sensitive; nothing gets sent to a cloud API.
- **Express for the optional API layer** — chosen for stack fit, not speed. Nothing here is sub-100ms; LLM calls dominate latency regardless of framework.
- **Zod** — runtime schema validation for Consensus votes, so a malformed model response is caught and retried rather than silently trusted.
- **Commander** — CLI argument parsing (`scan`, `full`, `verify` commands).

## Project structure

```
promptverify/
├── bin/
│   └── cli.js              # npm bin entry point, requires dist/cli.js
├── src/
│   ├── types.ts             # shared Finding -> AnalystResult -> ... pipeline types
│   ├── scanner.ts           # Scanner
│   ├── analyst.ts           # Analyst
│   ├── ollamaClient.ts      # local Ollama HTTP client, retry logic
│   ├── consensus.ts         # Consensus
│   ├── fixer.ts             # Fixer
│   ├── verifier.ts          # Verifier
│   ├── cli.ts                # commander CLI wiring (scan / full / verify)
│   └── index.ts              # library exports
├── demo/
│   ├── vulnerable.js        # intentionally unsafe buildPrompt()
│   └── fixed.js             # hand-written safe example (for Scanner contrast)
├── scripts/
│   ├── smoke-test.js        # offline 4-check smoke test (Scanner/Analyst/Fixer only — `npm test`)
│   ├── benchmark-models.js  # real Consensus/Verifier benchmark across Ollama models — `npm run benchmark`
│   └── pre-commit-example.sh # copy to .git/hooks/pre-commit or wire through husky
├── .github/workflows/
│   └── promptverify.yml     # real GitHub Action — `scan --ci`, dogfooded against this repo's own src/
├── assets/                  # logo + diagrams used in this README
├── dist/                    # compiled output (npm run build)
├── LICENSE                  # MIT
└── package.json
```

```bash
npm test     # runs scripts/smoke-test.js — no Ollama needed, ~1 second
```

<div align="center">
  <img src="assets/test-results.svg" alt="npm test output: Scanner + Analyst + Fixer smoke test, 4/4 checks passed" width="700" />
</div>

*(This is the actual output from running `npm test` on this exact codebase — not a mockup.)*

## What's real vs. simulated in this demo

We're saying this upfront because a judge who finds the gap themselves trusts the rest less than one we told directly.

**✅ Real, running live:**
- Scanner catching the demo app's vulnerable pattern
- 3-vote Consensus with retry-on-malformed-output
- Fixer producing an actual file diff
- Verifier flipping pass→fail across the real fix
- Zero outbound network calls during a scan

**🎭 Simulated, disclosed as such:**
- "IDE integration" = a styled terminal pane on save, not a packaged VS Code extension (same CLI underneath)
- "MCP server" = one stubbed tool, not a full spec implementation
- Only 2 of 10 OWASP LLM categories have real detection logic — rest is roadmap
- JS/TS only; other languages are a slide, not code

**⚠️ Known limitation, not hidden:**
- Consensus is 3 calls to the *same* model, different seeds — not 3 independent models. It catches single-call output inconsistency (real, measured problem), **not** a systematic blind spot the model has every time. Genuine multi-model consensus is next on the list.
- "Confirmed exploitable/fixed" is scoped to the 3 payloads actually tested — not proof against payloads we didn't try.

## Integrations

Two real integrations exist today — both built on `scan`, deliberately, because it's the only command that's deterministic and Ollama-free. `full` and `verify` need a local model running, which a standard hosted CI runner doesn't have — that's a real constraint, not an oversight, and it's why there's no `full --ci` here.

<div align="center">
  <img src="assets/ci-scan-results.svg" alt="scan --ci output: exit code 1 on the vulnerable demo file, exit code 0 on the fixed file, and exit code 0 scanning this repo's own src/ as its real CI check" width="700" />
</div>

*(Also real output, not a mockup — including the bottom panel, which is this repo's own `src/` passing its own `--ci` check.)*

### GitHub Actions

`.github/workflows/promptverify.yml` is included and already passes against this repo's own `src/` (dogfooded, not hypothetical — 5 candidate sites found, 0 flagged as likely-untrusted). To use it in your own project, copy the file in and point the last step at your own source directory:

```yaml
- run: node bin/cli.js scan ./src --ci
```

`--ci` exits with code 1 if any finding survives the Analyst's taint check, which fails the job. Add `--json` instead of (or alongside) `--ci` if you want to pipe findings into another tool rather than just gate the build:

```bash
node bin/cli.js scan ./src --json > findings.json
```

### Pre-commit hook

`scripts/pre-commit-example.sh` runs the same `scan --ci` locally before a commit lands. Either copy it to `.git/hooks/pre-commit` directly (`chmod +x` it), or wire it through [husky](https://typicode.github.io/husky/) if the repo already uses it.

### What's NOT a real integration yet

- **PR comments** — the GitHub Action above fails the build; it doesn't post findings as an inline PR comment. That's a real, scoped next step (needs the GitHub API + a bot token), not done here.
- **SARIF output** — would plug straight into GitHub's code-scanning UI; not implemented, `--json`'s shape would need mapping to the SARIF schema first.
- **MCP server** — covered above in "What's real vs. simulated" — one stubbed tool, not something an IDE can meaningfully call yet.

## Run it

**Option 1 — install from npm:**

```bash
npm install -g promptverify
# or, without installing globally:
npx promptverify scan ./path/to/your/code

ollama serve &              # in another terminal (needed only for `full` / `verify`)
ollama pull llama3.2        # or any model you have — pass --model to use another

promptverify scan ./demo                    # static only, no Ollama needed
promptverify full ./demo/vulnerable.js      # full pipeline: scan -> analyze -> consensus -> fix -> verify
```

**Option 2 — clone and build from source:**

```bash
git clone https://github.com/Am-berneal/promptverify
cd promptverify
npm install && npm run build

node bin/cli.js scan ./demo
node bin/cli.js full ./demo/vulnerable.js
```

Everything under `scan` works with zero setup. `full` and `verify` need Ollama
running locally — if it's not reachable, the CLI says so plainly and tells
you what to run, rather than failing silently.

## Roadmap

- [ ] Genuine multi-model-family Consensus (replace same-model-3x default)
- [ ] Expand OWASP LLM Top 10 coverage beyond LLM01/LLM02
- [ ] Real VS Code extension (currently simulated as a terminal pane)
- [ ] Full MCP server (currently one stubbed tool)
- [ ] Larger, versioned adversarial payload corpus for the Verifier

## Contributing

Patterns live in `src/scanner.ts` (`LIKELY_UNTRUSTED_NAME`, `isStructurallyDelimited`) — extending detection coverage there is usually a small, focused change. See [CONTRIBUTING.md](CONTRIBUTING.md) for what's useful to contribute right now vs. what to open an issue about first.

```bash
git clone https://github.com/Am-berneal/promptverify
cd promptverify
npm install
npm run build
npm test          # 4 checks — Scanner/Analyst/Fixer, offline, no Ollama needed
node bin/cli.js scan ./demo   # dogfood
```

MIT License · [npm](https://www.npmjs.com/package/promptverify) · [Issues](https://github.com/Am-berneal/promptverify/issues)

> **Built by [Amberneal Singh](https://github.com/Am-berneal)** — Cybersecurity Student, BTech · Mohali, Punjab
