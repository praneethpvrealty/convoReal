import { describe, it, expect } from 'vitest';
import { inboundChainSource } from '@/lib/whatsapp/inbound/chain/test-source';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Property } from '@/types';

import {
  parseFollowUpReply,
  buildFollowUpActionButtons,
  buildFollowUpCardBody,
  buildFollowUpCheckinText,
  buildClosedWindowFollowUpTemplateSend,
  gatherFollowUpLeads,
  buildColdConfirmation,
  pickClosedWindowFollowUpTemplate,
  FOLLOWUP_CHECKIN_PREFIX,
  FOLLOWUP_CONSIDERING_PREFIX,
  FOLLOWUP_SNOOZE_PREFIX,
  FOLLOWUP_COLD_PREFIX,
  FOLLOWUP_NO_LISTING,
  FOLLOWUP_MAX_PER_RUN,
  readCheckinHold,
  buildCheckinHoldMessage,
  readLeadClosedListing,
  buildLeadClosedMessage,
} from './follow-up-nudges';

// A ₹5-10 Cr lead said "we can talk whenever" and went six days
// unanswered, because the only watchdog was a panel nobody had to
// open. These pin the card that replaces it — and that the radar can
// never become the spam that would get it muted.

const CONTACT_ID = '0c90e85c-b699-45d3-b42b-772ad1357d14';
const PROPERTY_ID = '1606a415-0ce2-4495-86fc-96024db0de78';

describe('parseFollowUpReply', () => {
  it('round-trips the contact id out of each button', () => {
    expect(
      parseFollowUpReply(`${FOLLOWUP_CHECKIN_PREFIX}${CONTACT_ID}`)
    ).toEqual({ action: 'checkin', contactId: CONTACT_ID });
    expect(
      parseFollowUpReply(`${FOLLOWUP_SNOOZE_PREFIX}${CONTACT_ID}`)?.action
    ).toBe('snooze');
    expect(
      parseFollowUpReply(`${FOLLOWUP_CONSIDERING_PREFIX}${CONTACT_ID}`)?.action
    ).toBe('considering');
    expect(
      parseFollowUpReply(`${FOLLOWUP_COLD_PREFIX}${CONTACT_ID}`)?.action
    ).toBe('cold');
  });

  it('[INB-021] leaves an older card without a listing unresolved', () => {
    expect(parseFollowUpReply(`${FOLLOWUP_COLD_PREFIX}${CONTACT_ID}`)).toEqual({
      action: 'cold',
      contactId: CONTACT_ID,
    });
    const source = readFileSync(
      join(process.cwd(), 'src/lib/contacts/follow-up-nudges.ts'),
      'utf8'
    );
    expect(source).toContain('if (action.propertyId === undefined) {');
    expect(source).not.toContain(
      'action.propertyId ?? lead.last_inquired_property_id'
    );
  });

  it('carries the carded listing on a Mark cold tap', () => {
    expect(
      parseFollowUpReply(`${FOLLOWUP_COLD_PREFIX}${CONTACT_ID}:${PROPERTY_ID}`)
    ).toEqual({
      action: 'cold',
      contactId: CONTACT_ID,
      propertyId: PROPERTY_ID,
    });
  });

  it('ignores every other button in the inbox', () => {
    for (const id of [
      'enq_approve:a:b',
      'share_property_yes:abc',
      '',
      null,
      undefined,
    ]) {
      expect(parseFollowUpReply(id), String(id)).toBeNull();
    }
  });

  it('refuses a bare prefix rather than guessing a contact', () => {
    expect(parseFollowUpReply(FOLLOWUP_CHECKIN_PREFIX)).toBeNull();
  });
});

describe('buildFollowUpCardBody', () => {
  const lead = {
    contactId: CONTACT_ID,
    name: 'Hari',
    phone: '+919945233018',
    assignedAgentUserId: null,
    daysSilent: 6,
    propertyTitle: '2400 Sqft Commercial Plot on 100 feet JP Nagar 4th Phase.',
  };

  it('names the lead, the listing and the silence', () => {
    const body = buildFollowUpCardBody(lead);
    expect(body).toContain('Follow-up due');
    expect(body).toContain('Hari · +919945233018');
    expect(body).toContain('2400 Sqft Commercial Plot');
    expect(body).toContain('quiet for 6 days');
  });

  it('survives a lead with no name and no listing', () => {
    const body = buildFollowUpCardBody({
      ...lead,
      name: null,
      propertyTitle: null,
      daysSilent: 1,
    });
    expect(body).toContain('+919945233018');
    expect(body).toContain('quiet for 1 day.');
    expect(body).not.toContain('undefined');
    expect(body).not.toContain('null');
  });
});

