// ============================================================
// Offline trial: which model judges bot threads most like a person?
// Reads and writes local files only. See docs/bot-review-judge-trial.md.
//
//   npm run judge:trial -- run                      plan, no calls
//   npm run judge:trial -- run --live               synthetic threads
//   npm run judge:trial -- run --live --dataset <file> --clearance <file>
//   npm run judge:trial -- export --account <uuid>  labelled reviews
// ============================================================

import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import dotenv from 'dotenv';

import { DEFAULT_BUDGET_USD, TrialBudget } from '@/lib/ai/judge-trial/budget';
import {
  BASELINE,
  CANDIDATES,
  PRICES_CHECKED_ON,
  type CandidateId,
} from '@/lib/ai/judge-trial/candidates';
import {
  openAiBlockers,
  parseDataset,
  type Clearance,
} from '@/lib/ai/judge-trial/dataset';
import { exportLabelledReviews } from '@/lib/ai/judge-trial/export-reviews';
import { collectLessons, renderLessons } from '@/lib/ai/judge-trial/lessons';
import { geminiJudge, openAiJudge } from '@/lib/ai/judge-trial/providers';
import { renderReport } from '@/lib/ai/judge-trial/report';
import { planWorstCaseUsd, runTrial } from '@/lib/ai/judge-trial/run';
import { supabaseAdmin } from '@/lib/supabase/admin';

const OUT_ROOT = resolve('scratch/judge-trial');
const SYNTHETIC = 'src/lib/ai/judge-trial/synthetic-threads.json';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    live: { type: 'boolean', default: false },
    dataset: { type: 'string', default: SYNTHETIC },
    clearance: { type: 'string' },
    models: { type: 'string', default: 'sol,astra' },
    budget: { type: 'string', default: String(DEFAULT_BUDGET_USD) },
    account: { type: 'string' },
    limit: { type: 'string', default: '50' },
  },
});

const readJson = (file: string): unknown =>
  JSON.parse(readFileSync(file, 'utf8'));

function parseChallengers(raw: string): CandidateId[] {
  const ids = [...new Set(raw.split(',').map((id) => id.trim()))].filter(
    (id) => id && id !== 'none' && id !== BASELINE
  );
  for (const id of ids) {
    if (!Object.hasOwn(CANDIDATES, id)) throw new Error(`Unknown model ${id}`);
  }
  return (ids as CandidateId[]).sort(
    (a, b) => CANDIDATES[a].price.output - CANDIDATES[b].price.output
  );
}

async function run() {
  const dataset = parseDataset(readJson(values.dataset));
  const challengers = parseChallengers(values.models);
  const budget = new TrialBudget(Number(values.budget));
  const plan = planWorstCaseUsd(dataset, [BASELINE, ...challengers]);
  const total = Object.values(plan).reduce((a, b) => a + b, 0);
  console.log(
    `${dataset.threads.length} ${dataset.provenance} threads. Prices checked ${PRICES_CHECKED_ON}.`
  );
  for (const [id, cost] of Object.entries(plan)) {
    console.log(`  ${id}: at most $${cost.toFixed(2)}`);
  }
  console.log(
    `  all: at most $${total.toFixed(2)}; hard cap $${budget.capUsd.toFixed(2)}`
  );

  const usesOpenAi = challengers.some(
    (id) => CANDIDATES[id].provider === 'openai'
  );
  const blockers = usesOpenAi
    ? openAiBlockers(
        dataset,
        values.clearance
          ? (readJson(values.clearance) as Partial<Clearance>)
          : null,
        new Date()
      )
    : [];
  for (const blocker of blockers) console.log(`  blocked: ${blocker}`);
  if (!values.live) {
    console.log('Plan only; add --live to call the models.');
    return;
  }
  if (blockers.length > 0) {
    throw new Error('Not cleared to send these threads to OpenAI');
  }
  const geminiKey = process.env.GEMINI_API_KEY;
  const openAiKey = process.env.JUDGE_TRIAL_OPENAI_API_KEY;
  if (!geminiKey) throw new Error('GEMINI_API_KEY is not set');
  if (usesOpenAi && !openAiKey) {
    throw new Error(
      'JUDGE_TRIAL_OPENAI_API_KEY is not set; use --models none for Gemini alone'
    );
  }

  const outDir = join(OUT_ROOT, new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(outDir, { recursive: true });
  const results = await runTrial({
    dataset,
    challengers,
    budget,
    judges: {
      gemini: geminiJudge(geminiKey),
      ...(usesOpenAi && openAiKey ? { openai: openAiJudge(openAiKey) } : {}),
    },
    onResult: (result) => {
      appendFileSync(
        join(outDir, 'results.jsonl'),
        `${JSON.stringify(result)}\n`
      );
      console.log(
        `${result.threadId} ${result.candidate}: ${result.score ?? result.reason}`
      );
    },
  });
  writeFileSync(
    join(outDir, 'report.md'),
    renderReport({
      dataset,
      results,
      challengers,
      capUsd: budget.capUsd,
      spentUsd: budget.spentUsd,
    })
  );
  writeFileSync(
    join(outDir, 'lessons.md'),
    renderLessons(dataset, collectLessons(dataset, results))
  );
  console.log(`Report: ${relative(process.cwd(), join(outDir, 'report.md'))}`);
}

async function exportReviews() {
  if (!values.account || !UUID.test(values.account)) {
    throw new Error('export needs --account <uuid>');
  }
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 2 || limit > 100) {
    throw new Error('--limit must be a whole number from 2 to 100');
  }
  const dataset = await exportLabelledReviews(
    supabaseAdmin(),
    values.account,
    limit
  );
  if (dataset.threads.length === 0) {
    throw new Error(
      'No labelled reviews: mark threads good or bad in Admin → Bot replies first'
    );
  }
  const file = join(OUT_ROOT, 'labelled-reviews.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(dataset, null, 2));
  const good = dataset.threads.filter((t) => t.label === 'good').length;
  console.log(
    `${good} good and ${dataset.threads.length - good} bad threads in ${relative(process.cwd(), file)}. Read them for personal details before clearing them.`
  );
}

async function main() {
  dotenv.config({ path: '.env.local', quiet: true });
  if (positionals[0] === 'run') return run();
  if (positionals[0] === 'export') return exportReviews();
  throw new Error('Use: npm run judge:trial -- run | export');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
