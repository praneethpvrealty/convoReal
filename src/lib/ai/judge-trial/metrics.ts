import { PASS_SCORE } from '@/lib/whatsapp/inbound/transcripts/thread-review';
import { BASELINE, type CandidateId } from './candidates';
import type { TrialResult } from './run';

export interface Quality {
  threads: number;
  scored: number;
  fellBack: number;
  /** The four below judge the model's own score, never a fallback. */
  agreement: number | null;
  agreementRange: [number, number] | null;
  badCaught: number | null;
  goodFlagged: number | null;
  kappa: number | null;
  /** Chance a bad thread scores below a good one, whatever the pass mark. */
  ranking: number | null;
  /** Agreement of the recorded verdict: rules, model and fallback. */
  recordedAgreement: number | null;
  costUsd: number;
  costPerScored: number | null;
  medianLatencyMs: number | null;
  reasoningTokens: number;
}

const flagged = (r: TrialResult) => (r.score as number) < PASS_SCORE;
const agrees = (r: TrialResult) => flagged(r) === (r.label === 'bad');
const ratio = (a: number, b: number) => (b === 0 ? null : a / b);

export function wilson(hits: number, n: number): [number, number] | null {
  if (n === 0) return null;
  const z = 1.96;
  const p = hits / n;
  const centre = p + (z * z) / (2 * n);
  const spread = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const scale = 1 + (z * z) / n;
  return [
    Math.max(0, (centre - spread) / scale),
    Math.min(1, (centre + spread) / scale),
  ];
}

export function quality(all: TrialResult[], id: CandidateId): Quality {
  const rows = all.filter((r) => r.candidate === id);
  const scored = rows.filter((r) => r.score !== null);
  const bad = scored.filter((r) => r.label === 'bad');
  const good = scored.filter((r) => r.label === 'good');
  const hits = scored.filter(agrees).length;
  const n = scored.length;
  const flags = scored.filter(flagged).length;
  const chance =
    n === 0 ? 0 : (flags * bad.length + (n - flags) * good.length) / (n * n);
  let ordered = 0;
  for (const b of bad) {
    for (const g of good) {
      const gap = (g.score as number) - (b.score as number);
      ordered += gap > 0 ? 1 : gap === 0 ? 0.5 : 0;
    }
  }
  const cost = rows.reduce((sum, r) => sum + r.costUsd, 0);
  const latencies = scored.map((r) => r.latencyMs).sort((a, b) => a - b);
  return {
    threads: rows.length,
    scored: n,
    fellBack: rows.length - n,
    agreement: ratio(hits, n),
    agreementRange: wilson(hits, n),
    badCaught: ratio(bad.filter(flagged).length, bad.length),
    goodFlagged: ratio(good.filter(flagged).length, good.length),
    kappa: n === 0 || chance === 1 ? null : (hits / n - chance) / (1 - chance),
    ranking: ratio(ordered, bad.length * good.length),
    recordedAgreement: ratio(
      rows.filter(
        (r) =>
          r.verdict !== 'unscored' &&
          (r.verdict === 'fail') === (r.label === 'bad')
      ).length,
      rows.length
    ),
    costUsd: cost,
    costPerScored: ratio(cost, n),
    medianLatencyMs: n === 0 ? null : latencies[Math.floor((n - 1) / 2)],
    reasoningTokens: rows.reduce((s, r) => s + (r.usage?.reasoning ?? 0), 0),
  };
}

export interface Comparison {
  a: CandidateId;
  b: CandidateId;
  /** Threads both scored. */
  shared: number;
  sharedGood: number;
  sharedBad: number;
  onlyARight: number;
  onlyBRight: number;
  /** Exact two-sided McNemar test. */
  p: number;
}

export function compare(
  all: TrialResult[],
  a: CandidateId,
  b: CandidateId
): Comparison {
  const byThread = new Map(
    all
      .filter((r) => r.candidate === b && r.score !== null)
      .map((r) => [r.threadId, r])
  );
  const pairs = all
    .filter((r) => r.candidate === a && r.score !== null)
    .flatMap((r) => {
      const other = byThread.get(r.threadId);
      return other ? [[r, other] as const] : [];
    });
  const onlyARight = pairs.filter(([x, y]) => agrees(x) && !agrees(y)).length;
  const onlyBRight = pairs.filter(([x, y]) => !agrees(x) && agrees(y)).length;
  const n = onlyARight + onlyBRight;
  let term = 0.5 ** n;
  let tail = 0;
  for (let k = 0; k <= Math.min(onlyARight, onlyBRight); k += 1) {
    tail += term;
    term = (term * (n - k)) / (k + 1);
  }
  const sharedBad = pairs.filter(([x]) => x.label === 'bad').length;
  return {
    a,
    b,
    shared: pairs.length,
    sharedGood: pairs.length - sharedBad,
    sharedBad,
    onlyARight,
    onlyBRight,
    p: Math.min(1, 2 * tail),
  };
}

export const MIN_SHARED = 40;
export const MIN_PER_LABEL = 15;

/** The cheapest judge no dearer one clearly beats. */
export function recommend(
  all: TrialResult[],
  provenance: 'synthetic' | 'production',
  challengers: CandidateId[]
): string {
  if (provenance === 'synthetic') {
    return 'No model decision: synthetic threads only prove that the trial works.';
  }
  let pick = BASELINE;
  for (const id of challengers) {
    const c = compare(all, id, pick);
    if (
      c.shared < MIN_SHARED ||
      Math.min(c.sharedGood, c.sharedBad) < MIN_PER_LABEL
    ) {
      return `No model decision: ${id} and ${pick} share ${c.sharedGood} good and ${c.sharedBad} bad scored threads; at least ${MIN_SHARED} in total and ${MIN_PER_LABEL} of each are needed.`;
    }
    if (c.onlyARight > c.onlyBRight && c.p < 0.05) pick = id;
  }
  return pick === BASELINE
    ? 'Keep Flash-Lite: no dearer model agreed with the human labels clearly more often.'
    : `Consider ${pick}: it agreed with the human labels clearly more often than the cheaper choice.`;
}
