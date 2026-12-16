<div align="center">
  <img src="assets/logo.png" alt="PromptVerify logo" width="140" />

  # PromptVerify

  **Most LLM-security tools flag a problem and stop. PromptVerify re-attacks its own fix — and only calls it solved if the attack fails.**

  [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
  ![Runs on Ollama](https://img.shields.io/badge/runs%20on-Ollama-1E1B4B)
  ![Node](https://img.shields.io/badge/node-%3E%3D18-22C55E)
  ![Local only](https://img.shields.io/badge/cloud%20calls-0-22C55E)

  [Install](#run-it) · [The verify loop](#the-verify-loop) · [How it works](#how-it-works) · [What's real vs. simulated](#whats-real-vs-simulated-in-this-demo)
</div>

---

> **Note:** `npm version` / `downloads` / `tests passing` badges aren't included above because they'd be false right now — not published to npm yet, no automated test suite yet. They go in the moment both are true, not before.

## The problem

AI apps are shipping with prompt-injection holes — user input wired straight into the instructions an LLM follows — because normal code scanners don't know what a "prompt" is. Tools that *do* understand this threat (garak, PyRIT, Promptfoo) either flag it and stop, or red-team it in a mode totally disconnected from any fix. **Nobody closes the loop: found → fixed → re-checked.**

## The verify loop

This is what makes PromptVerify different from a tool that just reports findings.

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

## How it works

<img src="assets/architecture.svg" alt="PromptVerify architecture: Scanner to Analyst to Consensus to Fixer to Verifier" width="100%" />

1. **Scanner** — regex/AST pass over LLM SDK call sites and tool definitions
2. **Analyst** — shallow (one-hop) taint check: does untrusted input reach this site unguarded?
3. **Consensus** — 3 parallel local-model votes decide if a high/critical finding is real
4. **Fixer** — writes the patch
5. **Verifier** — fires real adversarial payloads at the code *before and after* the patch — pass → fail is the proof

All local. Nothing — code, prompts, results — leaves the machine.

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

## Run it

```bash
# this zip ships with node_modules and a pre-built dist/, so:
ollama serve &              # in another terminal
ollama pull llama3.2        # or any model you have — pass --model to use another

node bin/cli.js scan ./demo              # static only, no Ollama needed
node bin/cli.js full ./demo/vulnerable.js   # full pipeline: scan -> analyze -> consensus -> fix -> verify

# building from source instead of using the included dist/:
npm install && npm run build
```

Everything under `scan` works with zero setup. `full` and `verify` need Ollama
running locally — if it's not reachable, the CLI says so plainly and tells
you what to run, rather than failing silently.
