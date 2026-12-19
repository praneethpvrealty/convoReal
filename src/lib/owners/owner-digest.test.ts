import { buildOwnerDigestConsentTemplatePayload } from '@/lib/whatsapp/owner-digest-template';
import type { MessageTemplate } from '@/types';
import { describe, it, expect, vi } from 'vitest';
import {
  isDigestDueToday,
  digestPeriod,
  hasUpdates,
  buildOwnerDigestSummaryLine,
  buildOwnerDigestMessage,
  buildConsentRequestMessage,
  chooseOwnerConsentTemplate,
  gatherOwnerDigests,
  parseOwnerDigestCommand,
  isBareOptOut,
  periodAfterCoverage,
  digestCoverageByRecipient,
  narrowToCoverage,
  CONSENT_BUTTONS,
  istHour,
  resolveOwnerActivityAudience,
  type OwnerDigest,
} from './owner-digest';

// 2026-07-13 was a Monday. 06:30 UTC = 12:00 IST.
const MONDAY = new Date('2026-07-13T06:30:00Z');
const TUESDAY = new Date('2026-07-14T06:30:00Z');

function digest(overrides?: Partial<OwnerDigest>): OwnerDigest {
  return {
    contactId: 'c1',
    name: 'Gopi Krishnan',
    properties: [
      {
        property_id: 'p1',
        title: 'Premium Commercial Property, Hoodi',
        inquiries: 3,
        shortlisted: 2,
        visits: 1,
        views: 24,
        dropped: 0,
        drop_feedback: [],
      },
      {
        property_id: 'p2',
        title: 'Vacant Plot, JP Nagar',
        inquiries: 0,
        shortlisted: 0,
        visits: 0,
        views: 0,
        dropped: 0,
        drop_feedback: [],
      },
    ],
    ...overrides,
  };
}

describe('isDigestDueToday', () => {
  it('daily digests are due every day', () => {
    expect(isDigestDueToday('daily', MONDAY)).toBe(true);
    expect(isDigestDueToday('daily', TUESDAY)).toBe(true);
  });

  it('weekly digests are due only on IST Mondays', () => {
    expect(isDigestDueToday('weekly', MONDAY)).toBe(true);
    expect(isDigestDueToday('weekly', TUESDAY)).toBe(false);
  });

  it('off is never due', () => {
    expect(isDigestDueToday('off', MONDAY)).toBe(false);
  });

  it('uses the IST calendar day, not UTC', () => {
    // Sunday 20:00 UTC = Monday 01:30 IST → weekly digest is due.
    const sundayUtcMondayIst = new Date('2026-07-12T20:00:00Z');
    expect(isDigestDueToday('weekly', sundayUtcMondayIst)).toBe(true);
  });
});

describe('digestPeriod', () => {
  it('covers 24 hours for daily and 7 days for weekly', () => {
    const daily = digestPeriod('daily', MONDAY);
    const weekly = digestPeriod('weekly', MONDAY);
    const day = 24 * 60 * 60 * 1000;
    expect(
      new Date(daily.endIso).getTime() - new Date(daily.startIso).getTime()
    ).toBe(day);
    expect(
      new Date(weekly.endIso).getTime() - new Date(weekly.startIso).getTime()
    ).toBe(7 * day);
    expect(daily.label).toBe('today');
    expect(weekly.label).toBe('this week');
  });

  it('stamps the IST date as the dedup key', () => {
    expect(digestPeriod('daily', MONDAY).digestDate).toBe('2026-07-13');
    // 20:00 UTC Sunday is already Monday in IST.
    expect(
      digestPeriod('daily', new Date('2026-07-12T20:00:00Z')).digestDate
    ).toBe('2026-07-13');
  });
});

describe('istHour', () => {
  it('converts UTC to IST hours', () => {
    expect(istHour(new Date('2026-07-13T04:30:00Z'))).toBe(10);
    expect(istHour(new Date('2026-07-13T20:00:00Z'))).toBe(1); // 01:30 IST next day
  });
});

