# PromptVerify

*(working name — swap for whatever you're shipping under)*

> **Most LLM-security tools flag a problem and stop. PromptVerify re-attacks its own fix — and only calls it solved if the attack fails.**

---

## The problem

AI apps are shipping with prompt-injection holes — user input wired straight into the instructions an LLM follows — because normal code scanners don't know what a "prompt" is. Tools that *do* understand this threat (garak, PyRIT, Promptfoo) either flag it and stop, or red-team it in a mode totally disconnected from any fix. **Nobody closes the loop: found → fixed → re-checked.**

## The fix

```
code ─▶ Scanner ─▶ Analyst ─▶ Consensus ─▶ Fixer ─▶ Verifier ─▶ report
         (finds)   (traces)   (votes)     (patches) (re-attacks)
```

1. **Scanner** — finds risky LLM call sites (regex/AST)
2. **Analyst** — checks if untrusted input actually reaches them unguarded
3. **Consensus** — 3 local-model votes decide if a high/critical finding is real
4. **Fixer** — writes the patch
5. **Verifier** — fires the real exploit at the code *before and after* the patch — pass → fail is the proof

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
