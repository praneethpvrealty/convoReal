import { describe, expect, it } from 'vitest';
import {
  CAPTURE_AFTER_DISTINCT_VIEWS,
  SHARED_VISIT_WINDOW_MS,
  arrivedOnSharedLink,
  buildGateLeadAlert,
  gateInquirySource,
  hasVisitorIdentity,
  isListingGated,
  isShareGated,
  isSharedVisitActive,
  parseGateViews,
  recordGateView,
  shouldOfferBrowsingCapture,
  visitorInquiryMessage,
} from './visitor-capture';

describe('[PRP-058] soft identity capture on the public showcase', () => {
  it('asks an anonymous visitor only once they have opened a second listing', () => {
    const base = { identified: false, dismissed: false, agentMode: false };
    expect(shouldOfferBrowsingCapture({ ...base, distinctViews: 1 })).toBe(
      false
    );
    expect(
      shouldOfferBrowsingCapture({
        ...base,
        distinctViews: CAPTURE_AFTER_DISTINCT_VIEWS,
      })
    ).toBe(true);
  });

  it('never asks an identified visitor, a co-broker view, or after a dismissal', () => {
    const views = { distinctViews: 5 };
    expect(
      shouldOfferBrowsingCapture({
        ...views,
        identified: true,
        dismissed: false,
        agentMode: false,
      })
    ).toBe(false);
    expect(
      shouldOfferBrowsingCapture({
        ...views,
        identified: false,
        dismissed: true,
        agentMode: false,
      })
    ).toBe(false);
    expect(
      shouldOfferBrowsingCapture({
        ...views,
        identified: false,
        dismissed: false,
        agentMode: true,
      })
    ).toBe(false);
  });

  it('tells the agent which moment produced the lead', () => {
    expect(visitorInquiryMessage('high_rating', 9)).toContain('9/10');
    expect(visitorInquiryMessage('quick_interest')).toMatch(/call back/i);
    expect(visitorInquiryMessage('browsing_capture')).toMatch(/browsing/i);
  });

  it('treats a stored name plus a ten-digit number as an identified visitor', () => {
    expect(hasVisitorIdentity('Asha', '98450 12345')).toBe(true);
    expect(hasVisitorIdentity('', '9845012345')).toBe(false);
    expect(hasVisitorIdentity('Asha', '12345')).toBe(false);
  });
});

