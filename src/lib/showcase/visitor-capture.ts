/**
 * When the public showcase asks an anonymous visitor for a WhatsApp
 * number, and what it tells the agent about the moment they gave it.
 *
 * Two in three showcase sessions never identify themselves, and the
 * only way an anonymous visitor ever turned into a lead was the form at
 * the very bottom of the listing panel. These rules pick the two moments
 * where the ask is cheapest for the visitor and worth most to the agent:
 * a second listing opened in one visit, and a high fit rating.
 */

export const CAPTURE_AFTER_DISTINCT_VIEWS = 2;
export const VISITOR_CAPTURE_DISMISSED_KEY = 'visitor_capture_dismissed';

export const GATE_FREE_LISTINGS = 0;
export const GATE_VIEWS_KEY = 'showcase_gate_views';
export const SHARED_ARRIVAL_KEY = 'showcase_shared_arrival';
export const SHARED_VISIT_WINDOW_MS = 30 * 60 * 1000;
const GATE_VIEWS_KEPT = 5;

export type VisitorInquiryIntent =
  | 'quick_interest'
  | 'high_rating'
  | 'browsing_capture'
  | 'viewing_gate'
  | 'share_capture';

/**
 * A visit that came through somebody's link: a per-contact share, a
 * listing that contact shared on, a generic share, a share grant, a ref that named an agent or contact,
 * or a seller's page. Its leads belong to whoever shared it, so the
 * viewing gate does not ask during that visit.
 */
export function arrivedOnSharedLink(args: {
  visitorRef?: string | null;
  arrivedVia?: string | null;
  shareId?: string | null;
  shareGrantToken?: string | null;
  referredByLink?: boolean;
  sellerPageSlug?: string | null;
}): boolean {
  return Boolean(
    args.visitorRef ||
    args.arrivedVia ||
    args.shareId ||
    args.shareGrantToken ||
    args.referredByLink ||
    args.sellerPageSlug
  );
}

export function isSharedVisitActive(
  lastSeenAt: string | null,
  now: number
): boolean {
  const elapsed = now - Number(lastSeenAt ?? NaN);
  return elapsed >= 0 && elapsed < SHARED_VISIT_WINDOW_MS;
}

export function parseGateViews(stored: string | null): string[] {
  if (!stored) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

export function recordGateView(viewOrder: string[], propertyId: string) {
  if (viewOrder.includes(propertyId) || viewOrder.length >= GATE_VIEWS_KEPT)
    return viewOrder;
  return [...viewOrder, propertyId];
}

/**
 * The viewing gate: an organic visitor is asked who they are before any
 * listing opens, the first included.
 */
export function isListingGated(args: {
  enabled: boolean;
  propertyId: string;
  viewOrder: string[];
  identified: boolean;
  agentMode: boolean;
  sharedArrival: boolean;
  internalView: boolean;
  signedInMember: boolean;
}): boolean {
  if (
    !args.enabled ||
    args.identified ||
    args.agentMode ||
    args.sharedArrival ||
    args.internalView ||
    args.signedInMember
  )
    return false;
  const position = args.viewOrder.indexOf(args.propertyId);
  if (position === -1) return args.viewOrder.length >= GATE_FREE_LISTINGS;
  return position >= GATE_FREE_LISTINGS;
}

export function shouldOfferBrowsingCapture(args: {
  distinctViews: number;
  identified: boolean;
  dismissed: boolean;
  agentMode: boolean;
}): boolean {
  if (args.agentMode || args.identified || args.dismissed) return false;
  return args.distinctViews >= CAPTURE_AFTER_DISTINCT_VIEWS;
}

export function visitorInquiryMessage(
  intent: VisitorInquiryIntent,
  rating?: number | null
): string {
  switch (intent) {
    case 'quick_interest':
      return "Tapped “I'm interested” on the showcase — wants a call back about this property.";
    case 'high_rating':
      return `Visitor rated this property ${rating ?? ''}/10 — high interest.`;
    case 'browsing_capture':
      return 'Shared their WhatsApp number while browsing the showcase — wants exact locations and updates.';
    case 'share_capture':
      return 'Shared this listing from the showcase with someone they know — gave their details to forward it.';
    case 'viewing_gate':
      return 'Found the showcase through search or a direct visit and shared their details to keep viewing listings.';
  }
}

export function hasVisitorIdentity(name: string, phone: string): boolean {
  return name.trim().length > 0 && phone.replace(/\D/g, '').length >= 10;
}

/**
 * The share gate: with the viewing gate on, Share asks an organic
 * visitor whether they are an agent, who signs up and shares from their
 * own inventory, or a buyer forwarding to someone they know, who is
 * identified first. A known buyer still passes through the question,
 * because a name and number do not say they are not an agent.
 */
export function isShareGated(args: {
  enabled: boolean;
  agentMode: boolean;
  sharedArrival: boolean;
  internalView: boolean;
  signedInMember: boolean;
}): boolean {
  return (
    args.enabled &&
    !args.agentMode &&
    !args.sharedArrival &&
    !args.internalView &&
    !args.signedInMember
  );
}

/**
 * How a gate lead is told apart from an enquiry the visitor chose to
 * send: the inquiry_source written on its enquiry row, which
 * pulse_enquiries reports as the 'gate_lead' kind. Any other intent
 * names no source.
 */
export const GATE_INQUIRY_SOURCES = {
  viewing_gate: 'Showcase gate',
  share_capture: 'Showcase share',
} as const;

export type GateInquirySource =
  (typeof GATE_INQUIRY_SOURCES)[keyof typeof GATE_INQUIRY_SOURCES];

export function gateInquirySource(intent: unknown): GateInquirySource | null {
  return typeof intent === 'string' &&
    Object.hasOwn(GATE_INQUIRY_SOURCES, intent)
    ? GATE_INQUIRY_SOURCES[intent as keyof typeof GATE_INQUIRY_SOURCES]
    : null;
}

/** What the listing agent is told, in the app and on WhatsApp, when the
 *  gate or its Share dialog captures a new lead. */
export function buildGateLeadAlert(args: {
  source: GateInquirySource;
  name: string | null;
  phone: string;
  propertyTitle: string | null;
  propertyCode: string | null;
}): { title: string; body: string } {
  const name = args.name?.trim().slice(0, 80) || 'A visitor';
  const listing = args.propertyTitle?.trim()
    ? `${args.propertyTitle.trim()}${args.propertyCode?.trim() ? ` (${args.propertyCode.trim()})` : ''}`
    : 'a listing';
  const did =
    args.source === GATE_INQUIRY_SOURCES.share_capture
      ? `gave their details to share ${listing}`
      : `gave their details to keep viewing, opening ${listing}`;
  return {
    title: `🆕 Showcase lead: ${name}`,
    body: `${name} (${args.phone}) found your showcase through search or a direct visit and ${did}. They have not messaged you yet, so call or WhatsApp them on that number.`,
  };
}