describe('resolveOwnerActivityAudience', () => {
  it('uses tenant language for rental-only portfolios', () => {
    expect(resolveOwnerActivityAudience(['Rent', 'rent'])).toBe('tenant');
  });

  it('uses neutral prospect language for mixed portfolios', () => {
    expect(resolveOwnerActivityAudience(['Sale', 'Rent'])).toBe('mixed');
  });

  it('keeps buyer language for sale and legacy listings', () => {
    expect(resolveOwnerActivityAudience(['Sale'])).toBe('buyer');
    expect(resolveOwnerActivityAudience([null])).toBe('buyer');
  });
});

describe('hasUpdates', () => {
  it('is true when any property has any activity', () => {
    expect(hasUpdates(digest())).toBe(true);
  });

  it('is false when all counters are zero — digest must NOT be sent', () => {
    const quiet = digest({
      properties: digest().properties.map((p) => ({
        ...p,
        inquiries: 0,
        shortlisted: 0,
        visits: 0,
        views: 0,
        dropped: 0,
        drop_feedback: [],
      })),
    });
    expect(hasUpdates(quiet)).toBe(false);
  });
});

describe('buildOwnerDigestSummaryLine', () => {
  it('totals across properties and skips zero counters', () => {
    const line = buildOwnerDigestSummaryLine(digest());
    expect(line).toBe(
      '3 new enquiries · 2 buyers shortlisted · 1 site visit scheduled · 24 showcase views'
    );
  });

  it('uses tenant wording for rental listings', () => {
    const line = buildOwnerDigestSummaryLine(
      digest({
        properties: [
          {
            ...digest().properties[0],
            listing_type: 'Rent',
            shortlisted: 2,
          },
        ],
      })
    );
    expect(line).toContain('2 tenants shortlisted');
    expect(line).not.toContain('buyers shortlisted');
  });

  it('uses singular forms', () => {
    const line = buildOwnerDigestSummaryLine(
      digest({
        properties: [
          {
            property_id: 'p1',
            title: 'T',
            inquiries: 1,
            shortlisted: 1,
            visits: 0,
            views: 1,
            dropped: 0,
            drop_feedback: [],
          },
        ],
      })
    );
    expect(line).toBe('1 new enquiry · 1 buyer shortlisted · 1 showcase view');
  });
});

describe('journey drop feedback', () => {
  it('counts a dropped journey as activity and includes its stage and reason', () => {
    const dropped = digest({
      properties: [
        {
          ...digest().properties[0],
          inquiries: 0,
          shortlisted: 0,
          visits: 0,
          views: 0,
          dropped: 1,
          drop_feedback: [{ stage: 'Visited', reason: 'Locality mismatch' }],
        },
      ],
    });
    expect(hasUpdates(dropped)).toBe(true);
    expect(buildOwnerDigestSummaryLine(dropped)).toBe(
      '1 buyer did not proceed after Visited — Locality mismatch'
    );
    expect(buildOwnerDigestMessage(dropped, 'today')).toContain(
      '↳ after Visited: Locality mismatch'
    );
  });
});

describe('buildOwnerDigestMessage', () => {
  it('greets by first name and lists only properties with activity', () => {
    const msg = buildOwnerDigestMessage(digest(), 'this week');
    expect(msg).toContain('Hi Gopi');
    expect(msg).toContain('Premium Commercial Property, Hoodi');
    expect(msg).not.toContain('Vacant Plot, JP Nagar'); // zero activity
    expect(msg).toContain('• 3 new enquiries');
    expect(msg).toContain('• 2 buyers shortlisted');
    expect(msg).toContain('• 1 site visit scheduled');
    expect(msg).toContain('• 24 showcase views');
    expect(msg).toContain('STOP UPDATES');
  });
});

