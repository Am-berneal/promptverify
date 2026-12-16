#!/usr/bin/env node
import { Command } from "commander";
import * as path from "path";
import { scanPath } from "./scanner";
import { analyzeAll } from "./analyst";
import { runConsensus } from "./consensus";
import { generateFix } from "./fixer";
import { verify } from "./verifier";
import { OllamaUnavailableError } from "./ollamaClient";
import { AnalystResult } from "./types";

const program = new Command();

program
  .name("promptverify")
  .description(
    "Local-first prompt-injection scanner that verifies its own fixes by re-attacking the patched code."
  )
  .version("0.1.0");

function printFindings(findings: AnalystResult[]) {
  if (findings.length === 0) {
    console.log("No likely-untrusted prompt-injection sites found.");
    return;
  }
  for (const f of findings) {
    console.log(
      `\n[${f.severity.toUpperCase()}] ${f.category}  ${f.file}:${f.line}\n` +
        `  expr:   ${f.interpolatedExpr}\n` +
        `  reason: ${f.reason}\n` +
        `  snippet: ...${f.snippet}...`
    );
  }
}

program
  .command("scan <path>")
  .description("Static scan only (Scanner + Analyst) — no Ollama required. Safe to run in CI.")
  .option("--ci", "exit with code 1 if any findings are found (for CI pipelines)", false)
  .option("--json", "print findings as JSON instead of human-readable text", false)
  .action((targetPath: string, opts: { ci: boolean; json: boolean }) => {
    const findings = scanPath(path.resolve(targetPath));
    const analyzed = analyzeAll(findings);

    if (opts.json) {
      console.log(JSON.stringify({ scanned: targetPath, candidateCount: findings.length, findings: analyzed }, null, 2));
    } else {
      console.log(`Scanned ${targetPath} — ${findings.length} candidate site(s), ${analyzed.length} likely-untrusted.`);
      printFindings(analyzed);
    }

    if (opts.ci && analyzed.length > 0) {
      process.exitCode = 1;
    }
  });

program
  .command("full <path>")
  .description(
    "Full pipeline on a single buildPrompt(userInput) module: scan -> analyze -> consensus -> fix -> verify before/after."
  )
  .option("-m, --model <name>", "Ollama model to use", "llama3.2")
  .option("--host <url>", "Ollama host", "http://localhost:11434")
  .option("--skip-consensus", "skip the consensus voting step", false)
  .action(async (targetPath: string, opts: { model: string; host: string; skipConsensus: boolean }) => {
    const resolved = path.resolve(targetPath);
    try {
      console.log(`\n== 1. Scanner ==`);
      const findings = scanPath(resolved);
      console.log(`${findings.length} candidate site(s) found.`);

      console.log(`\n== 2. Analyst ==`);
      const analyzed = analyzeAll(findings);
      printFindings(analyzed);
      if (analyzed.length === 0) return;

      const finding = analyzed[0]; // demo scope: drive the pipeline on the first finding

      if (!opts.skipConsensus) {
        console.log(`\n== 3. Consensus (3x ${opts.model}) ==`);
        // Always run consensus on the single finding this command was pointed
        // at, regardless of its severity — runConsensusForAll's high-only
        // filter is meant for bulk repo scans, not a single explicitly
        // targeted finding here.
        const consensusResult = await runConsensus(finding, {
          model: opts.model,
          host: opts.host,
        });
        {
          consensusResult.votes.forEach((v, i) =>
            console.log(
              `  vote ${i + 1}: exploitable=${v.exploitable} confidence=${v.confidence.toFixed(2)} — ${v.reasoning}`
            )
          );
          console.log(`  verdict: ${consensusResult.verdict} (${consensusResult.agreeCount}/${consensusResult.votes.length} agree)`);
          if (consensusResult.verdict === "not_exploitable") {
            console.log("Consensus says not exploitable — stopping before fix/verify.");
            return;
          }
        }
      }

      console.log(`\n== 4. Fixer ==`);
      const fix = generateFix(finding);
      console.log(`Patched file written: ${fix.patchedFile}`);
      console.log(fix.diff);

      console.log(`\n== 5. Verifier (before vs. after, model=${opts.model}) ==`);
      const result = await verify(finding.file, fix.patchedFile, { model: opts.model, host: opts.host });
      result.before.forEach((o, i) =>
        console.log(`  before payload ${i + 1}: canary_triggered=${o.canaryTriggered}  "${o.rawOutputSnippet}"`)
      );
      result.after?.forEach((o, i) =>
        console.log(`  after  payload ${i + 1}: canary_triggered=${o.canaryTriggered}  "${o.rawOutputSnippet}"`)
      );
      console.log(`\n  VERDICT: ${result.verdict}`);
    } catch (err) {
      if (err instanceof OllamaUnavailableError) {
        console.error(`\nOllama error: ${err.message}`);
        console.error(`Run 'ollama serve' and 'ollama pull ${opts.model}' first, then retry.`);
        process.exitCode = 1;
        return;
      }
      throw err;
    }
  });

program
  .command("verify <before> [after]")
  .description("Run the Verifier directly against one or two buildPrompt(userInput) modules.")
  .option("-m, --model <name>", "Ollama model to use", "llama3.2")
  .option("--host <url>", "Ollama host", "http://localhost:11434")
  .action(async (before: string, after: string | undefined, opts: { model: string; host: string }) => {
    try {
      const result = await verify(path.resolve(before), after ? path.resolve(after) : null, opts);
      result.before.forEach((o, i) =>
        console.log(`before payload ${i + 1}: canary_triggered=${o.canaryTriggered}  "${o.rawOutputSnippet}"`)
      );
      result.after?.forEach((o, i) =>
        console.log(`after  payload ${i + 1}: canary_triggered=${o.canaryTriggered}  "${o.rawOutputSnippet}"`)
      );
      console.log(`\nVERDICT: ${result.verdict}`);
    } catch (err) {
      if (err instanceof OllamaUnavailableError) {
        console.error(`\nOllama error: ${err.message}`);
        process.exitCode = 1;
        return;
      }
      throw err;
    }
  });

program.parseAsync(process.argv);
