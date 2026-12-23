import { checkTranscript } from '@/lib/whatsapp/inbound/transcripts/transcript-rules';
import {
  JUDGE_SYSTEM,
  buildJudgePrompt,
  decideVerdict,
  parseJudgeReply,
  type ModelIssue,
  type ReviewVerdict,
} from '@/lib/whatsapp/inbound/transcripts/thread-review';
import type { TrialBudget } from './budget';
import {
  BASELINE,
  CANDIDATES,
  costUsd,
  worstCaseUsd,
  type Candidate,
  type CandidateId,
  type TokenUsage,
} from './candidates';
import type { HumanLabel, TrialDataset, TrialThread } from './dataset';
import { JudgeCallError, type JudgeCall } from './providers';

export interface TrialResult {
  threadId: string;
  label: HumanLabel;
  candidate: CandidateId;
  /** The candidate's own score; null when it gave none. */
  score: number | null;
  /** The verdict the review would record, after any fallback. */
  verdict: ReviewVerdict;
  servedBy: CandidateId | 'rules';
  reason: string | null;
  issues: ModelIssue[];
  summary: string | null;
  usage: TokenUsage | null;
  costUsd: number;
  latencyMs: number;
  servedModel: string | null;
}

const MAX_FAILURES_IN_A_ROW = 3;
const ATTEMPTS = 2;

export function promptFor(thread: TrialThread): string {
  return buildJudgePrompt(thread.transcript, {
    contactCreatedAt: thread.contactCreatedAt,
    now: thread.reviewedAt,
  });
}

export function planWorstCaseUsd(
  dataset: TrialDataset,
  candidates: CandidateId[]
): Record<string, number> {
  return Object.fromEntries(
    candidates.map((id) => [
      id,
      dataset.threads.reduce(
        (sum, thread) =>
          sum + worstCaseUsd(CANDIDATES[id], promptFor(thread), JUDGE_SYSTEM),
        0
      ),
    ])
  );
}

export async function runTrial(args: {
  dataset: TrialDataset;
  challengers: CandidateId[];
  budget: TrialBudget;
  judges: Partial<Record<Candidate['provider'], JudgeCall>>;
  onResult?: (result: TrialResult) => void;
  retryDelayMs?: number;
}): Promise<TrialResult[]> {
  const { budget, judges } = args;
  const results: TrialResult[] = [];
  const failures = new Map<CandidateId, number>();
  const stopped = new Map<CandidateId, string>();

  const ask = async (thread: TrialThread, id: CandidateId) => {
    const candidate = CANDIDATES[id];
    const judge = judges[candidate.provider];
    const prompt = promptFor(thread);
    const outcome = {
      score: null as number | null,
      issues: [] as ModelIssue[],
      summary: null as string | null,
      usage: null as TokenUsage | null,
      costUsd: 0,
      latencyMs: 0,
      servedModel: null as string | null,
      reason: null as string | null,
    };
    if (!judge) return { ...outcome, reason: 'no key for this provider' };
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const stop = stopped.get(id);
      if (stop) return { ...outcome, reason: `stopped: ${stop}` };
      const worst = worstCaseUsd(candidate, prompt, JUDGE_SYSTEM);
      const reservation = budget.reserve(worst);
      if (!reservation) return { ...outcome, reason: 'budget cap reached' };
      const startedAt = Date.now();
      try {
        const reply = await judge(candidate, prompt, JUDGE_SYSTEM);
        const parsed = parseJudgeReply(reply.text);
        if (parsed.score === null) {
          throw new JudgeCallError('Reply had no score', 'reply', reply.usage);
        }
        const cost = costUsd(candidate, reply.usage);
        reservation.settle(cost);
        outcome.costUsd += cost;
        failures.set(id, 0);
        return {
          ...outcome,
          ...parsed,
          usage: reply.usage,
          latencyMs: Date.now() - startedAt,
          servedModel: reply.servedModel,
          reason: null,
        };
      } catch (err) {
        const known = err instanceof JudgeCallError ? err : null;
        const billed =
          known?.usage === 'unbilled'
            ? 0
            : known?.usage
              ? costUsd(candidate, known.usage)
              : worst;
        reservation.settle(billed);
        outcome.costUsd += billed;
        outcome.reason = err instanceof Error ? err.message : String(err);
        const inARow = (failures.get(id) ?? 0) + 1;
        failures.set(id, inARow);
        if (known?.kind === 'stop' || inARow >= MAX_FAILURES_IN_A_ROW) {
          stopped.set(id, outcome.reason);
          return outcome;
        }
        if (known?.kind !== 'retry' || attempt === ATTEMPTS) return outcome;
        await new Promise((r) => setTimeout(r, args.retryDelayMs ?? 5_000));
      }
    }
    return outcome;
  };

  for (const thread of args.dataset.threads) {
    const rules =
      thread.ruleViolations ??
      checkTranscript(thread.transcript, {
        contactCreatedAt: thread.contactCreatedAt,
      });
    const record = (
      id: CandidateId,
      own: Awaited<ReturnType<typeof ask>>,
      fallbackScore: number | null
    ) => {
      const fellBack = own.score === null;
      const result: TrialResult = {
        threadId: thread.id,
        label: thread.label,
        candidate: id,
        ...own,
        verdict: decideVerdict(rules, own.score ?? fallbackScore),
        servedBy: !fellBack ? id : fallbackScore !== null ? BASELINE : 'rules',
      };
      results.push(result);
      args.onResult?.(result);
    };
    const baseline = await ask(thread, BASELINE);
    record(BASELINE, baseline, null);
    const answers = await Promise.all(
      args.challengers.map((id) => ask(thread, id))
    );
    answers.forEach((own, i) =>
      record(args.challengers[i], own, baseline.score)
    );
  }
  return results;
}