describe('buildFollowUpActionButtons', () => {
  it('offers three dispositions as reply buttons on the card itself', () => {
    const buttons = buildFollowUpActionButtons({
      contactId: CONTACT_ID,
      name: 'Hari',
      phone: '+919945233018',
      assignedAgentUserId: null,
      daysSilent: 6,
      propertyTitle: 'JP Nagar Plot',
    });
    expect(buttons[0].id).toBe(
      `${FOLLOWUP_CHECKIN_PREFIX}${CONTACT_ID}:${FOLLOWUP_NO_LISTING}`
    );
    expect(buttons.map((button) => button.title)).toEqual([
      '💬 Check in',
      '🤔 Still considering',
      '❄️ Mark cold',
    ]);
    expect(buttons[1].id).toBe(
      `${FOLLOWUP_CONSIDERING_PREFIX}${CONTACT_ID}:${FOLLOWUP_NO_LISTING}`
    );
    expect(buttons.some((b) => b.id.startsWith(FOLLOWUP_SNOOZE_PREFIX))).toBe(
      false
    );
    for (const button of buttons) {
      expect(button.title.length).toBeLessThanOrEqual(20);
    }
  });
});

describe('[INB-021] Mark cold is scoped to the carded listing', () => {
  const lead = {
    contactId: CONTACT_ID,
    name: 'Rohit',
    phone: '+919900003357',
    assignedAgentUserId: null,
    daysSilent: 2,
    propertyTitle: '60x90 Commercial Plot in JP Nagar, 5th Phase',
  };

  it('names the listing in the cold row id', () => {
    const cold = buildFollowUpActionButtons({
      ...lead,
      propertyId: PROPERTY_ID,
    })[2];
    expect(cold.id).toBe(`${FOLLOWUP_COLD_PREFIX}${CONTACT_ID}:${PROPERTY_ID}`);
    expect(cold.id.length).toBeLessThanOrEqual(200);
  });

  it('offers no Mark cold on a card whose listing could not be named', () => {
    const rows = buildFollowUpActionButtons({
      ...lead,
      propertyId: PROPERTY_ID,
      propertyTitle: null,
    });
    expect(rows).toHaveLength(2);
    expect(rows.some((r) => r.id.startsWith(FOLLOWUP_COLD_PREFIX))).toBe(false);
  });

  it('falls back to a lead-wide cold when the card names no listing', () => {
    const cold = buildFollowUpActionButtons(lead)[2];
    expect(cold.id).toBe(
      `${FOLLOWUP_COLD_PREFIX}${CONTACT_ID}:${FOLLOWUP_NO_LISTING}`
    );
    expect(parseFollowUpReply(cold.id)).toEqual({
      action: 'cold',
      contactId: CONTACT_ID,
      propertyId: null,
    });
  });

  it('[INB-021] tells the agent which enquiries are still tracked, in one line', () => {
    const text = buildColdConfirmation('Rohit', {
      scope: 'property',
      property: { id: 'p-1', title: 'JP Nagar Plot', property_code: 'JP-7' },
      stillOpen: [
        { id: 'p-2', title: 'Yelahanka House', property_code: 'YH-1' },
      ],
    });
    expect(text).toBe(
      '❄️ JP-7 closed for Rohit. Still hot via Yelahanka House (YH-1).'
    );
    expect(text).not.toContain('JP Nagar Plot');
  });

  it('[INB-021] names the closed listing by title when it has no code', () => {
    const text = buildColdConfirmation('Rohit', {
      scope: 'property',
      property: { id: 'p-1', title: 'JP Nagar Plot', property_code: null },
      stillOpen: [{ id: 'p-2', title: 'Yelahanka House', property_code: null }],
    });
    expect(text).toBe(
      '❄️ JP Nagar Plot closed for Rohit. Still hot via Yelahanka House.'
    );
  });

  it('[INB-021] names at most three still-open enquiries and counts the rest', () => {
    const text = buildColdConfirmation('Rohit', {
      scope: 'property',
      property: { id: 'p-1', title: 'JP Nagar Plot', property_code: 'JP-7' },
      stillOpen: [
        { id: 'p-2', title: 'A', property_code: null },
        { id: 'p-3', title: 'B', property_code: null },
        { id: 'p-4', title: 'C', property_code: null },
        { id: 'p-5', title: 'D', property_code: null },
        { id: 'p-6', title: 'E', property_code: null },
      ],
    });
    expect(text).toBe(
      '❄️ JP-7 closed for Rohit. Still hot via A, B, C and 2 more.'
    );
    expect(text.split('\n')).toHaveLength(1);
  });

  it('refuses rather than guessing when the carded listing is gone', () => {
    const text = buildColdConfirmation('Rohit', { scope: 'unresolved' });
    expect(text).toContain('Rohit was not marked cold');
  });

  it('[INB-021] says a close that did not finish may be partial', () => {
    const text = buildColdConfirmation('Rohit', {
      scope: 'incomplete',
      property: { id: 'p1', title: 'JP Nagar Plot', property_code: null },
    });
    expect(text).toContain('Rohit was not marked cold');
    expect(text).toContain('JP Nagar Plot did not finish');
    expect(text).toContain('part of the party');
  });

  it('[INB-021] says a cold update that did not go through changed nothing', () => {
    const text = buildColdConfirmation('Rohit', {
      scope: 'incomplete',
      property: null,
    });
    expect(text).toContain('Rohit was not marked cold');
    expect(text).toContain('did not go through');
  });

  it('[INB-021] says the listing closed when only the move to the next enquiry failed', () => {
    const text = buildColdConfirmation('Rohit', {
      scope: 'unmoved',
      property: { id: 'p1', title: 'JP Nagar Plot', property_code: null },
      next: { id: 'p2', title: 'Yelahanka House', property_code: null },
    });
    expect(text).toContain('Closed JP Nagar Plot for Rohit');
    expect(text).toContain('could not be moved onto Yelahanka House');
    expect(text).not.toContain('did not finish');
  });

  it('says so when the listing was the last open enquiry', () => {
    const text = buildColdConfirmation('Rohit', {
      scope: 'lead',
      property: { id: 'p-1', title: 'JP Nagar Plot', property_code: null },
    });
    expect(text).toContain('only open enquiry');
    expect(text).toContain('leave them alone');
  });
});

