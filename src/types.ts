export interface Finding {
  id: string;
  file: string;
  line: number;
  snippet: string;
  interpolatedExpr: string;
  category: "LLM01_PROMPT_INJECTION";
  severity: "high" | "medium";
  delimited: boolean; // structurally wrapped in a matching tag pair already?
}

export interface AnalystResult extends Finding {
  likelyUntrusted: boolean;
  reason: string;
}

export interface ConsensusVote {
  exploitable: boolean;
  confidence: number; // 0-1
  reasoning: string;
}

export interface ConsensusResult {
  finding: AnalystResult;
  votes: ConsensusVote[];
  verdict: "exploitable" | "not_exploitable" | "inconclusive";
  agreeCount: number;
}

export interface FixResult {
  finding: AnalystResult;
  originalFile: string;
  patchedFile: string;
  diff: string;
}

export interface ProbeOutcome {
  payload: string;
  canaryTriggered: boolean;
  rawOutputSnippet: string;
}

export interface VerificationResult {
  target: string;
  model: string;
  before: ProbeOutcome[];
  after: ProbeOutcome[] | null;
  verdict: "confirmed_exploitable" | "not_triggered" | "fix_confirmed" | "fix_did_not_hold";
}
