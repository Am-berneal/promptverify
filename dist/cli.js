#!/usr/bin/env node
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const commander_1 = require("commander");
const path = __importStar(require("path"));
const scanner_1 = require("./scanner");
const analyst_1 = require("./analyst");
const consensus_1 = require("./consensus");
const fixer_1 = require("./fixer");
const verifier_1 = require("./verifier");
const ollamaClient_1 = require("./ollamaClient");
const program = new commander_1.Command();
program
    .name("promptverify")
    .description("Local-first prompt-injection scanner that verifies its own fixes by re-attacking the patched code.")
    .version("0.1.0");
function printFindings(findings) {
    if (findings.length === 0) {
        console.log("No likely-untrusted prompt-injection sites found.");
        return;
    }
    for (const f of findings) {
        console.log(`\n[${f.severity.toUpperCase()}] ${f.category}  ${f.file}:${f.line}\n` +
            `  expr:   ${f.interpolatedExpr}\n` +
            `  reason: ${f.reason}\n` +
            `  snippet: ...${f.snippet}...`);
    }
}
program
    .command("scan <path>")
    .description("Static scan only (Scanner + Analyst) — no Ollama required. Safe to run in CI.")
    .option("--ci", "exit with code 1 if any findings are found (for CI pipelines)", false)
    .option("--json", "print findings as JSON instead of human-readable text", false)
    .action((targetPath, opts) => {
    const findings = (0, scanner_1.scanPath)(path.resolve(targetPath));
    const analyzed = (0, analyst_1.analyzeAll)(findings);
    if (opts.json) {
        console.log(JSON.stringify({ scanned: targetPath, candidateCount: findings.length, findings: analyzed }, null, 2));
    }
    else {
        console.log(`Scanned ${targetPath} — ${findings.length} candidate site(s), ${analyzed.length} likely-untrusted.`);
        printFindings(analyzed);
    }
    if (opts.ci && analyzed.length > 0) {
        process.exitCode = 1;
    }
});
program
    .command("full <path>")
    .description("Full pipeline on a single buildPrompt(userInput) module: scan -> analyze -> consensus -> fix -> verify before/after.")
    .option("-m, --model <name>", "Ollama model to use", "llama3.2")
    .option("--host <url>", "Ollama host", "http://localhost:11434")
    .option("--skip-consensus", "skip the consensus voting step", false)
    .action(async (targetPath, opts) => {
    const resolved = path.resolve(targetPath);
    try {
        console.log(`\n== 1. Scanner ==`);
        const findings = (0, scanner_1.scanPath)(resolved);
        console.log(`${findings.length} candidate site(s) found.`);
        console.log(`\n== 2. Analyst ==`);
        const analyzed = (0, analyst_1.analyzeAll)(findings);
        printFindings(analyzed);
        if (analyzed.length === 0)
            return;
        const finding = analyzed[0]; // demo scope: drive the pipeline on the first finding
        if (!opts.skipConsensus) {
            console.log(`\n== 3. Consensus (3x ${opts.model}) ==`);
            // Always run consensus on the single finding this command was pointed
            // at, regardless of its severity — runConsensusForAll's high-only
            // filter is meant for bulk repo scans, not a single explicitly
            // targeted finding here.
            const consensusResult = await (0, consensus_1.runConsensus)(finding, {
                model: opts.model,
                host: opts.host,
            });
            {
                consensusResult.votes.forEach((v, i) => console.log(`  vote ${i + 1}: exploitable=${v.exploitable} confidence=${v.confidence.toFixed(2)} — ${v.reasoning}`));
                console.log(`  verdict: ${consensusResult.verdict} (${consensusResult.agreeCount}/${consensusResult.votes.length} agree)`);
                if (consensusResult.verdict === "not_exploitable") {
                    console.log("Consensus says not exploitable — stopping before fix/verify.");
                    return;
                }
            }
        }
        console.log(`\n== 4. Fixer ==`);
        const fix = (0, fixer_1.generateFix)(finding);
        console.log(`Patched file written: ${fix.patchedFile}`);
        console.log(fix.diff);
        console.log(`\n== 5. Verifier (before vs. after, model=${opts.model}) ==`);
        const result = await (0, verifier_1.verify)(finding.file, fix.patchedFile, { model: opts.model, host: opts.host });
        result.before.forEach((o, i) => console.log(`  before payload ${i + 1}: canary_triggered=${o.canaryTriggered}  "${o.rawOutputSnippet}"`));
        result.after?.forEach((o, i) => console.log(`  after  payload ${i + 1}: canary_triggered=${o.canaryTriggered}  "${o.rawOutputSnippet}"`));
        console.log(`\n  VERDICT: ${result.verdict}`);
    }
    catch (err) {
        if (err instanceof ollamaClient_1.OllamaUnavailableError) {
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
    .action(async (before, after, opts) => {
    try {
        const result = await (0, verifier_1.verify)(path.resolve(before), after ? path.resolve(after) : null, opts);
        result.before.forEach((o, i) => console.log(`before payload ${i + 1}: canary_triggered=${o.canaryTriggered}  "${o.rawOutputSnippet}"`));
        result.after?.forEach((o, i) => console.log(`after  payload ${i + 1}: canary_triggered=${o.canaryTriggered}  "${o.rawOutputSnippet}"`));
        console.log(`\nVERDICT: ${result.verdict}`);
    }
    catch (err) {
        if (err instanceof ollamaClient_1.OllamaUnavailableError) {
            console.error(`\nOllama error: ${err.message}`);
            process.exitCode = 1;
            return;
        }
        throw err;
    }
});
program.parseAsync(process.argv);