describe('buildFollowUpCheckinText', () => {
  it('asks where the lead stands, by name and listing', () => {
    const text = buildFollowUpCheckinText('Hari Killi', '2400 Sqft Plot');
    expect(text).toContain('Hi Hari!');
    expect(text).toContain('*2400 Sqft Plot*');
    expect(text).toMatch(/where do you stand/i);
  });

  it('never greets a placeholder name as a person', () => {
    const text = buildFollowUpCheckinText('Housing Lead', null);
    expect(text).toContain('Hi!');
    expect(text).toContain('your property search');
  });
});

describe('closed-window follow-up template', () => {
  const journey = {
    name: 'enquiry_checkin_notice',
    language: 'en_US',
    status: 'APPROVED',
    category: 'Utility',
    body_text: 'Hi {{1}} about {{3}}',
  };
  const requirementReview = {
    name: 'property_requirement_review',
    language: 'en_US',
    status: 'APPROVED',
    category: 'Utility',
    body_text: 'Hi {{1}} from {{2}}',
  };

  it('uses the listing-specific template and its URL only when a listing exists', () => {
    const choice = pickClosedWindowFollowUpTemplate(
      [journey, requirementReview],
      true
    );
    expect(choice?.kind).toBe('journey_checkin');
    const send = buildClosedWindowFollowUpTemplateSend(choice!, {
      contactName: 'Santhosh Otageri',
      accountName: 'Aryavarta Ventures',
      contactId: CONTACT_ID,
      property: {
        id: 'property-1',
        property_code: 'PROP-1',
        title: 'Devanahalli Plot',
      } as Property,
    });
    expect(send.templateName).toBe('enquiry_checkin_notice');
    expect(send.messageParams.buttonParams).toEqual({
      2: `?property_id=PROP-1&v=${CONTACT_ID}`,
    });
  });

  it('uses the approved property-free Utility template when no listing can fill the URL button', () => {
    const choice = pickClosedWindowFollowUpTemplate(
      [journey, requirementReview],
      false
    );
    expect(choice?.kind).toBe('requirement_review');
    const send = buildClosedWindowFollowUpTemplateSend(choice!, {
      contactName: 'Santhosh Otageri',
      accountName: 'Aryavarta Ventures',
      contactId: CONTACT_ID,
      property: null,
    });
    expect(send.templateName).toBe('property_requirement_review');
    expect(send.templateParams).toEqual(['Santhosh', 'Aryavarta Ventures']);
    expect(send.messageParams.buttonParams).toBeUndefined();
  });

  it('never claims a listing is unavailable when its check-in template is missing', () => {
    const unavailableNotice = {
      name: 'enquiry_status_notice',
      language: 'en_US',
      status: 'APPROVED',
      category: 'Utility',
      body_text: 'The listing is no longer available.',
    };
    expect(
      pickClosedWindowFollowUpTemplate(
        [requirementReview, unavailableNotice],
        true
      )
    ).toBeNull();
  });

  it('never falls through to a pending or Marketing template outside the customer window', () => {
    expect(
      pickClosedWindowFollowUpTemplate(
        [
          { ...journey, status: 'PENDING' },
          { ...requirementReview, category: 'Marketing' },
        ],
        true
      )
    ).toBeNull();
  });
});

