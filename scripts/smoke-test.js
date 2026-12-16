#!/usr/bin/env node
/**
 * Smoke test — offline, no Ollama required.
 *
 * This is intentionally small and honest: it proves the Scanner + Fixer
 * closed-loop claim in the README is mechanically true, not a full test
 * suite. Consensus and Verifier (both Ollama-dependent) aren't covered
 * here — that's disclosed in the README, not hidden.
 */
const assert = require("assert");
const path = require("path");
const fs = require("fs");

const { scanFile } = require("../dist/scanner");
const { analyze } = require("../dist/analyst");
const { generateFix } = require("../dist/fixer");

let passed = 0;
function check(label, fn) {
  try {
    fn();
    console.log(`  ok  — ${label}`);
    passed++;
  } catch (err) {
    console.error(`FAIL — ${label}`);
    console.error(`       ${err.message}`);
    process.exitCode = 1;
  }
}

const vulnerablePath = path.join(__dirname, "..", "demo", "vulnerable.js");
const fixedPath = path.join(__dirname, "..", "demo", "fixed.js");
const generatedFixPath = path.join(__dirname, "..", "demo", "vulnerable.promptverify-fixed.js");

console.log("Scanner + Analyst + Fixer smoke test\n");

check("Scanner flags the vulnerable demo file", () => {
  const findings = scanFile(vulnerablePath);
  assert.strictEqual(findings.length, 1, `expected 1 finding, got ${findings.length}`);
  assert.strictEqual(findings[0].interpolatedExpr, "userInput");
});

check("Scanner does NOT flag the already-fixed demo file", () => {
  const findings = scanFile(fixedPath);
  assert.strictEqual(findings.length, 0, `expected 0 findings, got ${findings.length}`);
});

check("Analyst traces the finding to a function parameter", () => {
  const [finding] = scanFile(vulnerablePath);
  const result = analyze(finding);
  assert.strictEqual(result.likelyUntrusted, true);
});

check("Fixer's generated patch stops matching the Scanner's vulnerable pattern", () => {
  const [finding] = scanFile(vulnerablePath);
  const analyzed = analyze(finding);
  generateFix(analyzed);
  assert.ok(fs.existsSync(generatedFixPath), "patched file was not written");
  const afterFindings = scanFile(generatedFixPath);
  assert.strictEqual(
    afterFindings.length,
    0,
    "Fixer's own output still triggers the Scanner — the closed loop is broken"
  );
  fs.unlinkSync(generatedFixPath); // clean up the generated artifact
});

console.log(`\n${passed}/4 checks passed.`);
if (process.exitCode) {
  console.error("\nSmoke test FAILED.");
  process.exit(1);
} else {
  console.log("\nAll smoke tests passed. (Consensus + Verifier need Ollama — not covered here, see README.)");
}
