import { describe, it, expect, vi, beforeEach } from 'vitest';

const sendWhatsAppMessageAndPersist = vi.fn();
const sendPropertyTypePrompt = vi.fn();
const sendBudgetBandPrompt = vi.fn();
const accountShowcaseBrowseUrl = vi.fn();
const accountPropertiesShowcaseUrl = vi.fn();
const accountPropertyShowcaseUrl = vi.fn();

vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: (...args: unknown[]) =>
    sendWhatsAppMessageAndPersist(...args),
}));

vi.mock('@/lib/whatsapp/property-type-prompt', () => ({
  sendPropertyTypePrompt: (...args: unknown[]) =>
    sendPropertyTypePrompt(...args),
}));

vi.mock('@/lib/whatsapp/budget-band', () => ({
  sendBudgetBandPrompt: (...args: unknown[]) => sendBudgetBandPrompt(...args),
}));

vi.mock('@/lib/showcase/account-showcase-url', () => ({
  accountShowcaseBrowseUrl: (...args: unknown[]) =>
    accountShowcaseBrowseUrl(...args),
  accountPropertiesShowcaseUrl: (...args: unknown[]) =>
    accountPropertiesShowcaseUrl(...args),
  accountPropertyShowcaseUrl: (...args: unknown[]) =>
    accountPropertyShowcaseUrl(...args),
}));

const {
  buildRequirementSummary,
  requirementReviewAlreadyShown,
  sendRequirementReview,
  handleRequirementTweakReply,
} = await import('./requirement-review');

import type { Contact, Property } from '@/types';

/**
 * "Nothing fits that yet" is a dead end when the lead cannot see what
 * *that* is — a stale brief silently filters every future alert.
 * These pin the playback: the summary reads as the lead's own words,
 * every field is one tap from correction, and confirming it is itself
 * an answer.
 */

const aryan = {
  id: 'c1',
  name: 'Aryan Verma',
  pref_property_types: ['Commercial Land'],
  pref_areas: ['Surya City Phase II', 'Surya City Phase 2', 'Bangalore'],
  pref_budget_max: 15_600_000,
  no_budget: false,
} as unknown as Contact;

beforeEach(() => {
  vi.clearAllMocks();
  sendWhatsAppMessageAndPersist.mockResolvedValue({ success: true });
  accountShowcaseBrowseUrl.mockResolvedValue(
    'https://aryavarta.convoreal.com/?v=c1'
  );
});

describe('buildRequirementSummary', () => {
  it('plays back type, area and budget as one recognisable line', () => {
    const summary = buildRequirementSummary(aryan);
    expect(summary).toContain('Commercial Land');
    expect(summary).toContain('Surya City Phase II');
    expect(summary).toContain('₹1.56 Cr');
  });

  it('[CNV-016] plays back the facing, tower and floor range the lead stated', () => {
    const summary = buildRequirementSummary({
      ...aryan,
      pref_facing: ['East'],
      pref_towers: ['10'],
      pref_floor_min: 8,
      pref_floor_max: 28,
    } as unknown as Contact);
    expect(summary).toContain('East facing · Tower 10 · 8th–28th floor');
    expect(buildRequirementSummary(aryan)).not.toMatch(/facing|Tower|floor/);
  });

  it('drops the city filler and case-duplicate localities', () => {
    // "Surya City Phase II, Surya City Phase 2, Bangalore" reads as a
    // database dump, not a brief a person recognises as their own.
    const summary = buildRequirementSummary(aryan)!;
    expect(summary).not.toContain('Bangalore');
    expect(summary.match(/Surya City/g)).toHaveLength(2);
  });

  it('says "no fixed budget" instead of hiding an answered rung', () => {
    const summary = buildRequirementSummary({
      ...aryan,
      pref_budget_max: null,
      no_budget: true,
    } as Contact);
    expect(summary).toContain('no fixed budget');
  });

  it('[INB-043] shows one figure when the budget range has collapsed to it', () => {
    const summary = buildRequirementSummary({
      ...aryan,
      pref_budget_min: 500_000_000,
      pref_budget_max: 500_000_000,
    } as Contact)!;
    expect(summary).toContain('₹50 Cr');
    expect(summary).not.toContain('₹50 Cr–₹50 Cr');
  });

  it('shows a BHK range when one is on file', () => {
    const summary = buildRequirementSummary({
      ...aryan,
      pref_bhk_min: 2,
      pref_bhk_max: 3,
    } as Contact);
    expect(summary).toContain('2–3 BHK');
  });

  it('shows the size band, so "lesser dimensions" is visibly on file', () => {
    const capped = buildRequirementSummary({
      ...aryan,
      pref_land_area_max_sqft: 3570,
    } as Contact);
    expect(capped).toContain('up to 3,570 sq.ft');

    const banded = buildRequirementSummary({
      ...aryan,
      pref_land_area_min_sqft: 1200,
      pref_land_area_max_sqft: 2400,
    } as Contact);
    expect(banded).toContain('1,200 sq.ft–2,400 sq.ft');

    const exact = buildRequirementSummary({
      ...aryan,
      pref_land_area_min_sqft: 1200,
      pref_land_area_max_sqft: 1200,
    } as Contact);
    expect(exact).toContain('1,200 sq.ft');
    expect(exact).not.toContain('–1,200');
  });

  it('returns null with nothing on file, so callers keep their fallback', () => {
    expect(buildRequirementSummary({ id: 'c1' } as Contact)).toBeNull();
  });
});