describe('[PRP-095] viewing gate for organic showcase visitors', () => {
  const organic = {
    enabled: true,
    identified: false,
    agentMode: false,
    sharedArrival: false,
    internalView: false,
    signedInMember: false,
  };

  it('gates every listing, the first one and one opened before the rule changed included', () => {
    expect(isListingGated({ ...organic, propertyId: 'a', viewOrder: [] })).toBe(
      true
    );
    expect(
      isListingGated({ ...organic, propertyId: 'a', viewOrder: ['a', 'b'] })
    ).toBe(true);
    expect(
      isListingGated({ ...organic, propertyId: 'b', viewOrder: ['a', 'b'] })
    ).toBe(true);
    expect(
      isListingGated({ ...organic, propertyId: 'c', viewOrder: ['a'] })
    ).toBe(true);
  });

  it('counts a shared visit as over after 30 idle minutes, and ignores the permanent mark older visits left', () => {
    const now = Date.UTC(2026, 11, 25, 15, 32);
    const at = (ms: number) => String(now - ms);
    expect(isSharedVisitActive(at(0), now)).toBe(true);
    expect(isSharedVisitActive(at(SHARED_VISIT_WINDOW_MS - 1), now)).toBe(true);
    expect(isSharedVisitActive(at(SHARED_VISIT_WINDOW_MS), now)).toBe(false);
    expect(isSharedVisitActive(at(-60_000), now)).toBe(false);
    for (const stored of [null, '', '1', 'yes'])
      expect(isSharedVisitActive(stored, now)).toBe(false);
  });

  it('never gates when the workspace has it off, or for anyone who is not an anonymous organic visitor', () => {
    const second = { ...organic, propertyId: 'b', viewOrder: ['a', 'b'] };
    for (const exempt of [
      { enabled: false },
      { identified: true },
      { agentMode: true },
      { sharedArrival: true },
      { internalView: true },
      { signedInMember: true },
    ])
      expect(isListingGated({ ...second, ...exempt })).toBe(false);
  });

  it('counts any shared link, seller page or agent link as a shared arrival', () => {
    expect(arrivedOnSharedLink({})).toBe(false);
    for (const key of [
      'visitorRef',
      'arrivedVia',
      'shareId',
      'shareGrantToken',
      'sellerPageSlug',
    ])
      expect(arrivedOnSharedLink({ [key]: 'x' })).toBe(true);
    expect(arrivedOnSharedLink({ referredByLink: true })).toBe(true);
  });

  it('remembers listings in the order first opened and survives a corrupt store', () => {
    expect(recordGateView(['a'], 'a')).toEqual(['a']);
    expect(recordGateView(['a'], 'b')).toEqual(['a', 'b']);
    expect(parseGateViews('["a",2,"b"]')).toEqual(['a', 'b']);
    expect(parseGateViews('{oops')).toEqual([]);
    expect(parseGateViews(null)).toEqual([]);
  });

  it('tells the agent the lead came from search or a direct visit', () => {
    expect(visitorInquiryMessage('viewing_gate')).toMatch(/search/i);
  });

  it('gates Share for the same organic visitors, known or not, and for nobody else', () => {
    const organicShare = {
      enabled: true,
      agentMode: false,
      sharedArrival: false,
      internalView: false,
      signedInMember: false,
    };
    expect(isShareGated(organicShare)).toBe(true);
    for (const exempt of [
      { enabled: false },
      { agentMode: true },
      { sharedArrival: true },
      { internalView: true },
      { signedInMember: true },
    ])
      expect(isShareGated({ ...organicShare, ...exempt })).toBe(false);
    expect(visitorInquiryMessage('share_capture')).toMatch(/shared/i);
  });
});

describe('[PLS-013] which inquiries count as gate leads', () => {
  it('names a source for the viewing gate and the Share dialog only', () => {
    expect(gateInquirySource('viewing_gate')).toBe('Showcase gate');
    expect(gateInquirySource('share_capture')).toBe('Showcase share');
    for (const other of ['quick_interest', 'high_rating', 'toString', 7, null])
      expect(gateInquirySource(other)).toBeNull();
  });
});

describe('[PLS-014] the gate lead alert', () => {
  it('carries the name, the number and what the visitor did', () => {
    expect(
      buildGateLeadAlert({
        source: 'Showcase gate',
        name: ' Asha Rao ',
        phone: '+919845012345',
        propertyTitle: '3 BHK in Whitefield',
        propertyCode: 'PROP-1042',
      })
    ).toEqual({
      title: '🆕 Showcase lead: Asha Rao',
      body: 'Asha Rao (+919845012345) found your showcase through search or a direct visit and gave their details to keep viewing, opening 3 BHK in Whitefield (PROP-1042). They have not messaged you yet, so call or WhatsApp them on that number.',
    });
    const anonymous = buildGateLeadAlert({
      source: 'Showcase share',
      name: null,
      phone: '+919845012345',
      propertyTitle: null,
      propertyCode: null,
    });
    expect(anonymous.title).toBe('🆕 Showcase lead: A visitor');
    expect(anonymous.body).toContain('gave their details to share a listing');
    expect(
      buildGateLeadAlert({
        source: 'Showcase gate',
        name: 'x'.repeat(300),
        phone: '+919845012345',
        propertyTitle: null,
        propertyCode: null,
      }).title.length
    ).toBeLessThan(110);
  });
});