describe('gatherFollowUpLeads', () => {
  const NOW = new Date('2026-08-14T04:15:00Z');
  const daysAgo = (n: number) =>
    new Date(NOW.getTime() - n * 24 * 3_600_000).toISOString();

  type Tables = {
    contacts: Record<string, unknown>[];
    follow_up_nudges: Record<string, unknown>[];
    properties: Record<string, unknown>[];
    journey_stages?: Record<string, unknown>[];
    journey_items?: Record<string, unknown>[];
    contact_parties?: Record<string, unknown>[];
    contact_party_members?: Record<string, unknown>[];
    closed_listing?: Record<string, unknown>[];
    unanswered?: Record<string, unknown>[];
    rpcError?: string;
    rpcArgs?: Record<string, Record<string, unknown>>;
  };

  /** Filters are pass-through except the fields exercised by these
   *  tests: contact ids for party lookups and buyer classifications for
   *  the reminder audience. */
  function db(tables: Tables) {
    return {
      from: (table: Exclude<keyof Tables, 'rpcError' | 'rpcArgs'>) => {
        let rows = tables[table] ?? [];
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: () => chain,
          in: (column: string, value: unknown[]) => {
            if (column === 'id') {
              rows = rows.filter((r) => value.includes(r.id));
            } else if (column === 'classification') {
              rows = rows.filter((r) => value.includes(r.classification));
            }
            return chain;
          },
          not: (column: string, operator: string, value: unknown) => {
            if (operator === 'is' && value === null) {
              rows = rows.filter(
                (r) => r[column] !== null && r[column] !== undefined
              );
            }
            return chain;
          },
        };
        (chain as { then: unknown }).then = (
          resolve: (v: { data: unknown }) => void
        ) => resolve({ data: rows });
        return chain;
      },
      rpc: async (name: string, args: Record<string, unknown>) =>
        ((tables.rpcArgs ??= {})[name] = args) && tables.rpcError === name
          ? { data: null, error: { message: 'statement timeout' } }
          : name === 'followup_unanswered_checkins'
            ? { data: tables.unanswered ?? [], error: null }
            : name === 'followup_closed_listing_contacts'
              ? { data: tables.closed_listing ?? [], error: null }
              : { data: null, error: null },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
  }

  const contact = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    name: `Lead ${id}`,
    phone: `+9199${id.padStart(8, '0')}`,
    last_contacted_at: daysAgo(6),
    created_at: daysAgo(30),
    assigned_agent_id: null,
    last_inquired_property_id: null,
    classification: 'Buyer',
    ...over,
  });

  it('surfaces a quiet lead with its listing title', async () => {
    const leads = await gatherFollowUpLeads(
      db({
        contacts: [contact('1', { last_inquired_property_id: 'p-1' })],
        follow_up_nudges: [],
        properties: [{ id: 'p-1', title: 'JP Nagar Plot' }],
      }),
      'acct-1',
      NOW
    );
    expect(leads).toHaveLength(1);
    expect(leads[0].daysSilent).toBe(6);
    expect(leads[0].propertyTitle).toBe('JP Nagar Plot');
    expect(leads[0].propertyId).toBe('p-1');
  });

  it('[CNV-007] never cards a lead on a listing they closed themselves', async () => {
    const leads = await gatherFollowUpLeads(
      db({
        contacts: [
          contact('1', { last_inquired_property_id: 'p-1' }),
          contact('2', { last_inquired_property_id: 'p-2' }),
        ],
        follow_up_nudges: [],
        properties: [
          { id: 'p-1', title: 'BTM Layout Plot' },
          { id: 'p-2', title: 'JP Nagar Plot' },
        ],
        closed_listing: [{ contact_id: '1' }],
      }),
      'acct-1',
      NOW
    );
    expect(leads.map((l) => l.contactId)).toEqual(['2']);
  });

  it('[CNV-007] stops carding a lead once three check-ins went unanswered', async () => {
    const leads = await gatherFollowUpLeads(
      db({
        contacts: [contact('1'), contact('2'), contact('3')],
        follow_up_nudges: [],
        properties: [],
        unanswered: [
          { contact_id: '1', unanswered: 3 },
          { contact_id: '2', unanswered: 2 },
        ],
      }),
      'acct-1',
      NOW
    );
    expect(leads.map((l) => l.contactId)).toEqual(['2', '3']);
  });

  it.each(['followup_closed_listing_contacts', 'followup_unanswered_checkins'])(
    '[CNV-007] cards nobody when %s cannot be read, rather than skipping the check',
    async (rpcError) => {
      const leads = await gatherFollowUpLeads(
        db({
          contacts: [contact('1')],
          follow_up_nudges: [],
          properties: [],
          rpcError,
        }),
        'acct-1',
        NOW
      );
      expect(leads).toEqual([]);
    }
  );

  it('holds back snoozed and recently-nudged leads', async () => {
    const leads = await gatherFollowUpLeads(
      db({
        contacts: [contact('1'), contact('2'), contact('3')],
        follow_up_nudges: [
          { contact_id: '1', last_nudged_at: null, snoozed_until: daysAgo(-2) },
          { contact_id: '2', last_nudged_at: daysAgo(2), snoozed_until: null },
          // An elapsed snooze and an old nudge both release the lead.
          {
            contact_id: '3',
            last_nudged_at: daysAgo(10),
            snoozed_until: daysAgo(1),
          },
        ],
        properties: [],
      }),
      'acct-1',
      NOW
    );
    expect(leads.map((l) => l.contactId)).toEqual(['3']);
  });

  it('skips a lead heard from within the silence threshold', async () => {
    const leads = await gatherFollowUpLeads(
      db({
        contacts: [contact('1', { last_contacted_at: daysAgo(1) })],
        follow_up_nudges: [],
        properties: [],
      }),
      'acct-1',
      NOW
    );
    expect(leads).toHaveLength(0);
  });

  it('treats a never-contacted lead as silent since creation', async () => {
    const leads = await gatherFollowUpLeads(
      db({
        contacts: [
          contact('1', { last_contacted_at: null, created_at: daysAgo(4) }),
        ],
        follow_up_nudges: [],
        properties: [],
      }),
      'acct-1',
      NOW
    );
    expect(leads).toHaveLength(1);
    expect(leads[0].daysSilent).toBe(4);
  });

  it('skips a lead with no phone — there is nothing to check in on', async () => {
    const leads = await gatherFollowUpLeads(
      db({
        contacts: [contact('1', { phone: null })],
        follow_up_nudges: [],
        properties: [],
      }),
      'acct-1',
      NOW
    );
    expect(leads).toHaveLength(0);
  });

  it.each(['Owner', 'Seller', 'Agent', 'Developer', 'Others'])(
    'never cards a HOT %s as a buyer follow-up',
    async (classification) => {
      const leads = await gatherFollowUpLeads(
        db({
          contacts: [contact('1', { classification })],
          follow_up_nudges: [],
          properties: [],
        }),
        'acct-1',
        NOW
      );
      expect(leads).toHaveLength(0);
    }
  );

  it('leaves a lead alone once the deal reaches legal', async () => {
    const leads = await gatherFollowUpLeads(
      db({
        contacts: [contact('1'), contact('2')],
        follow_up_nudges: [],
        properties: [],
        journey_stages: [
          {
            id: 's-legal',
            name: 'Token & Legal',
            pipeline_stage_id: 'ps-legal',
          },
        ],
        journey_items: [{ contact_id: '1', stage_id: 's-legal' }],
      }),
      'acct-1',
      NOW
    );
    expect(leads.map((l) => l.contactId)).toEqual(['2']);
  });

  it('spends the run on leads a closing deal would have crowded out', async () => {
    const leads = await gatherFollowUpLeads(
      db({
        contacts: [
          contact('1', { last_contacted_at: daysAgo(28) }),
          contact('2', { last_contacted_at: daysAgo(9) }),
          contact('3', { last_contacted_at: daysAgo(5) }),
          contact('4', { last_contacted_at: daysAgo(3) }),
        ],
        follow_up_nudges: [],
        properties: [],
        journey_stages: [
          {
            id: 's-legal',
            name: 'Token & Legal',
            pipeline_stage_id: 'ps-legal',
          },
        ],
        journey_items: [{ contact_id: '1', stage_id: 's-legal' }],
      }),
      'acct-1',
      NOW
    );
    // The 28-day "silence" is a registration in progress. Dropping it
    // before the cap is what lets the fourth lead onto the card run.
    expect(leads.map((l) => l.contactId)).toEqual(['2', '3', '4']);
  });

  // The live incident: husband and wife, one listing, two cards saying
  // "quiet for 28 days" and "quiet for 19 days".
  describe('people buying together', () => {
    const asParty = (...contactIds: string[]) => ({
      contact_parties: [{ id: 'p-1', name: null, kind: 'household' }],
      contact_party_members: contactIds.map((id, i) => ({
        party_id: 'p-1',
        contact_id: id,
        is_primary: i === 0,
      })),
    });

    it('[JRN-028] holds the deal when the member we would not address closed their enquiry', async () => {
      const tables: Tables = {
        contacts: [
          contact('1', { last_inquired_property_id: 'p-9' }),
          contact('2', { last_inquired_property_id: 'p-9' }),
        ],
        follow_up_nudges: [],
        properties: [{ id: 'p-9', title: 'Adarsh Palm Meadows Villa' }],
        closed_listing: [{ contact_id: '2' }],
        ...asParty('1', '2'),
      };
      const leads = await gatherFollowUpLeads(db(tables), 'acct-1', NOW);
      expect(leads).toEqual([]);
      expect(
        tables.rpcArgs?.followup_closed_listing_contacts?.p_contact_ids
      ).toEqual(['1', '2']);
    });

    it('[JRN-028] asks about every member, not only the quiet ones', async () => {
      const tables: Tables = {
        contacts: [contact('1', { last_contacted_at: daysAgo(6) })],
        follow_up_nudges: [],
        properties: [],
        ...asParty('1', '2'),
      };
      await gatherFollowUpLeads(db(tables), 'acct-1', NOW);
      expect(
        tables.rpcArgs?.followup_closed_listing_contacts?.p_contact_ids
      ).toEqual(['1', '2']);
    });

    it('cards the deal once and names both people', async () => {
      const leads = await gatherFollowUpLeads(
        db({
          contacts: [contact('1'), contact('2')],
          follow_up_nudges: [],
          properties: [],
          ...asParty('1', '2'),
        }),
        'acct-1',
        NOW
      );
      expect(leads).toHaveLength(1);
      expect(leads[0].contactId).toBe('1');
      expect(leads[0].partyName).toBe('Lead 1 & Lead 2');
      expect(leads[0].partyContactIds).toEqual(['1', '2']);
    });

    // The heart of it: silence is per thread, so the wife replying
    // never reset the husband's clock and the deal read as quiet while
    // it was in active contact.
    it('is not quiet when any member has replied recently', async () => {
      const leads = await gatherFollowUpLeads(
        db({
          contacts: [
            contact('1', { last_contacted_at: daysAgo(28) }),
            contact('2', { last_contacted_at: daysAgo(1) }),
          ],
          follow_up_nudges: [],
          properties: [],
          ...asParty('1', '2'),
        }),
        'acct-1',
        NOW
      );
      expect(leads).toHaveLength(0);
    });

    it('counts the silence from the party, not the addressed member', async () => {
      const leads = await gatherFollowUpLeads(
        db({
          contacts: [
            contact('1', { last_contacted_at: daysAgo(28) }),
            contact('2', { last_contacted_at: daysAgo(19) }),
          ],
          follow_up_nudges: [],
          properties: [],
          ...asParty('1', '2'),
        }),
        'acct-1',
        NOW
      );
      expect(leads[0].daysSilent).toBe(19);
    });

    // Snoozing the husband must not leave the wife's card to fire the
    // next morning — that is the duplicate, one day later.
    it('honours a hold placed on any member', async () => {
      const leads = await gatherFollowUpLeads(
        db({
          contacts: [contact('1'), contact('2')],
          follow_up_nudges: [
            {
              contact_id: '2',
              last_nudged_at: null,
              snoozed_until: daysAgo(-2),
            },
          ],
          properties: [],
          ...asParty('1', '2'),
        }),
        'acct-1',
        NOW
      );
      expect(leads).toHaveLength(0);
    });

    // The spouse who replied may be filed COLD, so she never appears in
    // the HOT query the radar starts from — her reply still counts.
    it('counts a reply from a member the radar itself would not card', async () => {
      const leads = await gatherFollowUpLeads(
        db({
          // Only the husband is HOT, so only he is returned by the
          // first query; the wife is fetched by id for her timestamp.
          contacts: [
            contact('1', { last_contacted_at: daysAgo(28) }),
            contact('cold', { last_contacted_at: daysAgo(1) }),
          ],
          follow_up_nudges: [],
          properties: [],
          ...asParty('1', 'cold'),
        }),
        'acct-1',
        NOW
      );
      expect(leads).toHaveLength(0);
    });

    it('addresses the primary member', async () => {
      const leads = await gatherFollowUpLeads(
        db({
          contacts: [contact('1'), contact('2')],
          follow_up_nudges: [],
          properties: [],
          ...asParty('2', '1'),
        }),
        'acct-1',
        NOW
      );
      expect(leads[0].contactId).toBe('2');
    });
  });

  it('caps the run and leads with the longest-silent', async () => {
    const leads = await gatherFollowUpLeads(
      db({
        contacts: [
          contact('1', { last_contacted_at: daysAgo(3) }),
          contact('2', { last_contacted_at: daysAgo(9) }),
          contact('3', { last_contacted_at: daysAgo(5) }),
          contact('4', { last_contacted_at: daysAgo(7) }),
        ],
        follow_up_nudges: [],
        properties: [],
      }),
      'acct-1',
      NOW
    );
    expect(leads).toHaveLength(FOLLOWUP_MAX_PER_RUN);
    expect(leads.map((l) => l.contactId)).toEqual(['2', '4', '3']);
  });
});

