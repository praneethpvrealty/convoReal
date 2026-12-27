// ============================================================
// Nightly bot thread review — every conversation the bot wrote in
// during the last day, read back as a whole thread.
//
// Two readers, in order. The transcript rules (transcript-rules.ts)
// are deterministic and free: a bot burst, a contradictory arrival, a
// dead end with nowhere to browse. The model then scores what rules
// cannot see — whether the thread answered what the lead asked, in
// the right tone, with a next step. A thread fails on either.
//
// One row per conversation per IST day (UNIQUE), checked before the
// model is called, so a rerun costs nothing. Best-effort per thread:
// one bad thread never aborts the run.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { generateJson } from '@/lib/ai/gemini';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { matchTemplateButton } from '@/lib/whatsapp/template-copy';
import { JOURNEY_CHECKIN_TEMPLATE_NAMES } from '@/lib/whatsapp/journey-checkin-template';
import { normalizePhone } from '@/lib/whatsapp/phone-utils';
import {
  checkTranscript,
  transcriptFromMessages,
  type TranscriptMessage,
  type TranscriptViolation,
} from './transcript-rules';
import { maskContactDetails } from './mask';

/** The floor for the very first run; from then on the scan starts at
 *  the earliest review on record, so nothing after the night the review
 *  went live ages out. A thread the budget left over tonight, or one a
 *  slow night missed, is picked up the next night ahead of newer
 *  threads: a conversation is reviewed whenever it has bot activity
 *  newer than its last review's window, oldest first. */
export const REVIEW_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
/** Wall-clock budget for one invocation, under the route's maxDuration;
 *  a run that hits it reports so, and the next run picks up the rest. */
export const REVIEW_TIME_BUDGET_MS = 240_000;
export const MAX_THREADS_PER_RUN = 150;
/** A window is read from its first unreviewed bot message: at most this
 *  many bubbles leading up to and including it, then what followed,
 *  under the cap. The watermark is the newest bot bubble actually read,
 *  so whatever the cap leaves out is still due and opens the next
 *  window. */
export const MAX_MESSAGES_PER_THREAD = 60;
export const REVIEW_LEAD_IN_MESSAGES = 20;
/** Bubbles from before the window, carried in as context so a rule
 *  that spans windows (the listing already said to be unavailable) and
 *  the judge both read the thread, never reported on again. */
export const REVIEW_CONTEXT_MESSAGES = 10;
/** A claim this old with no judged_at was left by a run that died
 *  mid-judge; the next run takes it over. Well past the route's
 *  maxDuration, so a live run is never robbed of its claim. Kept in
 *  step with bot_thread_review_windows. */
export const CLAIM_STALE_MS = 15 * 60 * 1000;
export const PASS_SCORE = 70;
export const REVIEW_MODEL = 'gemini:lite';

export type ReviewVerdict = 'pass' | 'fail' | 'unscored';

export interface ModelIssue {
  kind: string;
  message_index: number | null;
  note: string;
}

export interface ThreadReview {
  accountId: string;
  conversationId: string;
  contactId: string | null;
  reviewDay: string;
  windowStart: string;
  windowEnd: string;
  transcript: TranscriptMessage[];
  ruleViolations: TranscriptViolation[];
  score: number | null;
  verdict: ReviewVerdict;
  issues: ModelIssue[];
  summary: string | null;
}

export interface ReviewRunResult {
  threads: number;
  reviewed: number;
  skipped: number;
  failed: number;
  verdicts: Record<ReviewVerdict, number>;
  /** True when the time budget ended the run before the window was
   *  covered; the remainder waits for the next run. */
  budgetExhausted: boolean;
}