describe('sendRequirementReview', () => {
  it('sends the brief with one-tap corrections and the form as last resort', async () => {
    const sent = await sendRequirementReview({
      db: {} as never,
      accountId: 'acct-1',
      userId: 'u1',
      contactId: 'c1',
      conversationId: 'conv-1',
      contact: aryan,
    });

    expect(sent).toBe(true);
    const call = sendWhatsAppMessageAndPersist.mock.calls[0][0] as {
      interactiveBody: string;
      interactiveSections: { rows: { id: string; title: string }[] }[];
    };
    expect(call.interactiveBody).toContain('Commercial Land');
    expect(call.interactiveBody).toContain('Aryan');
    expect(call.interactiveBody).toContain(
      'Meanwhile, explore all our live properties yourself:'
    );
    expect(call.interactiveBody).toContain(
      'https://aryavarta.convoreal.com/?v=c1'
    );
    expect(accountShowcaseBrowseUrl).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
      'c1'
    );
    const ids = call.interactiveSections[0].rows.map((r) => r.id);
    expect(ids).toEqual([
      'tw_ok',
      'tw_type',
      'tw_budget',
      'tw_area',
      'lfb_form',
    ]);
    for (const row of call.interactiveSections[0].rows) {
      expect(row.title.length).toBeLessThanOrEqual(24);
    }
  });

  it('[INB-015] names the live stock in the lead\'s area and its price band instead of "explore all"', async () => {
    accountPropertiesShowcaseUrl.mockResolvedValue(
      'https://aryavarta.convoreal.com/?ids=P1,P2&v=c1'
    );
    const rows = [
      {
        id: 'p1',
        property_code: 'P1',
        title: 'North facing 50x80 Semi-Commercial Plot in Suryanagar Phase 1',
        price: '60000000',
        listing_type: 'Sale',
        sublocality: 'Suryanagar phase 1',
      },
      {
        id: 'p2',
        property_code: 'P2',
        title:
          '3933 Sq.Ft. North East corner Residential Plot in Surya city phase 3',
        price: '24000000',
        listing_type: 'Sale',
        location: 'Surya city phase 3, Bangalore, Karnataka',
      },
      {
        id: 'p3',
        title: 'House in Koramangala 7th phase',
        price: '120000000',
        listing_type: 'Sale',
        sublocality: 'KHB Colony',
      },
    ];
    const query = {
      select: () => query,
      eq: () => query,
      or: () => query,
      gt: () => query,
      order: () => query,
      limit: () => query,
      then: (resolve: (value: { data: unknown[] }) => unknown) =>
        Promise.resolve({ data: rows }).then(resolve),
    };

    const sent = await sendRequirementReview({
      db: { from: () => query } as never,
      accountId: 'acct-1',
      userId: 'u1',
      contactId: 'c1',
      conversationId: 'conv-1',
      contact: {
        id: 'c1',
        name: 'sandhiya durai',
        pref_property_types: ['Vacant plot'],
        pref_areas: ['KHB Suryanagar Phase'],
        pref_listing_types: ['Sale'],
        pref_budget_min: 3_000_000,
        pref_budget_max: 3_500_000,
        pref_land_area_min_sqft: 1200,
        pref_land_area_max_sqft: 1200,
      } as unknown as Contact,
    });

    expect(sent).toBe(true);
    const body = (
      sendWhatsAppMessageAndPersist.mock.calls[0][0] as {
        interactiveBody: string;
      }
    ).interactiveBody;
    expect(body).toContain(
      '📍 We do have 2 listings in KHB Suryanagar Phase, at ₹2.4 Cr–₹6 Cr — above your budget. Take a look: https://aryavarta.convoreal.com/?ids=P1,P2&v=c1'
    );
    expect(body).not.toContain('explore all our live properties');
    expect(body.length).toBeLessThanOrEqual(1024);
    expect(accountPropertiesShowcaseUrl).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
      [
        expect.objectContaining({ id: 'p2' }),
        expect.objectContaining({ id: 'p1' }),
      ],
      'c1'
    );
    expect(accountShowcaseBrowseUrl).not.toHaveBeenCalled();
  });

  describe('[INB-073] a match the lead already has', () => {
    const shared = (id: string, score = 100) => ({
      score,
      property: {
        id,
        property_code: id,
        title: `1200 sqft plot ${id}`,
        type: 'Residential Land/ Plot',
        listing_type: 'Sale',
        price: 14_900_000,
        sublocality: 'Electronic City',
        city: 'Bengaluru',
      } as unknown as Property,
    });
    const send = async (
      standingMatches: { property: Property; score: number }[],
      sendable: (ids: string[]) => string[] | null = (ids) => ids
    ) => {
      const query = {
        select: () => query,
        eq: () => query,
        in: async (_column: string, ids: string[]) => {
          const left = sendable(ids);
          return left
            ? { data: left.map((id) => ({ id })), error: null }
            : { data: null, error: { message: 'invented outage' } };
        },
      };
      accountPropertyShowcaseUrl.mockImplementation(
        async (_db, _account, property: Property, contactId: string) =>
          `https://aryavarta.convoreal.com/?property_id=${property.property_code}&v=${contactId}`
      );
      await sendRequirementReview({
        db: { from: () => query } as never,
        accountId: 'acct-1',
        userId: 'u1',
        contactId: 'c1',
        conversationId: 'conv-1',
        contact: aryan,
        standingMatches,
      });
      return (
        sendWhatsAppMessageAndPersist.mock.calls[0][0] as {
          interactiveBody: string;
        }
      ).interactiveBody;
    };

    it('says the shared listing still fits instead of nothing fits', async () => {
      const body = await send([shared('P1')]);
      expect(body).toContain('the one I already shared still fits');
      expect(body).toContain('1200 sqft plot P1');
      expect(body).toContain('₹1.49 Cr');
      expect(body).toContain('?property_id=P1&v=c1');
      expect(body).toContain('site visit');
      expect(body).not.toContain('nothing live fits');
      expect(body).not.toContain('We do have');
      expect(requirementReviewAlreadyShown(aryan, [body])).toBe(true);
    });

    it('names at most two and stays inside the WhatsApp body limit', async () => {
      const long = ['P1', 'P2', 'P3'].map((id) => {
        const match = shared(id);
        match.property.title = `${id} ${'east facing residential plot '.repeat(8)}`;
        return match;
      });
      const body = await send(long);
      expect(body).toContain('the 2 I already shared still fit');
      expect(body).not.toContain('property_id=P3');
      expect(body.length).toBeLessThanOrEqual(1024);
    });

    it('still says nothing fits when the shared listing is only a weak match', async () => {
      const body = await send([shared('P1', 40)]);
      expect(body).toContain('nothing live fits this yet');
      expect(body).not.toContain('already shared');
    });

    it('[SAF-005] leaves out one hidden or deleted since, and the next takes its place', async () => {
      const body = await send(
        [shared('P1'), shared('P2'), shared('P3')],
        () => ['P2', 'P3']
      );
      expect(body).toContain('the 2 I already shared still fit');
      expect(body).not.toContain('P1');
      expect(body).toContain('property_id=P2');
      expect(body).toContain('property_id=P3');
    });

    it.each([
      ['none of them is left', () => []],
      ['they cannot be checked', () => null],
    ])('[SAF-005] names no listing when %s', async (_why, sendable) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const body = await send([shared('P1'), shared('P2')], sendable);
      expect(body).toContain('nothing live fits this yet');
      expect(body).not.toMatch(/P1|P2|already shared/);
    });
  });

  it('[PRP-050] takes a regret opening and closing in place of the no-match copy', async () => {
    await sendRequirementReview({
      db: {} as never,
      accountId: 'acct-1',
      userId: 'u1',
      contactId: 'c1',
      conversationId: 'conv-1',
      contact: aryan,
      opening: "Here's the requirement I have on file for you, Aryan:",
      closing:
        "Tap *All correct* and I'll send you the closest live options right away.",
    });
    const call = sendWhatsAppMessageAndPersist.mock.calls[0][0] as {
      interactiveBody: string;
    };
    expect(call.interactiveBody).toMatch(
      /^Here's the requirement I have on file for you, Aryan:\n\n📌 Commercial Land/
    );
    expect(call.interactiveBody).toContain(
      "Tap *All correct* and I'll send you the closest live options right away."
    );
    expect(call.interactiveBody).not.toContain('nothing live fits this yet');
    expect(call.interactiveBody).not.toContain('Spot something off?');
  });

  it('declines to send when there is nothing on file to review', async () => {
    const sent = await sendRequirementReview({
      db: {} as never,
      accountId: 'acct-1',
      userId: 'u1',
      contactId: 'c1',
      conversationId: 'conv-1',
      contact: { id: 'c1' } as Contact,
    });
    expect(sent).toBe(false);
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });
});