// The card only exists if the cron fires and the taps only work if the
// webhook dispatches them before the owner chatbot claims the agent's
// own message — the exact interception the enquiry card hit live.
describe('the radar is wired up', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

  it('the webhook dispatches a radar tap before the owner chatbot', () => {
    const source = inboundChainSource();
    const tap = source.indexOf('const followUpAction = parseFollowUpReply(');
    const ownerChatbot = source.indexOf('processOwnerChatbotMessage(');
    expect(tap).toBeGreaterThan(-1);
    expect(ownerChatbot).toBeGreaterThan(-1);
    expect(tap).toBeLessThan(ownerChatbot);
  });

  it('the webhook records a reply before the enquiry branch can consume it', () => {
    const source = inboundChainSource();
    const heat = source.indexOf('maybeAutoHeatContact({');
    const enquiryBranch = source.indexOf('enquiryIsDeliberate &&\n');
    const heatBlock = source.slice(heat, enquiryBranch);
    expect(heat).toBeGreaterThan(-1);
    expect(enquiryBranch).toBeGreaterThan(-1);
    expect(heat).toBeLessThan(enquiryBranch);
    expect(heatBlock).not.toContain('explicitEnquiry');
    expect(heatBlock).not.toContain("message.type === 'text'");
  });

  // A card is a button that survives in the agent's chat, so the tap
  // can land days after the lead moved to legal. Filtering the cron's
  // query alone would still fire the check-in on that stale tap.
  it('the tap handler re-checks the stage before any action runs', () => {
    const source = read('src/lib/contacts/follow-up-nudges.ts');
    const handler = source.indexOf('export async function handleFollowUpReply');
    const guard = source.indexOf('loadPastEnquiryContacts(admin', handler);
    const coldAction = source.indexOf("if (action.action === 'cold')", handler);
    expect(guard).toBeGreaterThan(-1);
    expect(coldAction).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(coldAction);
  });

  it('the cron is scheduled', () => {
    const vercel = JSON.parse(read('vercel.json')) as {
      crons: Array<{ path: string }>;
    };
    expect(
      vercel.crons.some((c) => c.path === '/api/cron/follow-up-nudges')
    ).toBe(true);
  });
});