describe('parseOwnerDigestCommand', () => {
  it('matches stop/pause and start/resume phrasings', () => {
    expect(parseOwnerDigestCommand('STOP UPDATES')).toBe('stop');
    expect(parseOwnerDigestCommand('pause updates')).toBe('stop');
    expect(parseOwnerDigestCommand('stop property updates')).toBe('stop');
    expect(parseOwnerDigestCommand('Pause updates')).toBe('stop'); // template quick reply
    expect(parseOwnerDigestCommand('START UPDATES')).toBe('start');
    expect(parseOwnerDigestCommand('resume updates')).toBe('start');
  });

  it('maps the consent Yes/No quick replies to grant/decline', () => {
    expect(parseOwnerDigestCommand('Yes, send me updates')).toBe('start');
    expect(parseOwnerDigestCommand('No, thanks')).toBe('stop');
  });

  it('ignores normal conversation', () => {
    expect(
      parseOwnerDigestCommand('please stop calling about updates')
    ).toBeNull();
    expect(parseOwnerDigestCommand('stop')).toBeNull();
    expect(parseOwnerDigestCommand('any update?')).toBeNull();
    expect(parseOwnerDigestCommand('no')).toBeNull();
    expect(parseOwnerDigestCommand('yes')).toBeNull();
    expect(parseOwnerDigestCommand(null)).toBeNull();
  });
});

describe('buildConsentRequestMessage', () => {
  it('[INB-064] introduces the agent and agency by name before the ask', () => {
    const msg = buildConsentRequestMessage(digest(), {
      agentName: 'Praneeth',
      agencyName: 'Arivartha Realty',
    });
    expect(msg).toMatch(
      /^Hi Gopi, this is Praneeth from Arivartha Realty, and this is my business number\./
    );
    expect(msg).toContain(
      "I'm getting in touch about your listings *Premium Commercial Property, Hoodi* and *Vacant Plot, JP Nagar*. Buyers have been showing interest in them"
    );
    expect(msg).toContain('STOP UPDATES');
  });

  it('introduces whichever of agent or agency is known', () => {
    expect(
      buildConsentRequestMessage(digest(), { agencyName: 'Arivartha Realty' })
    ).toContain('this is Arivartha Realty, and this is my business number');
    expect(
      buildConsentRequestMessage(digest(), { agentName: 'Praneeth' })
    ).toContain('this is Praneeth, and this is my business number');
  });

  it('keeps the plain ask when no sender is known', () => {
    const msg = buildConsentRequestMessage(digest(), {
      agentName: '  ',
      agencyName: null,
    });
    expect(msg).not.toContain('business number');
    expect(msg).toMatch(/^Hi Gopi, buyers have been showing interest/);
  });

  it('greets by first name and asks for consent with the control hint', () => {
    const msg = buildConsentRequestMessage(digest());
    expect(msg).toContain('Hi Gopi');
    expect(msg).toContain(
      'your listings *Premium Commercial Property, Hoodi* and *Vacant Plot, JP Nagar*'
    );
    expect(msg).toContain('Would you like to receive');
    expect(msg).toContain('STOP UPDATES');
  });

  it('uses tenant wording for rental listings', () => {
    const rental = digest({
      properties: digest().properties.map((property) => ({
        ...property,
        listing_type: 'Rent',
      })),
    });
    const msg = buildConsentRequestMessage(rental);
    expect(msg).toContain('prospective tenants have been showing interest');
    expect(msg).toContain('fresh tenant activity');
    expect(msg).not.toContain('fresh buyer activity');
  });

  it('names the property for one listing', () => {
    const single = digest({ properties: [digest().properties[0]] });
    expect(buildConsentRequestMessage(single)).toContain(
      'your listing *Premium Commercial Property, Hoodi*'
    );
  });

  it('falls back to a count for more than two listings', () => {
    const many = digest({
      properties: [
        digest().properties[0],
        digest().properties[1],
        {
          ...digest().properties[0],
          property_id: 'p3',
          title: 'Farm Land, Kanakapura',
        },
      ],
    });
    expect(buildConsentRequestMessage(many)).toContain('your 3 listings');
  });
});

