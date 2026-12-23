import {
  BASELINE,
  CANDIDATES,
  PRICES_CHECKED_ON,
  type CandidateId,
} from './candidates';
import { PASS_SCORE } from '@/lib/whatsapp/inbound/transcripts/thread-review';
import type { TrialDataset } from './dataset';
import { compare, quality, recommend } from './metrics';
import type { TrialResult } from './run';

const pct = (v: number | null) =>
  v === null ? '–' : `${Math.round(v * 100)}%`;
const usd = (v: number | null) => (v === null ? '–' : `$${v.toFixed(4)}`);

export function renderReport(args: {
  dataset: TrialDataset;
  results: TrialResult[];
  challengers: CandidateId[];
  capUsd: number;
  spentUsd: number;
}): string {
  const { dataset, results, challengers } = args;
  const ids = [BASELINE, ...challengers];
  const good = dataset.threads.filter((t) => t.label === 'good').length;
  const lines = [
    '# Bot review judge trial',
    '',
    `Dataset: ${dataset.name} (${dataset.provenance}), ${dataset.threads.length} threads: ${good} good, ${dataset.threads.length - good} bad.`,
    `Spent ${usd(args.spentUsd)} of a $${args.capUsd.toFixed(2)} cap. Prices checked ${PRICES_CHECKED_ON}.`,
    '',
    `**${recommend(results, dataset.provenance, challengers)}**`,
    '',
    '| Judge | Scored | Fell back | Agreement (95% range) | Bad caught | Good wrongly flagged | Kappa | Ranking | Recorded verdict right | Cost | Cost per thread | Median time |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const id of ids) {
    const q = quality(results, id);
    const range = q.agreementRange
      ? ` (${pct(q.agreementRange[0])}–${pct(q.agreementRange[1])})`
      : '';
    lines.push(
      `| ${id} (${CANDIDATES[id].model}) | ${q.scored}/${q.threads} | ${q.fellBack} | ${pct(q.agreement)}${range} | ${pct(q.badCaught)} | ${pct(q.goodFlagged)} | ${q.kappa?.toFixed(2) ?? '–'} | ${q.ranking?.toFixed(2) ?? '–'} | ${pct(q.recordedAgreement)} | ${usd(q.costUsd)} | ${usd(q.costPerScored)} | ${q.medianLatencyMs === null ? '–' : `${(q.medianLatencyMs / 1000).toFixed(1)}s`} |`
    );
  }
  lines.push(
    '',
    '| Head to head | Shared threads | Only first right | Only second right | p |',
    '|---|---|---|---|---|'
  );
  ids.forEach((a, i) =>
    ids.slice(0, i).forEach((b) => {
      const c = compare(results, a, b);
      lines.push(
        `| ${a} vs ${b} | ${c.shared} | ${c.onlyARight} | ${c.onlyBRight} | ${c.p.toFixed(3)} |`
      );
    })
  );
  const fallbacks = results.filter((r) => r.score === null);
  if (fallbacks.length > 0) {
    lines.push('', '## Fallbacks', '');
    for (const r of fallbacks) {
      lines.push(
        `- ${r.threadId}, ${r.candidate}: ${r.reason}; verdict from ${r.servedBy}`
      );
    }
  }
  const wrong = results.filter(
    (r) => r.score !== null && r.score < PASS_SCORE !== (r.label === 'bad')
  );
  if (wrong.length > 0) {
    lines.push('', '## Disagreements with the label', '');
    for (const r of wrong) {
      lines.push(
        `- ${r.threadId} (${r.label}), ${r.candidate} scored ${r.score}: ${r.summary ?? 'no summary'}`
      );
    }
  }
  return `${lines.join('\n')}\n`;
}
