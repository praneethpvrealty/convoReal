import type { SupabaseClient } from '@supabase/supabase-js';
import { maskContactDetails } from '@/lib/whatsapp/inbound/transcripts/mask';
import type { ReviewFeedback } from '@/lib/whatsapp/inbound/transcripts/review-feedback';
import type {
  TranscriptMessage,
  TranscriptViolation,
} from '@/lib/whatsapp/inbound/transcripts/transcript-rules';
import type { HumanLabel, TrialDataset } from './dataset';

const LISTING_LINK = /property_id=|ids=/;

export function maskForTrial(text: string, names: string[]): string {
  let masked = text.replace(/(?:https?:\/\/|www\.)\S+/gi, (url) =>
    LISTING_LINK.test(url)
      ? 'https://link.example/?property_id=masked'
      : 'https://link.example/'
  );
  const words = [...new Set(names.flatMap((name) => name.split(/\s+/)))]
    .filter((word) => word.length >= 3)
    .sort((a, b) => b.length - a.length);
  for (const word of words) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    masked = masked.replace(
      new RegExp(`(?<![\\p{L}\\p{M}])${escaped}(?![\\p{L}\\p{M}])`, 'giu'),
      '[name]'
    );
  }
  return maskContactDetails(masked);
}

interface ReviewRow {
  id: string;
  transcript: TranscriptMessage[];
  rule_violations: TranscriptViolation[] | null;
  admin_verdict: HumanLabel;
  admin_feedback: ReviewFeedback[] | null;
  reviewed_at: string;
  contacts: { name: string | null; created_at: string | null } | null;
}

/** Human-labelled reviews of one named account, newest first and split as
 *  evenly between good and bad as the labels allow. */
export async function exportLabelledReviews(
  db: SupabaseClient,
  accountId: string,
  limit: number
): Promise<TrialDataset> {
  const labelled = (label: HumanLabel) =>
    db
      .from('bot_thread_reviews')
      .select(
        'id, transcript, rule_violations, admin_verdict, admin_feedback, reviewed_at, contacts(name, created_at)'
      )
      .eq('account_id', accountId)
      .eq('admin_verdict', label)
      .order('reviewed_at', { ascending: false })
      .limit(limit);
  const [good, bad, team] = await Promise.all([
    labelled('good'),
    labelled('bad'),
    db.from('profiles').select('full_name').eq('account_id', accountId),
  ]);
  const error = good.error ?? bad.error ?? team.error;
  if (error) throw new Error(error.message);
  const goodRows = (good.data ?? []) as unknown as ReviewRow[];
  const badRows = (bad.data ?? []) as unknown as ReviewRow[];
  const half = Math.floor(limit / 2);
  const goodTake = Math.min(
    goodRows.length,
    Math.max(half, limit - badRows.length)
  );
  const rows = [
    ...goodRows.slice(0, goodTake),
    ...badRows.slice(0, limit - goodTake),
  ];
  const teamNames = ((team.data ?? []) as { full_name: string | null }[])
    .map((row) => row.full_name ?? '')
    .filter(Boolean);
  return {
    name: 'labelled-reviews',
    provenance: 'production',
    accountIds: [accountId],
    threads: rows.map((row) => {
      const names = [...teamNames, row.contacts?.name ?? ''];
      return {
        id: row.id,
        label: row.admin_verdict,
        contactCreatedAt: row.contacts?.created_at ?? null,
        reviewedAt: row.reviewed_at,
        ruleViolations: row.rule_violations ?? [],
        transcript: row.transcript.map((message) => ({
          ...message,
          text: maskForTrial(message.text, names),
        })),
        feedback: (row.admin_feedback ?? []).map((item) => ({
          ...item,
          text: maskForTrial(item.text, names),
        })),
      };
    }),
  };
}
