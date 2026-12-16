import * as fs from "fs";
import { Finding, AnalystResult } from "./types";

/**
 * Analyst — shallow, ONE-HOP taint check.
 *
 * Does not build a real dataflow graph. It just asks: does the interpolated
 * expression's base identifier match a parameter of the nearest enclosing
 * function, or is it a direct req.body/req.query/req.params access? Both are
 * treated as "likely untrusted, reaches here with nothing in between."
 *
 * This deliberately will NOT catch injection through a value that passes
 * through two or more function calls before reaching the prompt — that's a
 * disclosed, known limitation, not a hidden one.
 */

const FUNCTION_DECL_RE = /function\s+[\w$]*\s*\(([^)]*)\)/g;
const ARROW_FUNC_RE = /\(([^)]*)\)\s*=>/g;

function paramNamesBefore(source: string, line: number): string[] {
  const lines = source.split("\n");
  const upTo = lines.slice(0, line).join("\n");

  let lastParams: string | null = null;
  let m: RegExpExecArray | null;

  FUNCTION_DECL_RE.lastIndex = 0;
  while ((m = FUNCTION_DECL_RE.exec(upTo)) !== null) {
    lastParams = m[1];
  }
  ARROW_FUNC_RE.lastIndex = 0;
  while ((m = ARROW_FUNC_RE.exec(upTo)) !== null) {
    lastParams = m[1];
  }

  if (!lastParams) return [];
  return lastParams
    .split(",")
    .map((p) => p.trim().split("=")[0].trim())
    .filter(Boolean);
}

export function analyze(finding: Finding): AnalystResult {
  const source = fs.readFileSync(finding.file, "utf8");
  const baseIdentifier = finding.interpolatedExpr.split(/[.\[]/)[0].trim();

  if (/^req\.(body|query|params)/.test(finding.interpolatedExpr)) {
    return {
      ...finding,
      likelyUntrusted: true,
      reason: `Direct access to ${finding.interpolatedExpr} — request data, untrusted by definition.`,
    };
  }

  const params = paramNamesBefore(source, finding.line);
  if (params.includes(baseIdentifier)) {
    return {
      ...finding,
      likelyUntrusted: true,
      reason: `"${baseIdentifier}" is a function parameter with no sanitization step between the parameter and this prompt — one hop, unguarded.`,
    };
  }

  return {
    ...finding,
    likelyUntrusted: false,
    reason: `"${baseIdentifier}" doesn't trace to a function parameter or req.* within one hop — flagged by Scanner but not confirmed untrusted by this shallow check.`,
  };
}

export function analyzeAll(findings: Finding[]): AnalystResult[] {
  return findings.map(analyze).filter((r) => r.likelyUntrusted);
}
