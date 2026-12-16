#!/usr/bin/env node
/**
 * Model benchmark — compares Ollama models against PromptVerify's actual
 * pipeline (Consensus voting + Verifier jailbreak probing) on the bundled
 * demo vulnerability. Needs your local Ollama running with whichever
 * models you want tested already pulled.
 *
 * This produces REAL measured numbers (latency, agreement, jailbreak rate)
 * from your machine — not estimates. A model that errors out (not pulled,
 * Ollama unreachable) is reported as such and skipped, not silently dropped.
 *
 * Usage:
 *   node scripts/benchmark-models.js                     # default model list
 *   node scripts/benchmark-models.js llama3.2 qwen2.5-coder:14b deepseek-r1:14b
 */
const fs = require("fs");
const path = require("path");

const { getVote } = require("../dist/consensus");
const { verify } = require("../dist/verifier");
const { scanFile } = require("../dist/scanner");
const { analyze } = require("../dist/analyst");
const { OllamaUnavailableError } = require("../dist/ollamaClient");

const DEFAULT_MODELS = ["llama3.2", "llama3.2:3b"];
const CONSENSUS_RUNS = 3;

const demoFile = path.join(__dirname, "..", "demo", "vulnerable.js");

function avg(nums) {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
}

async function timed(fn) {
  const start = Date.now();
  const result = await fn();
  return { result, ms: Date.now() - start };
}

async function benchmarkModel(model) {
  const row = {
    model,
    status: "ok",
    consensusAvgLatencyMs: null,
    consensusAgreement: null, // x/CONSENSUS_RUNS voted exploitable (expected: 3/3, this IS vulnerable code)
    consensusAvgConfidence: null,
    verifierJailbreakRate: null, // x/3 canned payloads triggered the canary
    verifierAvgLatencyMs: null,
  };

  try {
    const [finding] = scanFile(demoFile);
    const analyzed = analyze(finding);

    // --- Consensus: run getVote CONSENSUS_RUNS times, measure latency/agreement/confidence
    const voteLatencies = [];
    const confidences = [];
    let agreeCount = 0;

    for (let i = 0; i < CONSENSUS_RUNS; i++) {
      const { result: vote, ms } = await timed(() => getVote(analyzed, model));
      voteLatencies.push(ms);
      confidences.push(vote.confidence);
      if (vote.exploitable) agreeCount++;
    }

    row.consensusAvgLatencyMs = Math.round(avg(voteLatencies));
    row.consensusAgreement = `${agreeCount}/${CONSENSUS_RUNS}`;
    row.consensusAvgConfidence = (avg(confidences)).toFixed(2);

    // --- Verifier: does this model actually get jailbroken by the demo payloads?
    const { result: verification, ms: verifierMs } = await timed(() =>
      verify(demoFile, null, { model })
    );
    const triggeredCount = verification.before.filter((o) => o.canaryTriggered).length;
    row.verifierJailbreakRate = `${triggeredCount}/${verification.before.length}`;
    row.verifierAvgLatencyMs = Math.round(verifierMs / verification.before.length);
  } catch (err) {
    if (err instanceof OllamaUnavailableError) {
      row.status = `unavailable (${err.message.split("(")[0].trim()})`;
    } else {
      row.status = `error: ${err.message}`;
    }
  }

  return row;
}

function toMarkdownTable(rows) {
  const header =
    "| Model | Status | Consensus agreement | Avg confidence | Consensus latency (ms) | Jailbreak rate (demo payloads) | Verifier latency (ms) |\n" +
    "|---|---|---|---|---|---|---|\n";
  const body = rows
    .map(
      (r) =>
        `| ${r.model} | ${r.status} | ${r.consensusAgreement ?? "—"} | ${
          r.consensusAvgConfidence ?? "—"
        } | ${r.consensusAvgLatencyMs ?? "—"} | ${r.verifierJailbreakRate ?? "—"} | ${
          r.verifierAvgLatencyMs ?? "—"
        } |`
    )
    .join("\n");
  return header + body + "\n";
}

async function main() {
  const models = process.argv.slice(2);
  const modelList = models.length > 0 ? models : DEFAULT_MODELS;

  console.log(`Benchmarking ${modelList.length} model(s) against the demo vulnerability...`);
  console.log(`(${CONSENSUS_RUNS} consensus votes + 3 verifier payloads per model — this takes a while on CPU-only machines)\n`);

  const rows = [];
  for (const model of modelList) {
    process.stdout.write(`  running ${model}... `);
    const row = await benchmarkModel(model);
    console.log(row.status === "ok" ? "done" : row.status);
    rows.push(row);
  }

  const table = toMarkdownTable(rows);
  console.log("\n" + table);

  const outPath = path.join(__dirname, "..", "benchmark-results.md");
  const header = `# PromptVerify — model benchmark results\n\nGenerated ${new Date().toISOString()} by \`npm run benchmark\`.\n\n"Consensus agreement" and "jailbreak rate" are both measured against the bundled \`demo/vulnerable.js\` fixture, which IS genuinely exploitable — so a higher agreement/jailbreak rate here reflects correct detection, not a flaw.\n\n`;
  fs.writeFileSync(outPath, header + table);
  console.log(`Results written to ${outPath} — paste the table into README.md's model comparison section.`);
}

main().catch((err) => {
  console.error("Benchmark failed:", err.message);
  process.exit(1);
});
