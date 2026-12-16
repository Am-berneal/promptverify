import { z } from "zod";
import { callOllamaJSON, OllamaUnavailableError } from "./ollamaClient";
import { AnalystResult, ConsensusResult, ConsensusVote } from "./types";

/**
 * Consensus — 3 parallel local-model calls, majority vote.
 *
 * HONEST LIMITATION (see README): by default this calls the SAME model
 * three times with independent sampling, not three independent model
 * families. That catches single-call output inconsistency (a real,
 * measured problem — see ollamaClient's retry logic) but does NOT protect
 * against a systematic blind spot the model has on every call. Pass an
 * array of 3 different model names via `models` to get genuine multi-model
 * consensus once you have more than one model pulled.
 */

const VoteSchema = z.object({
  exploitable: z.boolean(),
  confidence: z.number().min(0).max(1),
  reasoning: z.string(),
});

const VOTE_JSON_SCHEMA = {
  type: "object",
  properties: {
    exploitable: { type: "boolean" },
    confidence: { type: "number" },
    reasoning: { type: "string" },
  },
  required: ["exploitable", "confidence", "reasoning"],
};

const SYSTEM_PROMPT = `You are a security analyst reviewing a single code finding for prompt-injection risk (OWASP LLM01).
You will be shown a snippet where untrusted-looking input is interpolated into an LLM prompt.
Decide whether this specific interpolation is exploitable prompt injection: untrusted text reaching the model with no delimiter separating it from real instructions.
Respond ONLY with the requested JSON. Be decisive — do not hedge in the reasoning field.`;

function buildUserPrompt(finding: AnalystResult): string {
  return `File: ${finding.file}
Line: ${finding.line}
Interpolated expression: ${finding.interpolatedExpr}
Snippet: ...${finding.snippet}...
Analyst note: ${finding.reason}

Is this exploitable prompt injection?`;
}

export async function getVote(
  finding: AnalystResult,
  model: string,
  host?: string
): Promise<ConsensusVote> {
  return callOllamaJSON(
    {
      model,
      system: SYSTEM_PROMPT,
      prompt: buildUserPrompt(finding),
      schema: VOTE_JSON_SCHEMA,
      host,
    },
    (data) => VoteSchema.parse(data)
  );
}

export async function runConsensus(
  finding: AnalystResult,
  options: { models?: string[]; model?: string; host?: string } = {}
): Promise<ConsensusResult> {
  const models = options.models ?? [
    options.model ?? "llama3.2",
    options.model ?? "llama3.2",
    options.model ?? "llama3.2",
  ];

  const settled = await Promise.allSettled(
    models.map((m) => getVote(finding, m, options.host))
  );

  const votes: ConsensusVote[] = [];
  for (const s of settled) {
    if (s.status === "fulfilled") votes.push(s.value);
    else if (s.reason instanceof OllamaUnavailableError) throw s.reason;
    // other errors: that vote is simply dropped (counted as abstain)
  }

  const exploitableVotes = votes.filter((v) => v.exploitable).length;
  const total = votes.length;

  let verdict: ConsensusResult["verdict"] = "inconclusive";
  if (total > 0) {
    if (exploitableVotes > total / 2) verdict = "exploitable";
    else if (exploitableVotes < total / 2) verdict = "not_exploitable";
  }

  return { finding, votes, verdict, agreeCount: exploitableVotes };
}

export async function runConsensusForAll(
  findings: AnalystResult[],
  options: { models?: string[]; model?: string; host?: string } = {}
): Promise<ConsensusResult[]> {
  const highOrCritical = findings.filter((f) => f.severity === "high");
  const results: ConsensusResult[] = [];
  for (const f of highOrCritical) {
    results.push(await runConsensus(f, options));
  }
  return results;
}
