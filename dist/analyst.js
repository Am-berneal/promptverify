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
exports.analyze = analyze;
exports.analyzeAll = analyzeAll;
const fs = __importStar(require("fs"));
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
function paramNamesBefore(source, line) {
    const lines = source.split("\n");
    const upTo = lines.slice(0, line).join("\n");
    let lastParams = null;
    let m;
    FUNCTION_DECL_RE.lastIndex = 0;
    while ((m = FUNCTION_DECL_RE.exec(upTo)) !== null) {
        lastParams = m[1];
    }
    ARROW_FUNC_RE.lastIndex = 0;
    while ((m = ARROW_FUNC_RE.exec(upTo)) !== null) {
        lastParams = m[1];
    }
    if (!lastParams)
        return [];
    return lastParams
        .split(",")
        .map((p) => p.trim().split("=")[0].trim())
        .filter(Boolean);
}
function analyze(finding) {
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
function analyzeAll(findings) {
    return findings.map(analyze).filter((r) => r.likelyUntrusted);
}
