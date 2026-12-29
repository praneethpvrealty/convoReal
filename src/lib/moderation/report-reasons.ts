export const REPORT_REASONS = [
  { value: 'sexual', label: 'Sexual or explicit content' },
  { value: 'hate_or_harassment', label: 'Hate, abuse or harassment' },
  { value: 'threat_or_violence', label: 'Threats or violence' },
  { value: 'scam_or_false', label: 'Scam or false information' },
  { value: 'infringement', label: 'Uses my photos or content' },
  { value: 'other', label: 'Something else' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['value'];

export const REPORT_DETAILS_MAX = 1000;

export const REPORT_SHARED_NOTICE =
  'A copy of the reported content goes to the ConvoReal team for review. The person you report is not told.';

export function reportSentMessage(reference: string): string {
  return `Report sent. Your reference is ${reference}.`;
}

export function reportReasonLabel(value: string): string {
  return (
    REPORT_REASONS.find((reason) => reason.value === value)?.label ?? value
  );
}

export function isReportReason(value: unknown): value is ReportReason {
  return REPORT_REASONS.some((reason) => reason.value === value);
}