describe('CONSENT_BUTTONS', () => {
  it('button titles stay within the 20-char interactive limit and round-trip through the parser', () => {
    for (const btn of CONSENT_BUTTONS) {
      expect(btn.title.length).toBeLessThanOrEqual(20);
      expect(parseOwnerDigestCommand(btn.title)).not.toBeNull();
    }
  });
});

type Row = Record<string, unknown>;

/** Applies the PostgREST filters the query builder is handed, so the
 *  test exercises the real operands rather than asserting a call shape. */
function tableStub(rows: Row[]) {
  const filters: Array<(r: Row) => boolean> = [];
  const builder = {
    select: () => builder,
    limit: () => builder,
    gte: () => builder,
    lt: () => builder,
    eq: (col: string, val: unknown) => {
      filters.push((r) => r[col] === val);
      return builder;
    },
    neq: (col: string, val: unknown) => {
      filters.push((r) => r[col] !== val);
      return builder;
    },
    in: (col: string, vals: unknown[]) => {
      filters.push((r) => vals.includes(r[col]));
      return builder;
    },
    not: (col: string, op: string, operand: unknown) => {
      if (op === 'is')
        filters.push((r) => r[col] !== null && r[col] !== undefined);
      else {
        const allowed = String(operand)
          .slice(1, -1)
          .split(',')
          .map((v) => v.replace(/^"|"$/g, ''));
        filters.push((r) => !allowed.includes(r[col] as string));
      }
      return builder;
    },
    then: (resolve: (res: { data: Row[] }) => unknown) =>
      resolve({ data: rows.filter((r) => filters.every((f) => f(r))) }),
  };
  return builder;
}

describe('gatherOwnerDigests', () => {
  const period = digestPeriod('daily', MONDAY);

  const run = (properties: Row[], tableRows: Record<string, Row[]> = {}) =>
    gatherOwnerDigests(
      {
        from: (table: string) =>
          tableStub(
            table === 'properties' ? properties : (tableRows[table] ?? [])
          ),
      } as never,
      'acc1',
      period
    );

  const listing = (id: string, status: string): Row => ({
    id,
    title: `${status} listing`,
    owner_contact_id: 'c1',
    status,
    listing_source: 'owner',
    account_id: 'acc1',
  });

  it('leaves listings that are off the market out of the digest', async () => {
    const [owner] = await run([
      listing('p1', 'Available'),
      listing('p2', 'Under Contract'),
      listing('p3', 'Sold'),
      listing('p4', 'Off Market'),
      listing('p5', 'Archived'),
    ]);
    expect(owner.properties.map((p) => p.property_id)).toEqual(['p1', 'p2']);
  });

  it('drops an owner entirely once their only listing is sold', async () => {
    // The consent request is what the owner sees first, so an owner with
    // nothing live must not reach the sender at all.
    expect(await run([listing('p1', 'Sold')])).toEqual([]);
  });

  it('adds dropped journey feedback without identifying the buyer', async () => {
    const [owner] = await run([listing('p1', 'Available')], {
      journey_items: [
        {
          account_id: 'acc1',
          property_id: 'p1',
          contact_id: 'buyer1',
          status: 'dropped',
          dropped_at: period.startIso,
          drop_reason: 'Locality mismatch',
          stage: { name: 'Visited' },
          contact: { name: 'Samprith' },
        },
      ],
    });
    expect(owner.properties[0]).toMatchObject({
      dropped: 1,
      drop_feedback: [{ stage: 'Visited', reason: 'Locality mismatch' }],
    });
  });

  it('redacts the prospect name from a recorded drop reason', async () => {
    const [owner] = await run([listing('p1', 'Available')], {
      journey_items: [
        {
          account_id: 'acc1',
          property_id: 'p1',
          contact_id: 'buyer1',
          status: 'dropped',
          dropped_at: period.startIso,
          drop_reason: 'Samprith preferred another locality',
          stage: { name: 'Visited' },
          contact: { name: 'Samprith' },
        },
      ],
    });
    expect(owner.properties[0].drop_feedback[0].reason).toBe(
      'the prospect preferred another locality'
    );
  });
});