export const JUDGE_SYSTEM = [
  'You review WhatsApp conversations between a real-estate brokerage and one person in India. BOT messages are automatic, AGENT messages are written or sent by a human.',
  'Judge only what the BOT did in the bubbles not marked (context). Read context bubbles and AGENT bubbles to understand the conversation, but never fail the thread for what the AGENT sent or failed to send.',
  'First decide who the person is. Buyer-activity updates, owner consent requests and location access requests go to an owner or a referring agent, not a buyer; judge those messages as owner updates.',
  'A thread is FINE unless you can name one of the faults below and point to the bubble. FAULTS:',
  "1. The bot answers a question or a tapped button with something else, misreads the request, or leaves the person's last question or request unanswered while sending something automatic.",
  '2. The person asks who is writing and the bot does not give a name and the agency.',
  '3. The bot contradicts itself, or states a wrong budget, place or requirement back to the person.',
  '4. The bot says the same thing again within one exchange: the same listing declared sold or unavailable twice, or several near-identical bubbles in a row.',
  "5. A CHECK-IN (a check-in on an enquiry) when any of these holds: the person closed, rejected or dropped that property; the person's last question or request is still unanswered; or two or more earlier check-ins on the same property went unanswered.",
  '6. A status update on a property after the bot confirmed that enquiry is closed.',
  '7. The bot promises properties and shows none, praises its own engine, welcomes a brand-new lead back, or is rude or pushy.',
  '8. A free-form reply that leaves the person with no next step.',
  'NOT FAULTS: the first welcome message asking for requirements and budget (it carries a Show Properties button); fixed template wording and generic greetings; a template that carries buttons, which is a next step in itself; a first or second check-in on a property the person has not closed or rejected; a request to verify the requirement on file; a single follow-up after sharing a property; an honest "nothing fits yet"; an owner update repeated on different days; the welcome message sent again on a later day, because the person made a new portal enquiry; a short acknowledgement.',
  'Score 85-100 when there is no fault, 70-84 for a small blemish that is not in the fault list, 40-69 for one fault, 0-39 for several faults or a serious one. Never score below 70 without naming a fault from the list.',
  'Reply with JSON only: {"score": <0-100>, "summary": "<one sentence>", "issues": [{"kind": "<contradiction|repetition|promise-unkept|wrong-answer|too-many-bubbles|self-praise|wrong-greeting|dead-end|tone|other>", "message_index": <index of the bubble or null>, "note": "<what is wrong, in one sentence>"}]}',
].join('\n');