describe('[JRN-024] a Check in tap is re-checked before anything is sent', () => {
  const NOW = new Date('2026-10-22T02:03:00Z');
  const dbWithLastAgent = (createdAt: string | null, failed = false) => {
    const builder: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'order', 'limit'])
      builder[m] = () => builder;
    builder.maybeSingle = async () => ({
      data: createdAt ? { created_at: createdAt } : null,
      error: failed ? { message: 'timeout' } : null,
    });
    return { from: () => builder } as never;
  };

  it('holds the check-in when the listing is no longer Available', async () => {
    const hold = await readCheckinHold(dbWithLastAgent(null), {
      conversationId: 'conv-1',
      property: { title: 'Vijaya Bank Layout plot', status: 'Sold' },
      now: NOW,
    });
    expect(hold).toEqual({
      reason: 'listing_unavailable',
      title: 'Vijaya Bank Layout plot',
      status: 'Sold',
    });
    expect(buildCheckinHoldMessage('Ramanathan', hold!)).toBe(
      '🛑 Nothing was sent — *Vijaya Bank Layout plot* is marked Sold, so a check-in would tell Ramanathan their enquiry on it is still open. Tap Mark cold to close it instead.'
    );
  });

  it('holds the check-in when the team messaged the lead in the last two days', async () => {
    const hold = await readCheckinHold(
      dbWithLastAgent('2026-10-21T11:39:00Z'),
      {
        conversationId: 'conv-1',
        property: { title: 'Vijaya Bank Layout plot', status: 'Available' },
        now: NOW,
      }
    );
    expect(hold).toEqual({ reason: 'agent_spoke', hoursAgo: 14 });
    expect(buildCheckinHoldMessage('Ramanathan', hold!)).toContain(
      'messaged by your team or the bot 14 hours ago'
    );
  });

  it('holds the check-in when the thread cannot be read', async () => {
    const hold = await readCheckinHold(dbWithLastAgent(null, true), {
      conversationId: 'conv-1',
      property: { title: 'Vijaya Bank Layout plot', status: 'Available' },
      now: NOW,
    });
    expect(hold).toEqual({ reason: 'unverified' });
    expect(buildCheckinHoldMessage('Ramanathan', hold!)).toContain(
      'Nothing was sent'
    );
  });

  it('lets the check-in go when the listing is live and the team has been quiet', async () => {
    expect(
      await readCheckinHold(dbWithLastAgent('2026-10-19T02:00:00Z'), {
        conversationId: 'conv-1',
        property: { title: 'Vijaya Bank Layout plot', status: 'Available' },
        now: NOW,
      })
    ).toBeNull();
    expect(
      await readCheckinHold(dbWithLastAgent(null), {
        conversationId: 'conv-1',
        property: null,
        now: NOW,
      })
    ).toBeNull();
  });

  it('carries the carded listing on the Check in button and checks in about that listing', () => {
    const [checkin] = buildFollowUpActionButtons({
      contactId: CONTACT_ID,
      name: 'Hari',
      phone: '+919945233018',
      assignedAgentUserId: null,
      daysSilent: 6,
      propertyId: PROPERTY_ID,
      propertyTitle: 'JP Nagar Plot',
    });
    expect(parseFollowUpReply(checkin.id)).toEqual({
      action: 'checkin',
      contactId: CONTACT_ID,
      propertyId: PROPERTY_ID,
    });
    const source = readFileSync(
      join(process.cwd(), 'src/lib/contacts/follow-up-nudges.ts'),
      'utf8'
    );
    expect(source).toContain(
      'action.propertyId === undefined\n      ? lead.last_inquired_property_id\n      : action.propertyId'
    );
    expect(source).toContain('if (cardedPropertyId && !property) {');
  });

  it('runs before either the free-form or the template check-in goes out', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/lib/contacts/follow-up-nudges.ts'),
      'utf8'
    );
    const handler = source.slice(
      source.indexOf('export async function handleFollowUpReply')
    );
    const hold = handler.indexOf('readCheckinHold(');
    expect(hold).toBeGreaterThan(0);
    expect(hold).toBeLessThan(handler.indexOf('buildFollowUpCheckinText('));
    expect(hold).toBeLessThan(handler.indexOf('sendCheckinTemplate({'));
  });
});