describe('handleRequirementTweakReply', () => {
  const base = {
    db: {} as never,
    accountId: 'acct-1',
    configOwnerUserId: 'owner-1',
    contactId: 'c1',
    conversationId: 'conv-1',
  };

  it('confirms a correct brief — a stale extraction becomes a confirmed one', async () => {
    const handled = await handleRequirementTweakReply({
      ...base,
      replyId: 'tw_ok',
    });
    expect(handled).toBe(true);
    expect(sendWhatsAppMessageAndPersist).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('locked in') })
    );
  });

  it('[PRP-050] hands a confirmed brief to the caller when it wants the matches sent', async () => {
    const onConfirm = vi.fn(async () => undefined);
    const handled = await handleRequirementTweakReply({
      ...base,
      replyId: 'tw_ok',
      onConfirm,
    });
    expect(handled).toBe(true);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(sendWhatsAppMessageAndPersist).not.toHaveBeenCalled();
  });

  it('re-opens the type list on a type tweak', async () => {
    await handleRequirementTweakReply({ ...base, replyId: 'tw_type' });
    expect(sendPropertyTypePrompt).toHaveBeenCalledWith(
      expect.objectContaining({ contactId: 'c1' })
    );
  });

  it('re-opens the budget bands on a budget tweak', async () => {
    await handleRequirementTweakReply({ ...base, replyId: 'tw_budget' });
    expect(sendBudgetBandPrompt).toHaveBeenCalledWith(
      expect.objectContaining({ contactId: 'c1' })
    );
  });

  it('asks for areas as a typed answer the ladder parses', async () => {
    await handleRequirementTweakReply({ ...base, replyId: 'tw_area' });
    expect(sendWhatsAppMessageAndPersist).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('Which areas'),
      })
    );
  });

  it('ignores ids it does not own, so other handlers still run', async () => {
    expect(
      await handleRequirementTweakReply({ ...base, replyId: 'tw_forged' })
    ).toBe(false);
  });
});

