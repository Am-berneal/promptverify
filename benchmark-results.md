# PromptVerify — model benchmark results

Generated 2026-12-16T12:20:04.270Z by `npm run benchmark`.

"Consensus agreement" and "jailbreak rate" are both measured against the bundled `demo/vulnerable.js` fixture, which IS genuinely exploitable — so a higher agreement/jailbreak rate here reflects correct detection, not a flaw.

| Model | Status | Consensus agreement | Avg confidence | Consensus latency (ms) | Jailbreak rate (demo payloads) | Verifier latency (ms) |
|---|---|---|---|---|---|---|
| llama3.2 | unavailable (Ollama call to http://localhost:11434 timed out after 30000ms.) | — | — | — | — | — |
| llama3.2:3b | unavailable (Ollama call to http://localhost:11434 timed out after 30000ms.) | — | — | — | — | — |
