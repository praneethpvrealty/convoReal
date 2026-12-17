export interface BuyerActivityRow {
  contact_name: string | null;
  contact_phone: string | null;
  shared_at: string | null;
  views: number | null;
  view_seconds: number | null;
  gallery_opens: number | null;
  shortlisted: boolean | null;
  enquired: boolean | null;
  interested: boolean | null;
  journey_status: string | null;
  drop_reason: string | null;
  visits_done: number | null;
  next_visit_at: string | null;
  first_seen_at: string | null;
  last_activity_at: string | null;
  total_buyers: number | null;
}

export type BuyerMilestone =
  | 'shared'
  | 'viewed'
  | 'interested'
  | 'visit_scheduled'
  | 'visited'
  | 'not_proceeding';

export type FeedbackReason =
  | 'price'
  | 'location'
  | 'legal'
  | 'property_fit'
  | 'chose_another'
  | 'went_quiet'
  | 'other';

export interface OwnerBuyerActivity {
  key: string;
  name: string;
  phone: string;
  milestone: BuyerMilestone;
  milestone_label: string;
  views: number;
  view_minutes: number;
  visits_done: number;
  next_visit_at: string | null;
  shared_at: string | null;
  last_activity_at: string | null;
  reason: FeedbackReason | null;
  reason_label: string | null;
}

export interface OwnerActivityReport {
  enabled: true;
  totals: {
    buyers: number;
    shared: number;
    viewed: number;
    view_minutes: number;
    interested: number;
    visits_done: number;
    visits_upcoming: number;
    not_proceeding: number;
    anonymous_views: number;
    covered_buyers: number;
  };
  feedback: { reason: FeedbackReason; label: string; count: number }[];
  buyers: OwnerBuyerActivity[];
  truncated: boolean;
}

export const BUYER_LIST_LIMIT = 200;

export type OwnerActivityResponse =
  OwnerActivityReport | { enabled: false; agency_name: string | null };

export const MILESTONE_LABELS: Record<BuyerMilestone, string> = {
  shared: 'Listing sent',
  viewed: 'Viewed listing',
  interested: 'Interested',
  visit_scheduled: 'Visit scheduled',
  visited: 'Visited',
  not_proceeding: 'Not proceeding',
};

export const FEEDBACK_LABELS: Record<FeedbackReason, string> = {
  price: 'Price',
  location: 'Location',
  legal: 'Legal or documents',
  property_fit: "Property didn't suit",
  chose_another: 'Chose another property',
  went_quiet: 'Stopped responding',
  other: 'Other reasons',
};

