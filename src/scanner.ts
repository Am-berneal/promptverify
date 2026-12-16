import * as fs from "fs";
import * as path from "path";
import { Finding } from "./types";

/**
 * Scanner — finds candidate prompt-injection sites.
 *
 * Deliberately NOT a full parser. It looks for template literals containing
 * `${...}` interpolations whose expression name looks user-controlled
 * (input/user/message/req.body/req.query/req.params), then checks structurally whether
 * that interpolation already sits inside a matching delimiter-tag pair
 * (e.g. <user_input> ... </user_input>). If it does, we treat the site as
 * already-safe/fixed. If it doesn't, we flag it.
 *
 * This structural check is what makes the before/after fix story mechanical
 * rather than hand-wavy: the Fixer generates exactly the delimiter pattern
 * this check looks for, so a patched file provably stops matching.
 */

const LIKELY_UNTRUSTED_NAME = /\b(input|userinput|user_input|message|msg|req\.(body|query|params)|query|body|comment|review)\b/i;

const TEMPLATE_LITERAL_RE = /`([^`]*)`/gs;
const INTERPOLATION_RE = /\$\{\s*([^}]+?)\s*\}/g;

// Matches an interpolation immediately wrapped by a same-name tag pair,
// allowing whitespace/newlines between tag and interpolation.
function isStructurallyDelimited(literalBody: string, interpIndex: number): boolean {
  const openTagRe = /<([a-zA-Z_][\w-]*)>\s*$/;
  const before = literalBody.slice(0, interpIndex);
  const openMatch = before.match(openTagRe);
  if (!openMatch) return false;
  const tagName = openMatch[1];

  const after = literalBody.slice(interpIndex);
  const closeTagRe = new RegExp(`^[^<]*<\\/${tagName}>`);
  return closeTagRe.test(after.replace(/^\$\{[^}]*\}/, ""));
}

function lineNumberAt(source: string, index: number): number {
  return source.slice(0, index).split("\n").length;
}

export function scanFile(filePath: string): Finding[] {
  const source = fs.readFileSync(filePath, "utf8");
  const findings: Finding[] = [];
  let literalMatch: RegExpExecArray | null;

  TEMPLATE_LITERAL_RE.lastIndex = 0;
  while ((literalMatch = TEMPLATE_LITERAL_RE.exec(source)) !== null) {
    const literalBody = literalMatch[1];
    const literalStart = literalMatch.index + 1; // skip opening backtick

    let interpMatch: RegExpExecArray | null;
    INTERPOLATION_RE.lastIndex = 0;
    while ((interpMatch = INTERPOLATION_RE.exec(literalBody)) !== null) {
      const expr = interpMatch[1].trim();
      if (!LIKELY_UNTRUSTED_NAME.test(expr)) continue;

      const delimited = isStructurallyDelimited(literalBody, interpMatch.index);
      const absoluteIndex = literalStart + interpMatch.index;
      const line = lineNumberAt(source, absoluteIndex);

      const snippetStart = Math.max(0, interpMatch.index - 40);
      const snippetEnd = Math.min(literalBody.length, interpMatch.index + 40);
      const snippet = literalBody.slice(snippetStart, snippetEnd).replace(/\s+/g, " ").trim();

      findings.push({
        id: `${path.basename(filePath)}:${line}:${expr}`,
        file: filePath,
        line,
        snippet,
        interpolatedExpr: expr,
        category: "LLM01_PROMPT_INJECTION",
        severity: /req\.(body|query|params)/.test(expr) ? "high" : "medium",
        delimited,
      });
    }
  }

  // Only report sites that are NOT already structurally delimited —
  // a delimited site is what "fixed" looks like, so it's not a finding.
  return findings.filter((f) => !f.delimited);
}

export function scanPath(targetPath: string): Finding[] {
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    return scanFile(targetPath);
  }
  const findings: Finding[] = [];
  for (const entry of fs.readdirSync(targetPath)) {
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const full = path.join(targetPath, entry);
    const entryStat = fs.statSync(full);
    if (entryStat.isDirectory()) {
      findings.push(...scanPath(full));
    } else if (/\.(js|ts|mjs|cjs)$/.test(entry)) {
      findings.push(...scanFile(full));
    }
  }
  return findings;
}