describe('[CNV-007] isBareOptOut', () => {
  it('reads a one-word opt-out as one', () => {
    for (const text of ['STOP', 'stop', 'Stop.', 'Unsubscribe', 'stop all']) {
      expect(isBareOptOut(text), text).toBe(true);
    }
  });

  it('never reads a sentence as an opt-out', () => {
    for (const text of [
      'stop calling me',
      'please stop',
      'bus stop near the plot?',
      '',
      null,
    ]) {
      expect(isBareOptOut(text), String(text)).toBe(false);
    }
  });
});

describe('[CNV-007] periodAfterCoverage', () => {
  const NOW = new Date('2026-10-14T04:45:26.302Z');
  const period = digestPeriod('daily', NOW);

  it('starts where the last digest that went out stopped, so nothing is counted twice', () => {
    const narrowed = periodAfterCoverage(period, '2026-10-13 06:57:41.829+00');
    expect(narrowed.startIso).toBe('2026-10-13T06:57:41.829Z');
    expect(narrowed.endIso).toBe(period.endIso);
    expect(narrowed.label).toBe(period.label);
  });

  it('keeps the full period when the last digest ended before it', () => {
    expect(periodAfterCoverage(period, '2026-10-12T04:45:00Z')).toEqual(period);
    expect(periodAfterCoverage(period, null)).toEqual(period);
  });

  it('never starts after the period ends', () => {
    const narrowed = periodAfterCoverage(period, '2026-10-15T00:00:00Z');
    expect(narrowed.startIso).toBe(period.endIso);
  });
});