const REASON_PATTERNS: [FeedbackReason, RegExp][] = [
  [
    'price',
    /\b(price|pric(ey|y)|budget|expensive|costly|overpriced|rate|afford)/i,
  ],
  [
    'location',
    /\b(location|locality|area|road|neighbou?rhood|hospital|far\b|distance)/i,
  ],
  [
    'legal',
    /\b(legal|document|title|khata|approval|acquisition|litigation|dispute|encroach)/i,
  ],
  [
    'chose_another',
    /\b(chose|bought|another|other property|elsewhere|finali[sz]ed other)/i,
  ],
  [
    'went_quiet',
    /\b(cold|closed their enquiry|not responding|no response|unreachable|ghost|lost interest)/i,
  ],
  [
    'property_fit',
    /\b(didn'?t like|not like|size|layout|facing|vastu|condition|small|big|floor|parking)/i,
  ],
];

export function classifyDropReason(text: string | null): FeedbackReason {
  const value = (text ?? '').trim();
  if (!value) return 'other';
  for (const [reason, pattern] of REASON_PATTERNS) {
    if (pattern.test(value)) return reason;
  }
  return 'other';
}

export function maskBuyerName(name: string | null): string {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  const letters = Array.from(first.replace(/[\s.,'"()\-_/\\*•]+/g, ''));
  if (letters.length === 0) return 'Buyer';
  if (letters.length <= 2) return `${letters[0].toUpperCase()}•••`;
  return `${letters[0].toUpperCase()}•••${letters[letters.length - 1].toLowerCase()}`;
}

export function maskBuyerPhone(phone: string | null): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length < 7) return '••••••••';
  return `••••••${digits.slice(-3)}`;
}

function milestoneFor(row: BuyerActivityRow): BuyerMilestone {
  if (row.journey_status === 'dropped') return 'not_proceeding';
  if ((row.visits_done ?? 0) > 0) return 'visited';
  if (row.next_visit_at) return 'visit_scheduled';
  if (row.interested || row.enquired || row.shortlisted) return 'interested';
  if ((row.views ?? 0) > 0 || (row.gallery_opens ?? 0) > 0) return 'viewed';
  return 'shared';
}

export function buildOwnerActivityReport(
  rows: BuyerActivityRow[],
  anonymousViews: number,
  completedVisits?: number
): OwnerActivityReport {
  const buyers: OwnerBuyerActivity[] = rows.map((row, index) => {
    const milestone = milestoneFor(row);
    const reason =
      milestone === 'not_proceeding'
        ? classifyDropReason(row.drop_reason)
        : null;
    return {
      key: `b${index + 1}`,
      name: maskBuyerName(row.contact_name),
      phone: maskBuyerPhone(row.contact_phone),
      milestone,
      milestone_label: MILESTONE_LABELS[milestone],
      views: Math.max(0, row.views ?? 0),
      view_minutes: Math.round(Math.max(0, row.view_seconds ?? 0) / 60),
      visits_done: Math.max(0, row.visits_done ?? 0),
      next_visit_at: row.next_visit_at,
      shared_at: row.shared_at,
      last_activity_at: row.last_activity_at,
      reason,
      reason_label: reason ? FEEDBACK_LABELS[reason] : null,
    };
  });

  const reasonCounts = new Map<FeedbackReason, number>();
  for (const buyer of buyers) {
    if (buyer.reason) {
      reasonCounts.set(buyer.reason, (reasonCounts.get(buyer.reason) ?? 0) + 1);
    }
  }
  const feedback = Array.from(reasonCounts.entries())
    .map(([reason, count]) => ({
      reason,
      label: FEEDBACK_LABELS[reason],
      count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const total = rows[0]?.total_buyers ?? rows.length;

  return {
    enabled: true,
    totals: {
      buyers: Math.max(total, rows.length),
      shared: buyers.filter((b) => b.shared_at).length,
      viewed: rows.filter(
        (row) => (row.views ?? 0) > 0 || (row.gallery_opens ?? 0) > 0
      ).length,
      view_minutes: buyers.reduce((sum, b) => sum + b.view_minutes, 0),
      interested: buyers.filter((b) =>
        ['interested', 'visit_scheduled', 'visited'].includes(b.milestone)
      ).length,
      visits_done:
        completedVisits ?? buyers.reduce((sum, b) => sum + b.visits_done, 0),
      visits_upcoming: buyers.filter((b) => b.next_visit_at).length,
      not_proceeding: buyers.filter((b) => b.milestone === 'not_proceeding')
        .length,
      anonymous_views: Math.max(0, anonymousViews),
      covered_buyers: rows.length,
    },
    feedback,
    buyers: buyers.slice(0, BUYER_LIST_LIMIT),
    truncated: Math.max(total, rows.length) > BUYER_LIST_LIMIT,
  };
}

export function buyerCoverageNote(report: OwnerActivityReport): string | null {
  const { buyers, covered_buyers } = report.totals;
  if (covered_buyers >= buyers) return null;
  return `Figures cover the ${covered_buyers.toLocaleString('en-IN')} most recent of ${buyers.toLocaleString('en-IN')} buyers.`;
}

export function buyerActivitySummary(report: OwnerActivityReport): string {
  const { totals } = report;
  if (totals.buyers === 0) {
    return 'No buyers have been reached for this listing yet.';
  }
  const parts = [
    `${totals.buyers} buyer${totals.buyers === 1 ? '' : 's'} reached`,
    `${totals.interested} interested`,
    `${totals.visits_done} visit${totals.visits_done === 1 ? '' : 's'} done`,
  ];
  if (totals.visits_upcoming > 0)
    parts.push(`${totals.visits_upcoming} upcoming`);
  return parts.join(' · ');
}