describe('[JRN-028] a lead who closed their enquiry is not chased', () => {
  const dbWith = (
    feedback: { contact_id: string }[],
    opts: { failed?: boolean; title?: string | null } = {}
  ) => {
    const calls: { table: string; filters: [string, unknown][] }[] = [];
    const from = (table: string) => {
      const call = { table, filters: [] as [string, unknown][] };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = (col: string, val: unknown) => {
        call.filters.push([col, val]);
        return builder;
      };
      builder.in = (col: string, val: unknown) => {
        call.filters.push([col, val]);
        return builder;
      };
      builder.limit = async () => ({
        data: opts.failed ? null : feedback,
        error: opts.failed ? { message: 'timeout' } : null,
      });
      builder.maybeSingle = async () => ({
        data: { title: opts.title ?? null, property_code: 'PROP-1153' },
        error: null,
      });
      return builder;
    };
    return { db: { from } as never, calls };
  };

  it('holds a tap when any member of the party closed the carded listing', async () => {
    const { db, calls } = dbWith([{ contact_id: 'wife' }], {
      title: 'Adarsh Palm Meadows Villa in Whitefield',
    });
    const closed = await readLeadClosedListing(db, {
      accountId: 'acc',
      partyIds: [CONTACT_ID, 'wife'],
      propertyId: PROPERTY_ID,
    });
    expect(closed).toEqual({
      reason: 'closed',
      title: 'Adarsh Palm Meadows Villa in Whitefield',
    });
    expect(calls[0].filters).toEqual(
      expect.arrayContaining([
        ['account_id', 'acc'],
        ['property_id', PROPERTY_ID],
        ['verdict', 'rejected'],
        ['source', 'contact'],
        ['contact_id', [CONTACT_ID, 'wife']],
      ])
    );
    expect(buildLeadClosedMessage('manigandan', closed!)).toBe(
      '🚪 Nothing was sent — manigandan closed their enquiry on *Adarsh Palm Meadows Villa in Whitefield* and was told they would get no further updates on it. No more follow-up reminders will come for it.'
    );
  });

  it('falls back to the property code when the listing has no title', async () => {
    const { db } = dbWith([{ contact_id: CONTACT_ID }]);
    expect(
      await readLeadClosedListing(db, {
        accountId: 'acc',
        partyIds: [CONTACT_ID],
        propertyId: PROPERTY_ID,
      })
    ).toEqual({ reason: 'closed', title: 'PROP-1153' });
  });

  it('lets the tap through when the enquiry is still open or the card named no listing', async () => {
    expect(
      await readLeadClosedListing(dbWith([]).db, {
        accountId: 'acc',
        partyIds: [CONTACT_ID],
        propertyId: PROPERTY_ID,
      })
    ).toBeNull();
    expect(
      await readLeadClosedListing(dbWith([{ contact_id: CONTACT_ID }]).db, {
        accountId: 'acc',
        partyIds: [CONTACT_ID],
        propertyId: null,
      })
    ).toBeNull();
  });

  it('sends nothing when the close cannot be checked', async () => {
    const closed = await readLeadClosedListing(
      dbWith([], { failed: true }).db,
      { accountId: 'acc', partyIds: [CONTACT_ID], propertyId: PROPERTY_ID }
    );
    expect(closed).toEqual({ reason: 'unverified' });
    expect(buildLeadClosedMessage('manigandan', closed!)).toContain(
      'Nothing was sent'
    );
  });

  it('Still considering carries the carded listing, so a close that repoints the lead elsewhere still holds it', () => {
    const [, considering] = buildFollowUpActionButtons({
      contactId: CONTACT_ID,
      name: 'manigandan',
      phone: '+918867503373',
      assignedAgentUserId: null,
      daysSilent: 2,
      propertyId: PROPERTY_ID,
      propertyTitle: 'Adarsh Palm Meadows Villa in Whitefield',
    });
    expect(parseFollowUpReply(considering.id)).toEqual({
      action: 'considering',
      contactId: CONTACT_ID,
      propertyId: PROPERTY_ID,
    });
    const source = readFileSync(
      join(process.cwd(), 'src/lib/contacts/follow-up-nudges.ts'),
      'utf8'
    );
    const handler = source.slice(
      source.indexOf('export async function handleFollowUpReply')
    );
    const guard = handler.slice(
      handler.indexOf("if (action.action !== 'cold')"),
      handler.indexOf("if (action.action === 'cold')")
    );
    expect(guard).toContain(
      'action.propertyId === undefined\n          ? lead.last_inquired_property_id\n          : action.propertyId'
    );
  });

  it('every tap but Mark cold is checked before it acts', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/lib/contacts/follow-up-nudges.ts'),
      'utf8'
    );
    const handler = source.slice(
      source.indexOf('export async function handleFollowUpReply')
    );
    const guard = handler.indexOf('readLeadClosedListing(admin');
    expect(guard).toBeGreaterThan(0);
    expect(handler.slice(guard - 200, guard)).toContain(
      "if (action.action !== 'cold')"
    );
    for (const later of [
      "if (action.action === 'considering')",
      "if (action.action === 'snooze')",
      'buildFollowUpCheckinText(',
      'sendCheckinTemplate({',
    ]) {
      expect(guard).toBeLessThan(handler.indexOf(later));
    }
  });

  it('the radar skips a lead whose latest enquiry they closed themselves', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/lib/contacts/follow-up-nudges.ts'),
      'utf8'
    );
    expect(source).toContain("db.rpc('followup_closed_listing_contacts'");
    const migration = readFileSync(
      join(
        process.cwd(),
        'supabase/migrations/20261024110100_followup_closed_listing_contact_answers.sql'
      ),
      'utf8'
    );
    expect(migration).toContain("AND lf.source = 'contact'");
    expect(migration).toContain('lf.property_id = c.last_inquired_property_id');
  });
});