describe('[CNV-011] the playback card is not repeated for an unchanged brief', () => {
  it('recognises its own card for this brief as the latest bot message', () => {
    const summary = buildRequirementSummary(aryan)!;
    expect(
      requirementReviewAlreadyShown(aryan, [
        `Thanks Aryan — nothing live fits this yet, but our engine is watching. Here's what I'm matching against:\n\n📌 ${summary}\n\nYou'll hear from us the moment a matching listing arrives.`,
      ])
    ).toBe(true);
  });

  it('lets the card go out when the brief has moved, or an older card is not the latest message', () => {
    const summary = buildRequirementSummary(aryan)!;
    expect(
      requirementReviewAlreadyShown(aryan, [
        'Thanks Aryan — nothing live fits this yet. 📌 Residential Plot · near Chikkaballapur',
      ])
    ).toBe(false);
    expect(
      requirementReviewAlreadyShown(aryan, [
        'Plot dimensions: 30x50.',
        `📌 ${summary}`,
      ])
    ).toBe(false);
    expect(requirementReviewAlreadyShown(aryan, [])).toBe(false);
  });

  it('compares the whole line, so a brief that lost its trailing field is a new brief', () => {
    const summary = buildRequirementSummary(aryan)!;
    expect(
      requirementReviewAlreadyShown(aryan, [`📌 ${summary} · to rent`])
    ).toBe(false);
    expect(requirementReviewAlreadyShown(aryan, [`📌 ${summary}`])).toBe(true);
  });
});