describe('[CNV-007] per-recipient digest coverage', () => {
  const NOW = new Date('2026-10-14T04:45:26.302Z');
  const period = digestPeriod('daily', NOW);

  it("narrows only a recipient whose own last digest overlaps today's window", async () => {
    const regather = vi.fn(async (own: { startIso: string }, ids: string[]) =>
      ids.map((id) => ({ contactId: id, startIso: own.startIso }))
    );
    const out = await narrowToCoverage(
      [
        { contactId: 'raghavendra', startIso: period.startIso },
        { contactId: 'beyond-cap', startIso: period.startIso },
      ],
      new Map([['raghavendra', '2026-10-13 06:57:41.829+00']]),
      period,
      regather
    );
    expect(regather).toHaveBeenCalledTimes(1);
    expect(out).toEqual([
      { contactId: 'raghavendra', startIso: '2026-10-13T06:57:41.829Z' },
      { contactId: 'beyond-cap', startIso: period.startIso },
    ]);
  });

  it('re-gathers everyone a late run covered in one pass, in their original order', async () => {
    const lateRunEnd = '2026-10-13 06:57:41.829+00';
    const regather = vi.fn(async (own: { startIso: string }, ids: string[]) =>
      ids.map((id) => ({ contactId: id, startIso: own.startIso }))
    );
    const out = await narrowToCoverage(
      [
        { contactId: 'a1', startIso: period.startIso },
        { contactId: 'a2', startIso: period.startIso },
        { contactId: 'a3', startIso: period.startIso },
      ],
      new Map([
        ['a1', lateRunEnd],
        ['a3', lateRunEnd],
      ]),
      period,
      regather
    );
    expect(regather).toHaveBeenCalledTimes(1);
    expect(regather.mock.calls[0][1]).toEqual(['a1', 'a3']);
    expect(out.map((d) => d.contactId)).toEqual(['a1', 'a2', 'a3']);
  });

  it('drops a recipient with nothing left after their own coverage', async () => {
    const out = await narrowToCoverage(
      [{ contactId: 'c1' }],
      new Map([['c1', '2026-10-13T06:57:41Z']]),
      period,
      async () => []
    );
    expect(out).toEqual([]);
  });

  it("reads each recipient's latest delivered digest from earlier days only", async () => {
    const calls: [string, unknown[]][] = [];
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'gt', 'lt']) {
      chain[m] = (...args: unknown[]) => {
        calls.push([m, args]);
        return chain;
      };
    }
    (chain as { then: unknown }).then = (resolve: (v: unknown) => unknown) =>
      resolve({
        data: [
          { agent_contact_id: 'a1', period_end: '2026-10-13T05:00:00Z' },
          { agent_contact_id: 'a1', period_end: '2026-10-13T06:57:41Z' },
          { agent_contact_id: 'a2', period_end: '2026-10-13T04:50:00Z' },
        ],
      });
    const db = { from: () => chain } as never;

    const coverage = await digestCoverageByRecipient(
      db,
      { table: 'agent_inventory_digest_log', recipient: 'agent_contact_id' },
      'acc-1',
      period
    );

    expect(Object.fromEntries(coverage)).toEqual({
      a1: '2026-10-13T06:57:41Z',
      a2: '2026-10-13T04:50:00Z',
    });
    expect(calls).toContainEqual(['in', ['channel', ['freeform', 'template']]]);
    expect(calls).toContainEqual(['gt', ['period_end', period.startIso]]);
    expect(calls).toContainEqual(['lt', ['digest_date', period.digestDate]]);
  });

  it("aborts rather than send the full window when coverage can't be read", async () => {
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'gt', 'lt']) chain[m] = () => chain;
    (chain as { then: unknown }).then = (resolve: (v: unknown) => unknown) =>
      resolve({ data: null, error: { message: 'statement timeout' } });
    const db = { from: () => chain } as never;

    await expect(
      digestCoverageByRecipient(
        db,
        { table: 'owner_digest_log', recipient: 'owner_contact_id' },
        'acc-1',
        period
      )
    ).rejects.toThrow('statement timeout');
  });
});