function ist(date: Date): string {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/** What the judge miscounts by itself: how many earlier check-ins in a
 *  row on the same enquiry went unanswered before each new one. A later
 *  message counts as an answer only when it is a tap on the check-in's own
 *  button; anything else may be about another property. */
function checkInFacts(transcript: TranscriptMessage[]): string[] {
  const isCheckIn = (m: TranscriptMessage) =>
    !!m.templateName && JOURNEY_CHECKIN_TEMPLATE_NAMES.includes(m.templateName);
  const isAnswered = (at: number) => {
    if (transcript[at + 1]?.sender === 'customer') return true;
    const rest = transcript.slice(at + 1);
    const next = rest.findIndex(isCheckIn);
    return rest.slice(0, next === -1 ? undefined : next).some((m) => {
      if (m.sender !== 'customer') return false;
      const tap = m.text.match(/^🔘 Button: "(.+)"$/)?.[1];
      const action = matchTemplateButton(tap);
      return action === 'still_considering' || action === 'close_enquiry';
    });
  };
  return transcript.flatMap((message, i) => {
    if (message.context || !isCheckIn(message)) return [];
    let unanswered = 0;
    for (let j = 0; j < i; j += 1) {
      const earlier = transcript[j];
      if (!isCheckIn(earlier) || earlier.text !== message.text) continue;
      unanswered = isAnswered(j) ? 0 : unanswered + 1;
    }
    return [
      `Fact: bubble [${i}] is a check-in; ${unanswered} earlier check-in(s) in a row on this same property went unanswered. This settles only the repeat part of fault 5: still check whether the person closed or rejected the property, or has a question or request nobody answered.`,
    ];
  });
}

export function buildJudgePrompt(
  transcript: TranscriptMessage[],
  context: { contactCreatedAt: string | null; now: string }
): string {
  const lines = transcript.map(
    (m, i) =>
      `[${i}] ${m.sender.toUpperCase()}${m.kind === 'template' ? ' (template)' : m.kind === 'interactive' ? ' (interactive)' : ''}${m.context ? ' (context)' : ''}${m.at ? ` @ ${m.at}` : ''}:\n${maskContactDetails(m.text)}`
  );
  return [
    `Lead created: ${context.contactCreatedAt ?? 'unknown'}. Reviewed at: ${context.now}.`,
    'Thread:',
    ...lines,
    ...checkInFacts(transcript),
  ].join('\n\n');
}

export function parseJudgeReply(raw: string): {
  score: number | null;
  summary: string | null;
  issues: ModelIssue[];
} {
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  try {
    const parsed = JSON.parse(cleaned) as {
      score?: unknown;
      summary?: unknown;
      issues?: unknown;
    };
    const score =
      typeof parsed.score === 'number' && Number.isFinite(parsed.score)
        ? Math.max(0, Math.min(100, Math.round(parsed.score)))
        : null;
    const issues = Array.isArray(parsed.issues)
      ? parsed.issues
          .filter(
            (issue): issue is Record<string, unknown> =>
              !!issue && typeof issue === 'object'
          )
          .map((issue) => ({
            kind:
              typeof issue.kind === 'string'
                ? issue.kind.slice(0, 40)
                : 'other',
            message_index:
              typeof issue.message_index === 'number'
                ? issue.message_index
                : null,
            note:
              typeof issue.note === 'string' ? issue.note.slice(0, 400) : '',
          }))
          .slice(0, 12)
      : [];
    return {
      score,
      summary:
        typeof parsed.summary === 'string'
          ? parsed.summary.slice(0, 400)
          : null,
      issues,
    };
  } catch {
    return { score: null, summary: null, issues: [] };
  }
}

export function decideVerdict(
  ruleViolations: TranscriptViolation[],
  score: number | null
): ReviewVerdict {
  if (ruleViolations.length > 0) return 'fail';
  if (score === null) return 'unscored';
  return score < PASS_SCORE ? 'fail' : 'pass';
}

export async function reviewThread(args: {
  transcript: TranscriptMessage[];
  contactCreatedAt: string | null;
  now: Date;
  judge?: (prompt: string, system: string) => Promise<string>;
}): Promise<{
  ruleViolations: TranscriptViolation[];
  score: number | null;
  verdict: ReviewVerdict;
  issues: ModelIssue[];
  summary: string | null;
}> {
  const ruleViolations = checkTranscript(args.transcript, {
    contactCreatedAt: args.contactCreatedAt,
  });
  const judge =
    args.judge ??
    ((prompt: string, system: string) =>
      generateJson(prompt, system, {
        tier: 'lite',
        feature: 'bot_thread_review',
        maxOutputTokens: 800,
      }));
  // A judge that throws (quota, network) propagates: the caller releases
  // its claim so the thread is retried the next night rather than
  // recorded unscored. A reply without a score is an answer, and stays.
  const judged = parseJudgeReply(
    await judge(
      buildJudgePrompt(args.transcript, {
        contactCreatedAt: args.contactCreatedAt,
        now: args.now.toISOString(),
      }),
      JUDGE_SYSTEM
    )
  );
  return {
    ruleViolations,
    score: judged.score,
    verdict: decideVerdict(ruleViolations, judged.score),
    issues: judged.issues,
    summary: judged.summary,
  };
}

interface MessageRow {
  conversation_id: string;
  account_id: string | null;
  sender_type: string | null;
  content_type: string | null;
  content_text: string | null;
  template_name: string | null;
  created_at: string;
}

export interface ReviewCandidate {
  conversationId: string;
  accountId: string | null;
  /** Where this window starts: the conversation's last review
   *  boundary, or the floor for a conversation never reviewed. */
  fromAt: string;
  /** The first bot message after it; the window is read from here, so
   *  a thread picked up nights later is still read around its own
   *  exchange. */
  firstBotAt: string;
}

/**
 * Conversations due a review: bot activity since `since` newer than
 * their last review's window, oldest due first so what one night left
 * over goes ahead of the next day's traffic, aggregated in SQL
 * (bot_thread_review_windows) so there is no page ceiling to age a
 * thread out behind. Private rows are staff notes and failed
 * deliveries never reached the lead; neither counts.
 */
export async function collectBotThreads(
  db: SupabaseClient,
  since: Date,
  limit = MAX_THREADS_PER_RUN,
  /** Conversations this run already reviewed or gave up on; never
   *  collected twice (a reviewed one is due again only tomorrow, the
   *  day's row being unique). */
  exclude: ReadonlySet<string> = new Set()
): Promise<ReviewCandidate[]> {
  const { data, error } = await db.rpc('bot_thread_review_windows', {
    p_since: since.toISOString(),
    p_limit: limit,
    p_exclude: [...exclude],
  });
  if (error) throw new Error(error.message);
  return (
    (data ?? []) as {
      conversation_id: string;
      account_id: string | null;
      from_at: string;
      first_bot_at: string;
    }[]
  ).map((row) => ({
    conversationId: row.conversation_id,
    accountId: row.account_id,
    fromAt: row.from_at,
    firstBotAt: row.first_bot_at,
  }));
}

export async function runBotThreadReview(
  options: {
    db?: SupabaseClient;
    now?: Date;
    /** Conversations collected per batch; the run continues in batches
     *  until the window is covered or the time budget is spent. */
    limit?: number;
    budgetMs?: number;
    judge?: (prompt: string, system: string) => Promise<string>;
  } = {}
): Promise<ReviewRunResult> {
  const db = options.db ?? supabaseAdmin();
  const now = options.now ?? new Date();
  const startedAt = Date.now();
  const budgetMs = options.budgetMs ?? REVIEW_TIME_BUDGET_MS;
  const reviewDay = ist(now);
  const result: ReviewRunResult = {
    threads: 0,
    reviewed: 0,
    skipped: 0,
    failed: 0,
    verdicts: { pass: 0, fail: 0, unscored: 0 },
    budgetExhausted: false,
  };

  const handled = new Set<string>();
  const staffPhones = new Map<string, Promise<Set<string>>>();
  const isStaffPhone = async (accountId: string, phone: string | null) => {
    const last10 = normalizePhone(phone ?? '').slice(-10);
    if (!last10) return false;
    if (!staffPhones.has(accountId)) {
      staffPhones.set(
        accountId,
        Promise.resolve(
          db.from('profiles').select('phone').eq('account_id', accountId)
        ).then(({ data, error }) => {
          if (error) throw new Error(error.message);
          return new Set(
            ((data ?? []) as { phone: string | null }[])
              .map((p) => normalizePhone(p.phone ?? '').slice(-10))
              .filter(Boolean)
          );
        })
      );
    }
    return (await staffPhones.get(accountId)!).has(last10);
  };
  for (;;) {
    if (Date.now() - startedAt >= budgetMs) {
      result.budgetExhausted = true;
      break;
    }
    const threads = await collectBotThreads(
      db,
      new Date(now.getTime() - REVIEW_LOOKBACK_MS),
      options.limit ?? MAX_THREADS_PER_RUN,
      handled
    );
    if (threads.length === 0) break;
    result.threads += threads.length;

    for (const thread of threads) {
      if (Date.now() - startedAt >= budgetMs) {
        result.budgetExhausted = true;
        break;
      }
      try {
        const { data: conversation } = await db
          .from('conversations')
          .select('id, account_id, contact_id')
          .eq('id', thread.conversationId)
          .maybeSingle();
        const accountId =
          (conversation as { account_id?: string } | null)?.account_id ??
          thread.accountId;
        if (!conversation || !accountId) {
          result.skipped += 1;
          handled.add(thread.conversationId);
          continue;
        }
        const contactId =
          (conversation as { contact_id?: string | null }).contact_id ?? null;
        const visible = () =>
          db
            .from('messages')
            .select(
              'conversation_id, account_id, sender_type, content_type, content_text, template_name, created_at'
            )
            .eq('conversation_id', thread.conversationId)
            .eq('private', false)
            .neq('status', 'failed');
        // The window is the thread since its last review, read from its
        // first unreviewed bot message: a bounded lead-up to and
        // including that message, newest first and restored to reading
        // order below, then what followed under the cap. A few bubbles
        // from before the window come along as context.
        const [
          { data: before, error: beforeError },
          { data: leadIn, error: leadInError },
          { data: rest, error: restError },
          { data: contact, error: contactError },
        ] = await Promise.all([
          visible()
            .lte('created_at', thread.fromAt)
            .order('created_at', { ascending: false })
            .limit(REVIEW_CONTEXT_MESSAGES),
          visible()
            .gt('created_at', thread.fromAt)
            .lte('created_at', thread.firstBotAt)
            .order('created_at', { ascending: false })
            .limit(REVIEW_LEAD_IN_MESSAGES),
          visible()
            .gt('created_at', thread.firstBotAt)
            .order('created_at', { ascending: true })
            .limit(MAX_MESSAGES_PER_THREAD - REVIEW_LEAD_IN_MESSAGES),
          contactId
            ? db
                .from('contacts')
                .select('id, created_at, phone')
                .eq('id', contactId)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
        ]);
        // A partial read is never finalised: the thread fails tonight
        // and is still due tomorrow.
        const readError =
          beforeError ?? leadInError ?? restError ?? contactError;
        if (readError) throw new Error(readError.message);
        const rows = [
          ...[...((leadIn ?? []) as MessageRow[])].reverse(),
          ...((rest ?? []) as MessageRow[]),
        ];
        const transcript = [
          ...transcriptFromMessages(
            [...((before ?? []) as MessageRow[])].reverse()
          ).map((m) => ({ ...m, context: true })),
          ...transcriptFromMessages(rows),
        ];
        // The watermark is the newest bot bubble actually read: nothing
        // the cap left out is counted as covered, so it opens the next
        // window instead.
        const windowEnd = rows
          .filter((row) => row.sender_type === 'bot')
          .map((row) => row.created_at)
          .sort()
          .at(-1);
        if (!windowEnd) {
          result.skipped += 1;
          handled.add(thread.conversationId);
          continue;
        }
        if (
          await isStaffPhone(
            accountId,
            (contact as { phone?: string | null } | null)?.phone ?? null
          )
        ) {
          result.skipped += 1;
          handled.add(thread.conversationId);
          continue;
        }
        const contactCreatedAt =
          (contact as { created_at?: string } | null)?.created_at ?? null;

        // Claim the day's row before the model is called: the UNIQUE
        // constraint decides between overlapping runs, so the judge
        // runs once per conversation per day whichever run wins. A
        // claim a dead run left behind is taken over first.
        const ruleViolations = checkTranscript(transcript, {
          contactCreatedAt,
        });
        const claim = {
          account_id: accountId,
          conversation_id: thread.conversationId,
          contact_id: contactId,
          review_day: reviewDay,
          window_start: thread.fromAt,
          window_end: windowEnd,
          transcript,
          rule_violations: ruleViolations,
          score: null,
          verdict: decideVerdict(ruleViolations, null),
          issues: [],
          summary: null,
          model: REVIEW_MODEL,
          reviewed_at: new Date().toISOString(),
          judged_at: null,
        };
        const { data: reclaimed, error: reclaimError } = await db
          .from('bot_thread_reviews')
          .update(claim)
          .eq('conversation_id', thread.conversationId)
          .is('judged_at', null)
          .lt(
            'reviewed_at',
            new Date(Date.now() - CLAIM_STALE_MS).toISOString()
          )
          .select('id');
        let claimedId = (reclaimed as { id: string }[] | null)?.[0]?.id;
        let claimError = reclaimError;
        if (!claimedId && !claimError) {
          const { data: inserted, error } = await db
            .from('bot_thread_reviews')
            .insert(claim)
            .select('id')
            .single();
          claimedId = (inserted as { id: string } | null)?.id;
          claimError = error;
        }
        if (claimError || !claimedId) {
          if (claimError?.code === '23505') {
            result.skipped += 1;
            handled.add(thread.conversationId);
            continue;
          }
          throw new Error(claimError?.message ?? 'claim failed');
        }

        try {
          const review = await reviewThread({
            transcript,
            contactCreatedAt,
            now,
            judge: options.judge,
          });
          const judgedAt = new Date().toISOString();
          const { error: updateError } = await db
            .from('bot_thread_reviews')
            .update({
              score: review.score,
              verdict: review.verdict,
              issues: review.issues,
              summary: review.summary,
              reviewed_at: judgedAt,
              judged_at: judgedAt,
            })
            .eq('id', claimedId)
            .select('id');
          if (updateError) throw new Error(updateError.message);
          result.reviewed += 1;
          result.verdicts[review.verdict] += 1;
          handled.add(thread.conversationId);
        } catch (err) {
          // Release the claim so the next night retries instead of
          // reading this row as the thread's last review.
          await db.from('bot_thread_reviews').delete().eq('id', claimedId);
          throw err;
        }
      } catch (err) {
        result.failed += 1;
        handled.add(thread.conversationId);
        console.error(
          `[bot-thread-review] conversation ${thread.conversationId} failed:`,
          err
        );
      }
    }
    if (result.budgetExhausted) break;
  }

  return result;
}
