import { carriesContactDetails } from '@/lib/whatsapp/inbound/transcripts/mask';
import type { ReviewFeedback } from '@/lib/whatsapp/inbound/transcripts/review-feedback';
import type {
  TranscriptMessage,
  TranscriptViolation,
} from '@/lib/whatsapp/inbound/transcripts/transcript-rules';

export type HumanLabel = 'good' | 'bad';

export interface TrialThread {
  id: string;
  label: HumanLabel;
  note?: string;
  contactCreatedAt: string | null;
  reviewedAt: string;
  transcript: TranscriptMessage[];
  /** Rule results recorded on the original text, for an exported thread
   *  whose links were masked afterwards. */
  ruleViolations?: TranscriptViolation[];
  /** What the person said each message should have been; never sent to a
   *  model. */
  feedback?: ReviewFeedback[];
}

export interface TrialDataset {
  name: string;
  provenance: 'synthetic' | 'production';
  accountIds: string[];
  threads: TrialThread[];
}

export interface Clearance {
  approvedBy: string;
  approvedOn: string;
  pricingCheckedOn: string;
  accountIds: string[];
  openAiDataSharingOff: boolean;
  clientTermsAllowOpenAi: boolean;
  processingOutsideIndiaAccepted: boolean;
  transcriptsReadForPersonalDetails: boolean;
}

const CLEARANCE_VALID_DAYS = 30;
const CONFIRMATIONS = [
  'openAiDataSharingOff',
  'clientTermsAllowOpenAi',
  'processingOutsideIndiaAccepted',
  'transcriptsReadForPersonalDetails',
] as const;

export function parseDataset(raw: unknown): TrialDataset {
  const data = raw as Partial<TrialDataset> | null;
  if (data?.provenance !== 'synthetic' && data?.provenance !== 'production') {
    throw new Error('Dataset provenance must be synthetic or production');
  }
  if (!Array.isArray(data.threads) || data.threads.length === 0) {
    throw new Error('Dataset has no threads');
  }
  const accountIds = data.accountIds ?? [];
  if (data.provenance === 'production' && accountIds.length === 0) {
    throw new Error('A production dataset must name its accounts');
  }
  const seen = new Set<string>();
  for (const thread of data.threads) {
    if (!thread.id || seen.has(thread.id)) {
      throw new Error(`Missing or repeated thread id: ${thread.id}`);
    }
    seen.add(thread.id);
    if (thread.label !== 'good' && thread.label !== 'bad') {
      throw new Error(`Thread ${thread.id} has no good or bad label`);
    }
    if (!Number.isFinite(Date.parse(thread.reviewedAt))) {
      throw new Error(`Thread ${thread.id} has no valid reviewedAt`);
    }
    if (!Array.isArray(thread.transcript) || thread.transcript.length === 0) {
      throw new Error(`Thread ${thread.id} has no transcript`);
    }
    if (thread.transcript.some((m) => carriesContactDetails(m.text))) {
      throw new Error(`Thread ${thread.id} carries a phone number or email`);
    }
  }
  return {
    name: data.name ?? 'unnamed',
    provenance: data.provenance,
    accountIds,
    threads: data.threads,
  };
}

function isRecent(date: string | undefined, now: Date): boolean {
  const at = Date.parse(date ?? '');
  const age = now.getTime() - at;
  return (
    Number.isFinite(at) && age >= 0 && age <= CLEARANCE_VALID_DAYS * 86_400_000
  );
}

/** Why this dataset may not go to OpenAI; empty when it may. */
export function openAiBlockers(
  dataset: TrialDataset,
  clearance: Partial<Clearance> | null,
  now: Date
): string[] {
  if (dataset.provenance === 'synthetic') return [];
  if (!clearance) {
    return ['Production threads need a clearance file (--clearance)'];
  }
  const blockers: string[] = [];
  if (!clearance.approvedBy?.trim()) blockers.push('approvedBy is empty');
  for (const key of ['approvedOn', 'pricingCheckedOn'] as const) {
    if (!isRecent(clearance[key], now)) {
      blockers.push(
        `${key} must be within the last ${CLEARANCE_VALID_DAYS} days`
      );
    }
  }
  for (const key of CONFIRMATIONS) {
    if (clearance[key] !== true) blockers.push(`${key} is not confirmed`);
  }
  for (const id of dataset.accountIds) {
    if (!clearance.accountIds?.includes(id)) {
      blockers.push(`account ${id} is not covered`);
    }
  }
  return blockers;
}