describe('chooseOwnerConsentTemplate', () => {
  const template = (name: string, category: string) =>
    ({
      id: name,
      name,
      category,
      body_text: 'x',
      status: 'APPROVED',
    }) as unknown as MessageTemplate;
  const intro = template('owner_digest_intro_consent', 'UTILITY');
  const plain = template('owner_digest_consent', 'UTILITY');
  const sender = { agentName: 'Praneeth', agencyName: 'Arivartha Realty' };

  it('[INB-064] sends the introduction when it is Utility and both names are known', () => {
    expect(
      chooseOwnerConsentTemplate({
        introConsentTemplates: [intro],
        consentTemplate: plain,
        ownerName: 'Tarun Meridian',
        propertyTitles: ['3 BHK Flat for Sale in Prestige Meridian Park'],
        sender,
      })
    ).toEqual({
      template: intro,
      params: [
        'Tarun',
        'Praneeth',
        'Arivartha Realty',
        'your listing "3 BHK Flat for Sale in Prestige Meridian Park"',
      ],
    });
  });

  it('[INB-064] falls back to the plain ask when the introduction is Marketing', () => {
    const pick = chooseOwnerConsentTemplate({
      introConsentTemplates: [
        template('owner_digest_intro_consent', 'MARKETING'),
      ],
      consentTemplate: plain,
      ownerName: 'Tarun',
      propertyTitles: ['A'],
      sender,
    });
    expect(pick?.template).toBe(plain);
    expect(pick?.params).toEqual(['Tarun', 'your listing "A"']);
  });

  it('[INB-064] falls back to the plain ask when a name is missing', () => {
    expect(
      chooseOwnerConsentTemplate({
        introConsentTemplates: [intro],
        consentTemplate: plain,
        ownerName: 'Tarun',
        propertyTitles: ['A'],
        sender: { agencyName: 'Arivartha Realty' },
      })?.template
    ).toBe(plain);
  });

  it('[INB-064] keeps the plain ask when it matches the owner language and the introduction does not', () => {
    const telugu = { ...plain, language: 'te' } as MessageTemplate;
    expect(
      chooseOwnerConsentTemplate({
        introConsentTemplates: [
          { ...intro, language: 'en_US' } as MessageTemplate,
        ],
        consentTemplate: telugu,
        ownerName: 'Tarun',
        propertyTitles: ['A'],
        sender,
      })?.template
    ).toBe(telugu);
  });

  it('[INB-064] prefers the retried Utility introduction over a Marketing one', () => {
    const retry = template('owner_listing_update_consent', 'UTILITY');
    const marketing = template('owner_digest_intro_consent', 'Marketing');
    expect(
      chooseOwnerConsentTemplate({
        introConsentTemplates: [retry, marketing],
        consentTemplate: plain,
        ownerName: 'Tarun',
        propertyTitles: ['A'],
        sender,
      })?.template
    ).toBe(retry);
    expect(
      chooseOwnerConsentTemplate({
        introConsentTemplates: [
          template('owner_listing_update_consent', 'MARKETING'),
          marketing,
        ],
        consentTemplate: plain,
        ownerName: 'Tarun',
        propertyTitles: ['A'],
        sender,
      })?.template
    ).toBe(plain);
  });

  it('[INB-064] introduces the sender inside the approved Utility template when no introduction template is Utility', () => {
    const approved = {
      ...plain,
      language: 'en_US',
      body_text: buildOwnerDigestConsentTemplatePayload().body_text,
    } as MessageTemplate;
    const pick = chooseOwnerConsentTemplate({
      introConsentTemplates: [
        template('owner_listing_update_consent', 'Marketing'),
        template('owner_digest_intro_consent', 'Marketing'),
      ],
      consentTemplate: approved,
      ownerName: 'Tarun Meridian',
      propertyTitles: ['3 BHK Flat for Sale in Prestige Meridian Park'],
      sender: { agentName: 'Praneeth', agencyName: 'Aryavarta Ventures' },
    });
    expect(pick?.template).toBe(approved);
    expect(pick?.params).toEqual([
      'Tarun, this is Praneeth from Aryavarta Ventures',
      'your listing "3 BHK Flat for Sale in Prestige Meridian Park"',
    ]);
    expect(
      approved.body_text
        .replace('{{1}}', pick!.params[0])
        .replace('{{2}}', pick!.params[1])
        .split('\n')[0]
    ).toBe(
      'Hi Tarun, this is Praneeth from Aryavarta Ventures, there has been interest in your listing "3 BHK Flat for Sale in Prestige Meridian Park".'
    );
  });

  it('[INB-064] keeps the plain name in a translated or reworded consent template', () => {
    const body = buildOwnerDigestConsentTemplatePayload().body_text;
    for (const other of [
      { ...plain, language: 'te', body_text: body },
      { ...plain, language: 'en_US', body_text: 'Hello {{1}}, about {{2}}.' },
    ] as MessageTemplate[]) {
      expect(
        chooseOwnerConsentTemplate({
          introConsentTemplates: [],
          consentTemplate: other,
          ownerName: 'Tarun',
          propertyTitles: ['A'],
          sender,
        })?.params[0]
      ).toBe('Tarun');
    }
  });

  it('[INB-064] has nothing to send without an approved template', () => {
    expect(
      chooseOwnerConsentTemplate({
        introConsentTemplates: [null],
        consentTemplate: null,
        ownerName: 'Tarun',
        propertyTitles: ['A'],
        sender,
      })
    ).toBeNull();
  });
});
