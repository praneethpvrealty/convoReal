import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contact, Property } from '@/types';
import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;
type Client = ReturnType<typeof memorySupabase>;

const h = vi.hoisted(() => ({
  db: null as unknown,
  sends: [] as Record<string, unknown>[],
  notified: [] as Record<string, unknown>[],
  sendFails: false,
  windowClosed: false,
  afterSend: null as null | ((count: number) => void),
  unreadChecks: 0,
  unreadLists: 0,
  ranked: [] as unknown[],
  afterRank: null as null | (() => void),
  afterList: null as null | ((rows: unknown[]) => void),
}));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => h.db }));
vi.mock('@/lib/whatsapp/meta-api-dispatcher', () => ({
  sendWhatsAppMessageAndPersist: async (args: Record<string, unknown>) => {
    h.sends.push(args);
    h.afterSend?.(h.sends.length);
    if (h.windowClosed && args.kind === 'text') {
      return { success: false, error: '131047 re-engagement message' };
    }
    return h.sendFails
      ? { success: false, error: 'refused' }
      : { success: true, messageId: `m-${h.sends.length}` };
  },
}));
vi.mock('@/lib/notifications/create', () => ({
  createNotification: async (args: Record<string, unknown>) => {
    h.notified.push(args);
    return { inAppId: 'n-1', whatsapp: null, pushCount: 0 };
  },
}));
vi.mock('@/lib/whatsapp/unavailable-brief-followup', () => ({
  hasRequirementOnFile: async () => false,
  sendRequirementConfirmAfterRegret: async () => false,
}));
vi.mock('@/lib/whatsapp/meta-flow-service', () => ({
  sendPreferenceFlowToContact: async () => ({ success: false }),
}));
vi.mock('@/lib/radar/engine', () => ({
  rankPropertiesForContact: async () => {
    const ranked = structuredClone(h.ranked);
    h.afterRank?.();
    return ranked;
  },
  generateMatchEventForContact: async () => null,
}));
vi.mock('@/lib/conversations/outbound-lease', () => ({
  withContactConversationLease: async (
    _db: unknown,
    _accountId: string,
    _contactId: string,
    run: () => Promise<unknown>
  ) => ({ status: 'ran', value: await run() }),
}));
vi.mock('@/lib/journey/lead-interest', () => ({
  recordJourneyLeadInterest: async () => ({ itemId: null, error: null }),
}));

import { sendUnavailableListingReply } from '@/app/api/leads/email-webhook/unavailable-listing';
import {
  answerLeadQuestion,
  questionSubjectProperties,
} from '@/lib/ai/lead-question';
import { sendSubjectPhotos } from '@/lib/ai/photo-request';
import { claimBuyerConsentAsk } from '@/lib/buyer/consent-ask';
import { tellApprovedLeadListingUnavailable } from '@/lib/contacts/approve-unavailable-listing';
import { handleFollowUpReply } from '@/lib/contacts/follow-up-nudges';
import {
  handleUpdateNoticeReply,
  loadUpdateSources,
} from '@/lib/deals/update-delivery';
import { handleClosingReply } from '@/lib/journey/closing-nudges';
import { handleViewNudgeReply } from '@/lib/showcase/view-nudge-reply';
import { viewNudgeReplyId } from '@/lib/showcase/view-nudge-template';
import { sendPendingFollowUp } from '@/lib/outreach/dispatcher';
import { buyerMatchesCommand } from '@/lib/whatsapp/inbound/chain/steps/buyer-matches-command';
import { handleEnquiryCardReply } from '@/lib/whatsapp/inbound/enquiry-card-reply';
import {
  handlePropertyShareYesReply,
  handleShortlistPropertyReply,
  handleShowMoreProperties,
  handleSoldPriceReply,
} from '@/lib/whatsapp/inbound/property-share-replies';
import { handleListingFeedbackReply } from '@/lib/whatsapp/listing-feedback';
import { sendPreferenceMatchFollowUp } from '@/lib/whatsapp/preference-match-followup';
import { handlePreferenceNextStepReply } from '@/lib/whatsapp/preference-next-steps';
import { sendPreferenceTapReply } from '@/lib/whatsapp/preference-tap-reply';
import { sendPropertyInterestFollowUp } from '@/lib/whatsapp/property-interest-followup';
import { sendPropertyToContact } from '@/lib/whatsapp/share-property-send';
import { HIDDEN_LISTING_SEND_MESSAGE } from './listing-hold';

const ACCOUNT = 'acc-1';
const USER = 'user-1';
const LISTING = '11111111-2222-4333-8444-555555555555';
const BUYER = '22222222-2222-4333-8444-555555555555';
const THREAD = 'conv-1';
const AGENT_THREAD = { contactId: 'agent-c', conversationId: 'agent-conv' };
const TITLE = 'Lotus Court Villa';
const IDENTIFYING =
  /Lotus Court|PROP-77|Koramangala|Bengaluru|lotus\.jpg|lotus\.mp4/i;

function keepColumns(row: unknown, columns: string): Row {
  const source = row as Row;
  const kept: Row = {};
  for (const part of columns.split(/,(?![^(]*\))/)) {
    const embed = part.trim().match(/^(\w+):\w+(?:!\w+)?\(([^)]*)\)$/);
    const name = embed ? embed[1] : part.trim();
    if (!(name in source)) continue;
    kept[name] =
      embed && source[name]
        ? keepColumns(source[name], embed[2])
        : source[name];
  }
  return kept;
}

/** The in-memory client returns every column whatever was asked for.
 *  These reads get only the columns they name, as PostgREST would, so a
 *  query that forgets the hold fails here. */
function asPostgrest(client: Client): SupabaseClient {
  return {
    ...client,
    from: (table: string) => {
      const query = client.from(table);
      Object.assign(query, { ilike: () => query });
      if (table !== 'properties' && table !== 'deals') return query;
      let columns: string | null = null;
      const keep = (row: unknown) =>
        row && columns ? keepColumns(row, columns) : row;
      const { select, maybeSingle, then } = query;
      query.select = (asked, options) => {
        if (asked && asked.trim() !== '*') columns = asked;
        return select(asked, options);
      };
      query.maybeSingle = (async () => {
        if (table === 'properties' && h.unreadChecks > 0) {
          h.unreadChecks -= 1;
          return { data: null, error: { message: 'invented outage' } };
        }
        const result = await maybeSingle();
        return { ...result, data: keep(result.data) };
      }) as typeof maybeSingle;
      query.then = ((
        resolve: (value: unknown) => unknown,
        reject?: (reason: unknown) => unknown
      ) => {
        if (table === 'properties' && h.unreadLists > 0) {
          h.unreadLists -= 1;
          return Promise.resolve(
            resolve({ data: null, error: { message: 'invented outage' } })
          );
        }
        return then((value) => {
          const data = value.data?.map(keep) ?? value.data;
          if (table === 'properties') h.afterList?.(data ?? []);
          return resolve({ ...value, data });
        }, reject);
      }) as unknown as typeof then;
      return query;
    },
  } as unknown as SupabaseClient;
}

function listing(hidden: boolean, over: Row = {}): Row {
  return {
    id: LISTING,
    account_id: ACCOUNT,
    user_id: USER,
    title: TITLE,
    property_code: 'PROP-77',
    status: 'Available',
    listing_type: 'Sale',
    type: 'Villa',
    bedrooms: 4,
    price: 45000000,
    sublocality: 'Koramangala',
    city: 'Bengaluru',
    images: ['https://img.example/lotus.jpg'],
    video_url: 'https://img.example/lotus.mp4',
    video_status: 'ready',
    is_published: !hidden,
    moderation_hold_at: hidden ? '2026-12-30T05:00:00.000Z' : null,
    ...over,
  };
}

function seed(hidden: boolean, tables: Record<string, Row[]> = {}) {
  const store: Record<string, Row[]> = {
    accounts: [{ id: ACCOUNT, name: 'Acme Homes' }],
    showcase_settings: [
      {
        account_id: ACCOUNT,
        subdomain: 'acme',
        contact_phone: '+919800000000',
        currency: 'INR',
      },
    ],
    contacts: [
      {
        id: BUYER,
        account_id: ACCOUNT,
        name: 'Asha Rao',
        phone: '+919811111111',
        status: 'active',
        classification: 'Buyer',
        created_at: '2026-12-01T05:00:00.000Z',
        last_inquired_property_id: LISTING,
        contact_notes: [],
      },
    ],
    conversations: [
      {
        id: THREAD,
        account_id: ACCOUNT,
        contact_id: BUYER,
        last_customer_message_at: new Date().toISOString(),
      },
    ],
    properties: [listing(hidden)],
    ...tables,
  };
  h.db = asPostgrest(memorySupabase(store));
  return { db: h.db as SupabaseClient, store };
}

const toBuyer = () =>
  h.sends.filter((send) => send.contactId !== AGENT_THREAD.contactId);
const toAgent = () =>
  h.sends.filter((send) => send.contactId === AGENT_THREAD.contactId);

beforeEach(() => {
  h.sends = [];
  h.notified = [];
  h.sendFails = false;
  h.windowClosed = false;
  h.afterSend = null;
  h.unreadChecks = 0;
  h.unreadLists = 0;
  h.ranked = [];
  h.afterRank = null;
  h.afterList = null;
});

const contact = { id: BUYER, name: 'Asha Rao', phone: '+919811111111' };
const handled = {
  accountId: ACCOUNT,
  configOwnerUserId: USER,
  contact,
  conversationId: THREAD,
};

const answers: [string, (db: SupabaseClient) => Promise<unknown>, Row?][] = [
  [
    'a "send more details" tap',
    () =>
      handlePropertyShareYesReply(
        LISTING,
        ACCOUNT,
        USER,
        BUYER,
        THREAD,
        contact.phone
      ),
  ],
  [
    'a sold-price tap',
    () =>
      handleSoldPriceReply(
        LISTING,
        ACCOUNT,
        USER,
        BUYER,
        THREAD,
        contact.phone
      ),
    { status: 'Sold', sold_price: 45000000 },
  ],
  [
    'a shortlist pick',
    () =>
      handleShortlistPropertyReply(
        LISTING,
        ACCOUNT,
        USER,
        BUYER,
        THREAD,
        contact.phone
      ),
  ],
  [
    'a request for photos',
    (db) =>
      sendSubjectPhotos({
        db,
        accountId: ACCOUNT,
        userId: USER,
        contactId: BUYER,
        conversationId: THREAD,
        propertyIds: [LISTING],
        requestText: 'send me photos and a video',
      }),
  ],
  [
    'an "Interested" tap',
    (db) =>
      handleListingFeedbackReply({
        db,
        ...handled,
        replyId: `lfb_y_${LISTING}`,
      }),
  ],
];

describe('[SAF-005] a buyer who asks about a hidden listing', () => {
  it.each(answers)(
    'is told %s is about a listing no longer active, without naming it',
    async (_what, ask, over) => {
      const { db } = seed(true, { properties: [listing(true, over)] });
      await ask(db);
      expect(toBuyer()).toHaveLength(1);
      expect(toBuyer()[0].text).toContain('not actively listed at the moment');
      expect(JSON.stringify(toBuyer())).not.toMatch(IDENTIFYING);
    }
  );

  it.each(answers)(
    'still gets the usual answer to %s on any other listing',
    async (_what, ask, over) => {
      const { db } = seed(false, { properties: [listing(false, over)] });
      await ask(db);
      expect(JSON.stringify(toBuyer())).toContain(TITLE);
      expect(JSON.stringify(toBuyer())).not.toContain('not actively listed');
    }
  );

  it.each(['visit', 'callback'] as const)(
    'gets no name back from a showcase check-in "%s" tap, and the team is told why when the reply fails',
    async (choice) => {
      h.sendFails = true;
      const { db } = seed(true);
      await handleViewNudgeReply({
        db,
        ...handled,
        replyId: viewNudgeReplyId(choice, LISTING),
      });
      expect(toBuyer()).toHaveLength(1);
      expect(toBuyer()[0].text).toContain('not actively listed at the moment');
      expect(JSON.stringify(toBuyer())).not.toMatch(IDENTIFYING);
      expect(h.notified[0].title).toContain('hidden by ConvoReal');
      expect(h.notified[0].body).toContain(TITLE);
    }
  );

  it.each([
    'What is the price?',
    'Is it still available?',
    'Which house is it in this photo?',
    'How many bedrooms and where is it?',
  ])('has "%s" answered with its availability alone', async (question) => {
    const { db } = seed(true, {
      property_shares: [
        {
          id: 's-1',
          account_id: ACCOUNT,
          contact_id: BUYER,
          property_id: LISTING,
          created_at: new Date().toISOString(),
        },
      ],
    });
    const [subject] = await questionSubjectProperties(
      db,
      ACCOUNT,
      BUYER,
      THREAD,
      question
    );
    expect(subject.id).toBe(LISTING);
    expect(JSON.stringify(subject)).not.toMatch(IDENTIFYING);
    for (const property of [subject, listing(true)]) {
      const answer = await answerLeadQuestion({
        accountId: ACCOUNT,
        question,
        property: property as never,
        chargeCredits: false,
      });
      expect(answer).toMatchObject({
        source: 'listing',
        intent: 'availability',
      });
      expect(answer.text).toContain('not actively listed');
      expect(answer.text).not.toMatch(IDENTIFYING);
    }
  });

  it('is asked to speak to the team without the listing being named when the agent rejects the enquiry', async () => {
    seed(true);
    await handleEnquiryCardReply(
      { action: 'reject', propertyId: LISTING, contactId: BUYER },
      ACCOUNT,
      USER,
      AGENT_THREAD
    );
    expect(toBuyer()[0].text).toContain('your enquiry about that property');
    expect(JSON.stringify(toBuyer())).not.toMatch(IDENTIFYING);
  });

  it.each(['approve', 'photos', 'details'] as const)(
    'gets no details when the agent taps "%s", and the agent is told the listing is hidden',
    async (action) => {
      seed(true);
      await handleEnquiryCardReply(
        { action, propertyId: LISTING, contactId: BUYER },
        ACCOUNT,
        USER,
        AGENT_THREAD
      );
      expect(toBuyer()).toHaveLength(1);
      expect(toBuyer()[0].text).toContain('not actively listed at the moment');
      expect(JSON.stringify(toBuyer())).not.toMatch(IDENTIFYING);
      expect(toAgent()[0].text).toContain(
        `ConvoReal has hidden *${TITLE}* after a report`
      );
    }
  );

  it('is promised a callback without the listing being named', async () => {
    const run = async (hidden: boolean) => {
      h.sends = [];
      const { db } = seed(hidden);
      await handlePreferenceNextStepReply({
        db,
        ...handled,
        replyId: `ns_callback_${LISTING}`,
      });
      return JSON.stringify(toBuyer());
    };
    expect(await run(false)).toContain(TITLE);
    const hidden = await run(true);
    expect(hidden).not.toBe('[]');
    expect(hidden).not.toMatch(IDENTIFYING);
  });

  it('is answered on preferences without the listing, its area or an older note naming it', async () => {
    const run = async (hidden: boolean) => {
      h.sends = [];
      const { db, store } = seed(hidden);
      store.contacts[0].contact_notes = [
        {
          note_text: `Asha Rao is looking for ${TITLE} in Koramangala and has viewed your contact details.`,
        },
      ];
      await sendPreferenceTapReply({
        db,
        accountId: ACCOUNT,
        userId: USER,
        contactId: BUYER,
        conversationId: THREAD,
      });
      return { text: JSON.stringify(toBuyer()), buyer: store.contacts[0] };
    };
    expect((await run(false)).text).toContain(TITLE);
    const hidden = await run(true);
    expect(hidden.text).not.toBe('[]');
    expect(hidden.text).not.toMatch(IDENTIFYING);
  });

  it('is asked for alert consent without the listing being named', async () => {
    const ask = async (hidden: boolean) => {
      const { db, store } = seed(hidden);
      return claimBuyerConsentAsk(
        db,
        ACCOUNT,
        store.contacts[0] as unknown as Contact,
        'Acme Homes',
        0
      );
    };
    expect(await ask(false)).toContain(TITLE);
    const hidden = await ask(true);
    expect(hidden).toBeTruthy();
    expect(hidden).not.toMatch(IDENTIFYING);
  });
});

describe('[SAF-005] a listing hidden while its photos are being sent', () => {
  const OTHER = '33333333-2222-4333-8444-555555555555';
  const HELD_AT = '2026-12-30T05:00:00.000Z';
  const NAMES_IT = /Lotus Court|PROP-77|lotus-\d\.jpg|lotus\.mp4/;
  const four = [1, 2, 3, 4].map((n) => `https://img.example/lotus-${n}.jpg`);
  const other = {
    id: OTHER,
    title: 'Hoodi Plot',
    property_code: 'PROP-88',
    images: ['https://img.example/hoodi.jpg'],
    video_url: null,
  };

  const start = (rows: Row[] = [listing(false, { images: four })]) =>
    seed(false, { properties: rows });
  const ask = (db: SupabaseClient, propertyIds = [LISTING]) =>
    sendSubjectPhotos({
      db,
      accountId: ACCOUNT,
      userId: USER,
      contactId: BUYER,
      conversationId: THREAD,
      propertyIds,
      requestText: 'send me photos and a video',
    });
  const after = (count: number, act: () => void) => {
    h.afterSend = (sent) => {
      if (sent === count) act();
    };
  };
  const hide = (row: Row) => () => {
    row.moderation_hold_at = HELD_AT;
  };
  const texts = () =>
    toBuyer()
      .filter((send) => send.kind === 'text')
      .map((send) => String(send.text));

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('sends four photos, the video and the link when nothing changes', async () => {
    const { db } = start();
    await expect(ask(db)).resolves.toBe('photos');
    expect(h.sends.map((send) => send.mediaKind ?? send.kind)).toEqual([
      ...['image', 'image', 'image', 'image'],
      ...['video', 'text'],
    ]);
    expect(texts()[0]).toMatch(NAMES_IT);
  });

  it.each([1, 2, 3, 4, 5])(
    'sends nothing more about it after message %i, and says it is not available',
    async (count) => {
      const { db, store } = start();
      after(count, hide(store.properties[0]));
      await expect(ask(db)).resolves.toBe('regret');
      expect(h.sends).toHaveLength(count + 1);
      expect(JSON.stringify(h.sends.slice(count))).not.toMatch(NAMES_IT);
      expect(texts()[0]).toContain('not actively listed at the moment');
    }
  );

  it('stops the same way when the listing is deleted', async () => {
    const { db, store } = start();
    after(2, () => {
      store.properties = [];
    });
    await expect(ask(db)).resolves.toBe('regret');
    expect(h.sends).toHaveLength(3);
    expect(JSON.stringify(h.sends[2])).not.toMatch(NAMES_IT);
  });

  it('keeps to the other listing when one of two is hidden partway', async () => {
    const { db, store } = start([
      listing(false, { images: four }),
      listing(false, other),
    ]);
    after(1, hide(store.properties[0]));
    await expect(ask(db, [LISTING, OTHER])).resolves.toBe('photos');
    expect(JSON.stringify(h.sends.slice(1))).not.toMatch(NAMES_IT);
    expect(texts()).toEqual([
      expect.stringContaining('not actively listed'),
      expect.stringContaining('*Hoodi Plot*'),
    ]);
  });

  it('leaves it out of the closing link when it is hidden during the next listing', async () => {
    const { db, store } = start([
      listing(false, { images: four, video_url: null }),
      listing(false, other),
    ]);
    after(3, hide(store.properties[0]));
    await expect(ask(db, [LISTING, OTHER])).resolves.toBe('photos');
    expect(JSON.stringify(h.sends.slice(3))).not.toMatch(NAMES_IT);
    expect(texts()).toEqual([
      expect.stringContaining('*Hoodi Plot*'),
      expect.stringContaining('not actively listed'),
    ]);
  });

  it('stops the photos when the listing cannot be checked, and links the rest once it can', async () => {
    const { db } = start();
    after(2, () => {
      h.unreadChecks = 1;
    });
    await expect(ask(db)).resolves.toBe('photos');
    expect(h.sends).toHaveLength(3);
    expect(texts()[0]).toContain('All 4 photos');
  });

  it('sends nothing more, and no regret, while the listing cannot be checked', async () => {
    const { db } = start();
    after(2, () => {
      h.unreadChecks = 9;
    });
    await expect(ask(db)).resolves.toBe('photos');
    expect(h.sends).toHaveLength(2);
  });

  it('hands over without sending anything when the first check fails', async () => {
    const { db } = start();
    h.unreadChecks = 9;
    await expect(ask(db)).resolves.toBe(false);
    expect(h.sends).toEqual([]);
  });

  it('hands over when the buyer could not be told', async () => {
    const { db, store } = start();
    after(1, () => {
      hide(store.properties[0])();
      h.sendFails = true;
    });
    await expect(ask(db)).resolves.toBe(false);
  });

  it('tells the agent who approved the photos that they were stopped', async () => {
    const run = async (hidden: boolean) => {
      h.sends = [];
      const { store } = start();
      if (hidden) after(2, hide(store.properties[0]));
      await handleEnquiryCardReply(
        { action: 'photos', propertyId: LISTING, contactId: BUYER },
        ACCOUNT,
        USER,
        AGENT_THREAD
      );
      return toAgent().map((send) => String(send.text));
    };
    expect(await run(false)).toEqual([
      `✅ Photos of *${TITLE}* sent to Asha Rao on WhatsApp.`,
    ]);
    const [told, ...rest] = await run(true);
    expect(told).toContain(`Stopped — *${TITLE}* was hidden or removed`);
    expect(rest).toEqual([]);
  });
});

describe('[SAF-005] a listing hidden while its details are being sent', () => {
  const HELD_AT = '2026-12-30T05:00:00.000Z';
  const NAMES_IT = /Lotus Court|PROP-77|lotus\.jpg|lotus\.mp4/;
  const HIDDEN = 'not actively listed at the moment';
  const after = (count: number, act: () => void) => {
    h.afterSend = (sent) => {
      if (sent === count) act();
    };
  };
  const hide = (store: Record<string, Row[]>) => () => {
    store.properties[0].moderation_hold_at = HELD_AT;
  };
  const remove = (store: Record<string, Row[]>) => () => {
    store.properties = [];
  };
  const details = (followUp?: 'feedback' | 'questions' | 'none') =>
    handlePropertyShareYesReply(
      LISTING,
      ACCOUNT,
      USER,
      BUYER,
      THREAD,
      contact.phone,
      { followUp }
    );
  const kinds = () =>
    h.sends.map((send) => send.interactiveType ?? send.mediaKind ?? send.kind);

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('sends the photo, the details and the prompt when nothing changes', async () => {
    const { store } = seed(false);
    await expect(details()).resolves.toBe(true);
    expect(kinds()).toEqual(['image', 'text', 'list']);
    expect(store.property_shares).toHaveLength(1);
  });

  it.each([
    ['hidden', 1, hide],
    ['hidden', 2, hide],
    ['deleted', 1, remove],
    ['deleted', 2, remove],
  ] as const)(
    'says it is not available when it is %s after message %i, and nothing more about it',
    async (_how, count, act) => {
      const { store } = seed(false);
      after(count, act(store));
      await expect(details()).resolves.toBe('unavailable');
      expect(h.sends).toHaveLength(count + 1);
      expect(h.sends[count].text).toContain(HIDDEN);
      expect(JSON.stringify(h.sends.slice(count))).not.toMatch(NAMES_IT);
      expect(store.property_shares ?? []).toHaveLength(count - 1);
    }
  );

  const onceRead = (db: SupabaseClient, act: () => void) => {
    const { from } = db;
    db.from = ((table: string) => {
      if (table === 'showcase_settings') act();
      return from(table);
    }) as typeof from;
  };

  it('sends nothing at all when the check before the photo fails', async () => {
    const { db } = seed(false);
    onceRead(db, () => {
      h.unreadChecks = 9;
    });
    await expect(details()).resolves.toBe(false);
    expect(h.sends).toEqual([]);
  });

  it('sends no photo when it is hidden right after it was read', async () => {
    const { db, store } = seed(false);
    onceRead(db, hide(store));
    await expect(details()).resolves.toBe('unavailable');
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0].text).toContain(HIDDEN);
    expect(JSON.stringify(h.sends)).not.toMatch(NAMES_IT);
  });

  it('does not ask for questions about it once it is hidden', async () => {
    seed(false);
    await expect(details('questions')).resolves.toBe(true);
    expect(h.sends.at(-1)!.text).toContain('any specific questions');

    h.sends = [];
    const { store } = seed(false);
    after(2, hide(store));
    await expect(details('questions')).resolves.toBe('unavailable');
    expect(h.sends).toHaveLength(3);
    expect(h.sends[2].text).toContain(HIDDEN);
  });

  it('sends nothing more while the listing cannot be checked', async () => {
    seed(false);
    after(1, () => {
      h.unreadChecks = 9;
    });
    await expect(details()).resolves.toBe(false);
    expect(kinds()).toEqual(['image']);
  });

  it('offers the unnamed buttons when only the prompt could not be checked', async () => {
    seed(false);
    after(2, () => {
      h.unreadChecks = 1;
    });
    await expect(details()).resolves.toBe(true);
    expect(kinds()).toEqual(['image', 'text', 'buttons']);
    expect(JSON.stringify(h.sends[2])).not.toMatch(NAMES_IT);
  });

  it('reports a failure when the buyer could not be told', async () => {
    const { store } = seed(false);
    after(1, () => {
      hide(store)();
      h.sendFails = true;
    });
    await expect(details()).resolves.toBe(false);
  });

  it('tells the agent who approved the enquiry what really went out', async () => {
    const run = async (act?: (store: Record<string, Row[]>) => () => void) => {
      h.sends = [];
      h.sendFails = false;
      h.afterSend = null;
      const { store } = seed(false);
      if (act) after(1, act(store));
      await handleEnquiryCardReply(
        { action: 'approve', propertyId: LISTING, contactId: BUYER },
        ACCOUNT,
        USER,
        AGENT_THREAD
      );
      return toAgent().map((send) => String(send.text));
    };
    expect(await run()).toEqual([
      `✅ Approved — complete details for *${TITLE}* sent to Asha Rao on WhatsApp.`,
    ]);
    expect(await run(hide)).toEqual([
      `⚠️ Stopped — *${TITLE}* became unavailable while its details were being sent. Asha Rao was told it is not available.`,
    ]);
    expect(
      await run(() => () => {
        h.sendFails = true;
      })
    ).toEqual([
      `⚠️ The details for *${TITLE}* could not all be sent to Asha Rao. Check the thread in the inbox.`,
    ]);
  });
});

const similar = (n: number): Row =>
  listing(false, {
    id: `0000000${n}-2222-4333-8444-555555555555`,
    title: `Cedar Row ${n}`,
    property_code: `CEDAR-${n}`,
    images: [`https://img.example/cedar-${n}.jpg`],
    created_at: `2026-12-0${9 - n}T05:00:00.000Z`,
  });
const idOf = (n: number) => similar(n).id as string;
const change = {
  hidden: (store: Record<string, Row[]>, n: number) => {
    const row = store.properties.find((p) => p.id === idOf(n))!;
    Object.assign(row, {
      is_published: false,
      moderation_hold_at: '2026-12-30T05:00:00.000Z',
    });
  },
  deleted: (store: Record<string, Row[]>, n: number) => {
    store.properties = store.properties.filter((p) => p.id !== idOf(n));
  },
};
const afterMessage = (count: number, act: () => void) => {
  h.afterSend = (sent) => {
    if (sent === count) act();
  };
};
const naming = (n: number) =>
  new RegExp(`Cedar Row ${n}|CEDAR-${n}|cedar-${n}`);

describe('[SAF-005] a listing hidden while "Show more properties" is answered', () => {
  const start = () =>
    seed(false, {
      properties: [listing(false), similar(1), similar(2), similar(3)],
    }).store;
  const showMore = () =>
    handleShowMoreProperties(
      LISTING,
      ACCOUNT,
      USER,
      BUYER,
      THREAD,
      contact.phone
    );
  const cards = () =>
    h.sends
      .map((send) => JSON.stringify(send))
      .flatMap((sent) => [1, 2, 3].filter((n) => naming(n).test(sent)));
  const closing = () =>
    (h.sends.at(-1)!.interactiveButtons as { id: string }[])[0].id;

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('sends every card and the closing buttons when nothing changes', async () => {
    start();
    await showMore();
    expect(cards()).toEqual([1, 2, 3]);
    expect(h.sends).toHaveLength(5);
    expect(closing()).toBe(`show_more_properties:${idOf(3)}`);
  });

  it.each(['hidden', 'deleted'] as const)(
    'leaves out the ones %s before their turn and carries on with the rest',
    async (how) => {
      const store = start();
      afterMessage(1, () => change[how](store, 1));
      await showMore();
      expect(cards()).toEqual([2, 3]);

      h.sends = [];
      const later = start();
      afterMessage(3, () => change[how](later, 3));
      await showMore();
      expect(cards()).toEqual([1, 2]);
      expect(closing()).toBe(`show_more_properties:${idOf(2)}`);
    }
  );

  it('skips only the one that cannot be checked', async () => {
    start();
    afterMessage(2, () => {
      h.unreadChecks = 1;
    });
    await showMore();
    expect(cards()).toEqual([1, 3]);
  });

  it.each([
    ['the photo', 2, 0],
    ['the details', 3, 1],
  ])(
    'is checked again before %s that stands in for a card that failed',
    async (_what, count, expected) => {
      const { store } = seed(false, {
        properties: [listing(false), similar(1)],
      });
      h.sendFails = true;
      afterMessage(count, () => change.hidden(store, 1));
      await showMore();
      const afterwards = h.sends.slice(2);
      expect(afterwards.filter((send) => send.kind === 'media')).toHaveLength(
        expected
      );
      expect(JSON.stringify(h.sends.slice(count))).not.toMatch(naming(1));
    }
  );

  it('offers the full list instead when none of them can be shown', async () => {
    const store = start();
    afterMessage(1, () => [1, 2, 3].forEach((n) => change.hidden(store, n)));
    await showMore();
    expect(cards()).toEqual([]);
    expect(h.sends).toHaveLength(2);
    expect(h.sends[1].interactiveType).toBe('list');
    expect(JSON.stringify(h.sends[1])).toContain(TITLE);
  });
});

describe('[SAF-005] a listing hidden between a shortlist and its one-tap list', () => {
  const shortlists: [string, (db: SupabaseClient) => Promise<unknown>][] = [
    [
      'saved preferences',
      (db) =>
        sendPreferenceMatchFollowUp({
          db,
          accountId: ACCOUNT,
          userId: USER,
          contactId: BUYER,
          conversationId: THREAD,
        }),
    ],
    [
      'an "elsewhere in the city" tap',
      (db) =>
        handlePreferenceNextStepReply({
          db,
          ...handled,
          replyId: `ns_widen_${LISTING}`,
        }),
    ],
    [
      'an "update preferences" tap',
      (db) =>
        sendPreferenceTapReply({
          db,
          accountId: ACCOUNT,
          userId: USER,
          contactId: BUYER,
          conversationId: THREAD,
        }),
    ],
  ];
  const start = () => {
    const rows = [similar(1), similar(2), similar(3)];
    h.ranked = rows.map((property) => ({ property, score: 90, details: {} }));
    return seed(false, { properties: [listing(false), ...rows] });
  };
  const lists = () =>
    h.sends.filter((send) => send.interactiveButtonLabel === 'Pick one');
  const rowsOf = (send: Record<string, unknown>) =>
    (send.interactiveSections as { rows: { id: string; title: string }[] }[])[0]
      .rows;

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it.each(shortlists)(
    'names all three after %s when nothing changes',
    async (_what, run) => {
      const { db } = start();
      await run(db);
      for (const n of [1, 2, 3]) {
        expect(h.sends[0].text).toMatch(naming(n));
        expect(JSON.stringify(lists())).toMatch(naming(n));
      }
    }
  );

  it.each(
    shortlists.flatMap(([what, run]) =>
      (['hidden', 'deleted'] as const).map((how) => [what, how, run] as const)
    )
  )(
    'after %s, leaves out the one %s and keeps the numbers of the others',
    async (_what, how, run) => {
      const { db, store } = start();
      afterMessage(1, () => change[how](store, 2));
      await run(db);
      expect(lists()).toHaveLength(1);
      expect(JSON.stringify(lists())).not.toMatch(naming(2));
      const rows = rowsOf(lists()[0]);
      expect(rows.slice(0, 2).map((row) => row.title)).toEqual([
        'Interested in 1',
        'Interested in 3',
      ]);
      expect(rows[2].id).toBe(`lfb_n_${idOf(1)}.${idOf(3)}`);
    }
  );

  it.each(shortlists)(
    'sends no list after %s when none is left or the check fails',
    async (_what, run) => {
      const first = start();
      afterMessage(1, () =>
        [1, 2, 3].forEach((n) => change.hidden(first.store, n))
      );
      await run(first.db);
      expect(h.sends).not.toHaveLength(0);
      expect(lists()).toEqual([]);

      h.sends = [];
      const second = start();
      afterMessage(1, () => {
        h.unreadLists = 9;
      });
      await run(second.db);
      expect(h.sends).not.toHaveLength(0);
      expect(lists()).toEqual([]);
    }
  );

  it('still has the preference form offered when the list was not sent', async () => {
    const { db, store } = start();
    afterMessage(1, () => [1, 2, 3].forEach((n) => change.hidden(store, n)));
    await expect(shortlists[2][1](db)).resolves.toMatchObject({
      replySent: true,
      formOffered: false,
    });
  });
});

describe('[SAF-005] a listing hidden or deleted while a reply that lists matches is written', () => {
  const brief = {
    id: BUYER,
    account_id: ACCOUNT,
    name: 'Asha Rao',
    phone: '+919811111111',
    status: 'active',
    classification: 'Buyer',
    created_at: '2026-12-01T05:00:00.000Z',
    property_interests: ['Villa'],
    areas_of_interest: ['Koramangala'],
    max_budget: 50000000,
    buyer_alerts_consent: 'granted',
    contact_notes: [],
  };
  const followUp = {
    id: 'follow-1',
    account_id: ACCOUNT,
    contact_id: BUYER,
    action: 'matches',
    disposition: 'interested',
    status: 'pending',
    context: null,
    scheduled_for: null,
  };
  const replies: [string, (db: SupabaseClient) => Promise<unknown>, RegExp][] =
    [
      [
        'saved preferences',
        (db) =>
          sendPreferenceMatchFollowUp({
            db,
            accountId: ACCOUNT,
            userId: USER,
            contactId: BUYER,
            conversationId: THREAD,
            acknowledgement: 'Preferences saved.',
            reviewNoMatch: false,
          }),
        /I found (\d) live options/,
      ],
      [
        'an "elsewhere in the city" tap',
        (db) =>
          handlePreferenceNextStepReply({
            db,
            ...handled,
            replyId: `ns_widen_${LISTING}`,
          }),
        /the (\d) closest fits/,
      ],
      [
        'an "update preferences" tap',
        (db) =>
          sendPreferenceTapReply({
            db,
            accountId: ACCOUNT,
            userId: USER,
            contactId: BUYER,
            conversationId: THREAD,
          }),
        /here are (\d) live options/,
      ],
      [
        'the tap after a call',
        (db) => sendPendingFollowUp(db, followUp as never, USER),
        /here are (\d) that fit/,
      ],
      [
        'the word MATCHES',
        () =>
          buyerMatchesCommand({
            accountId: ACCOUNT,
            message: {},
            configOwnerUserId: USER,
            contentText: 'MATCHES',
            contactRecord: contact,
            conversation: { id: THREAD },
          } as never),
        /(\d) new listings match/,
      ],
    ];
  const start = () => {
    const rows = [similar(1), similar(2), similar(3)];
    h.ranked = rows.map((property) => ({ property, score: 90, details: {} }));
    return seed(false, {
      contacts: [{ ...brief }],
      properties: rows,
      outreach_followups: [{ ...followUp }],
    });
  };
  /** Runs once, as soon as the matches have been read and ranked. */
  const onceRanked = (act: () => void) => {
    const once = () => {
      h.afterRank = null;
      h.afterList = null;
      act();
    };
    h.afterRank = once;
    h.afterList = (rows) => {
      if (rows.length === 3) once();
    };
  };
  const message = () => String(h.sends[0].text);
  const named = (text: string) => [1, 2, 3].filter((n) => naming(n).test(text));
  const shared = (store: Record<string, Row[]>) =>
    (store.property_shares ?? []).map((row) => row.property_id).sort();

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it.each(replies)(
    'answers %s with all three when nothing changes',
    async (_what, run, count) => {
      const { db, store } = start();
      await run(db);
      expect(named(message())).toEqual([1, 2, 3]);
      expect(message().match(count)?.[1]).toBe('3');
      expect(shared(store)).toEqual([1, 2, 3].map(idOf));
    }
  );

  it.each(
    replies.flatMap(([what, run, count]) =>
      (['hidden', 'deleted'] as const).map(
        (how) => [what, how, run, count] as const
      )
    )
  )(
    'answers %s without the one %s, counting and recording only the others',
    async (_what, how, run, count) => {
      const { db, store } = start();
      onceRanked(() => change[how](store, 2));
      await run(db);
      expect(named(message())).toEqual([1, 3]);
      expect(message().match(count)?.[1]).toBe('2');
      expect(shared(store)).toEqual([1, 3].map(idOf));
    }
  );

  it.each(replies)(
    'names none in the answer to %s when none is left or the check fails',
    async (_what, run) => {
      const first = start();
      onceRanked(() => [1, 2, 3].forEach((n) => change.hidden(first.store, n)));
      await run(first.db);
      expect(h.sends).not.toHaveLength(0);
      expect(named(JSON.stringify(h.sends))).toEqual([]);
      expect(shared(first.store)).toEqual([]);

      h.sends = [];
      const second = start();
      onceRanked(() => {
        h.unreadLists = 9;
      });
      await run(second.db);
      expect(h.sends).not.toHaveLength(0);
      expect(named(JSON.stringify(h.sends))).toEqual([]);
      expect(shared(second.store)).toEqual([]);
    }
  );

  it('asks about alerts with the count that is left once the list has gone out', async () => {
    const ask = async (act?: (store: Record<string, Row[]>) => void) => {
      h.sends = [];
      const { db, store } = start();
      Object.assign(store.contacts[0], { buyer_alerts_consent: 'pending' });
      afterMessage(1, () => act?.(store));
      await replies[0][1](db);
      expect(named(message())).toEqual([1, 2, 3]);
      return String(h.sends.at(-1)!.interactiveBody);
    };
    expect(await ask()).toContain('Acme Homes has 3 listings that match');
    expect(await ask((store) => change.hidden(store, 2))).toContain(
      'Acme Homes has 2 listings that match'
    );
    expect(
      await ask((store) => [1, 2, 3].forEach((n) => change.deleted(store, n)))
    ).toContain('Acme Homes has saved your requirement.');
  });

  const tapAbout = async (
    over: Row,
    matches: number[],
    act?: (store: Record<string, Row[]>) => void,
    afterReply = false
  ) => {
    h.sends = [];
    h.afterSend = null;
    h.unreadLists = 0;
    const rows = matches.map(similar);
    h.ranked = rows.map((property) => ({ property, score: 90, details: {} }));
    const { db, store } = seed(false, {
      contacts: [
        {
          ...brief,
          last_inquired_property_id: LISTING,
          contact_notes: [
            {
              note_text: `Asha Rao is looking for ${TITLE} in Koramangala and has viewed your contact details.`,
            },
          ],
        },
      ],
      properties: [listing(false, over), ...rows],
    });
    if (act && afterReply) afterMessage(1, () => act(store));
    else if (act) onceRanked(() => act(store));
    await replies[2][1](db);
    h.afterRank = null;
    h.afterList = null;
    return h.sends.map((send) => JSON.stringify(send));
  };
  const enquiryChanges: [string, (store: Record<string, Row[]>) => void][] = [
    [
      'is hidden',
      (store) => {
        store.properties[0].moderation_hold_at = '2026-12-30T05:00:00.000Z';
      },
    ],
    [
      'is deleted',
      (store) => {
        store.properties = store.properties.slice(1);
      },
    ],
    [
      'cannot be checked',
      () => {
        h.unreadLists = 9;
      },
    ],
  ];
  const NAMED = /Lotus Court|PROP-77|BHK at/i;

  it.each([
    ['live', {}, [1]],
    ['live, with no match', {}, []],
    ['sold', { status: 'Sold' }, [1]],
    ['sold, with no match', { status: 'Sold' }, []],
  ] as [string, Row, number[]][])(
    'names the enquired listing after an "update preferences" tap only while it may be: %s',
    async (_what, over, matches) => {
      expect((await tapAbout(over, matches))[0]).toMatch(NAMED);
      for (const [, act] of enquiryChanges) {
        const sent = await tapAbout(over, matches, act);
        expect(sent).not.toHaveLength(0);
        expect(sent.join()).not.toMatch(NAMED);
      }
    }
  );

  it.each(enquiryChanges)(
    'leaves the enquired listing out of the menu after the reply when it %s in between',
    async (_why, act) => {
      const before = await tapAbout({ status: 'Sold' }, []);
      expect(before[1]).toContain(LISTING);
      const sent = await tapAbout({ status: 'Sold' }, [], act, true);
      expect(sent[0]).toMatch(NAMED);
      expect(sent).toHaveLength(2);
      expect(sent[1]).not.toContain(LISTING);
      expect(sent[1]).not.toMatch(NAMED);
    }
  );

  it('answers MATCHES without naming an enquired listing that is hidden', async () => {
    const ask = async (over: Row) => {
      h.sends = [];
      const { db } = seed(false, {
        contacts: [{ ...brief, last_inquired_property_id: LISTING }],
        properties: [listing(false, over), similar(1)],
      });
      await replies[4][1](db);
      expect(named(message())).toEqual([1]);
      return message();
    };
    expect(await ask({ status: 'Sold' })).toContain(
      `*${TITLE}* is no longer available`
    );
    const hidden = await ask({
      is_published: false,
      moderation_hold_at: '2026-12-30T05:00:00.000Z',
    });
    expect(hidden).not.toMatch(/Lotus Court|PROP-77|no longer available/);
  });
});

describe('[SAF-005] a listing hidden while an agent shares it', () => {
  const PHOTO_GONE = 'Its photo had already gone out.';
  const template = {
    id: 'tpl-1',
    account_id: ACCOUNT,
    name: 'new_property_alert',
    status: 'APPROVED',
    category: 'UTILITY',
    language: 'en_US',
    body_text: 'Hi {{1}}! New listing: {{2}} — {{3}} at {{4}}.',
    buttons: [
      { type: 'URL', text: 'View property', url: 'https://example.com/{{1}}' },
    ],
  };
  const hide = (store: Record<string, Row[]>) => {
    store.properties[0].moderation_hold_at = '2026-12-30T05:00:00.000Z';
  };
  const start = (windowOpen: boolean) =>
    seed(false, {
      message_templates: [template],
      messages: windowOpen
        ? [
            {
              id: 'in-1',
              conversation_id: THREAD,
              sender_type: 'customer',
              created_at: new Date().toISOString(),
            },
          ]
        : [],
    });
  const share = () =>
    sendPropertyToContact({
      accountId: ACCOUNT,
      userId: USER,
      contactId: BUYER,
      contactName: 'Asha Rao',
      property: listing(false) as unknown as Property,
      message: `Have a look at ${TITLE}`,
    });

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('goes out as the photo and the message, or the template, when nothing changes', async () => {
    const open = start(true);
    await expect(share()).resolves.toMatchObject({
      sent: true,
      channel: 'freeform',
    });
    expect(h.sends.map((send) => send.kind)).toEqual(['media', 'text']);
    expect(open.store.property_shares).toHaveLength(1);

    h.sends = [];
    start(false);
    await expect(share()).resolves.toMatchObject({
      sent: true,
      channel: 'template',
    });
    expect(h.sends.map((send) => send.kind)).toEqual(['template']);
  });

  it.each([
    ['with a message', true],
    ['with the template', false],
  ])(
    'is refused %s when the hold landed after the agent opened it',
    async (_how, windowOpen) => {
      const { store } = start(windowOpen);
      hide(store);
      await expect(share()).resolves.toMatchObject({
        sent: false,
        error: HIDDEN_LISTING_SEND_MESSAGE,
      });
      expect(h.sends).toEqual([]);
      expect(store.property_shares ?? []).toEqual([]);
    }
  );

  it.each([
    ['hidden', hide, HIDDEN_LISTING_SEND_MESSAGE],
    [
      'deleted',
      (store: Record<string, Row[]>) => {
        store.properties = [];
      },
      'This listing has been deleted, so it was not sent.',
    ],
    [
      'unreadable',
      () => {
        h.unreadChecks = 9;
      },
      'This listing could not be checked, so it was not sent. Try again.',
    ],
  ])(
    'stops after the photo when the listing is %s, and says the photo went',
    async (_how, act, reason) => {
      const { store } = start(true);
      h.afterSend = (count) => {
        if (count === 1) act(store);
      };
      await expect(share()).resolves.toMatchObject({
        sent: false,
        conversationId: THREAD,
        error: `${reason} ${PHOTO_GONE}`,
      });
      expect(h.sends.map((send) => send.kind)).toEqual(['media']);
      expect(store.property_shares ?? []).toEqual([]);
    }
  );

  it('does not fall back to the template once it is hidden', async () => {
    h.windowClosed = true;
    const shown = start(true);
    await expect(share()).resolves.toMatchObject({ channel: 'template' });
    expect(shown.store.property_shares).toHaveLength(1);

    h.sends = [];
    const { store } = start(true);
    h.afterSend = (count) => {
      if (count === 2) hide(store);
    };
    await expect(share()).resolves.toMatchObject({
      sent: false,
      error: `${HIDDEN_LISTING_SEND_MESSAGE} ${PHOTO_GONE}`,
    });
    expect(h.sends.map((send) => send.kind)).toEqual(['media', 'text']);
  });
});

describe('[SAF-005] a new lead on a hidden listing', () => {
  const template = {
    id: 't-1',
    account_id: ACCOUNT,
    name: 'listing_availability_notice',
    category: 'UTILITY',
    language: 'en_US',
    status: 'APPROVED',
    body_text:
      'Hi {{1}}, this is a status update on your property enquiry with {{2}}:\n\nProperty: {{3}}\nStatus: {{4}}',
  };

  it('hears it is not active, and never which listing it was', async () => {
    const { db } = seed(true);
    const outcome = await sendUnavailableListingReply({
      supabase: db,
      accountId: ACCOUNT,
      userId: USER,
      contactId: BUYER,
      conversationId: THREAD,
      leadName: 'Asha Rao',
      propertyId: LISTING,
    });
    expect(outcome).toBe('text');
    expect(toBuyer()[0].text).toContain('not actively listed at the moment');
    expect(JSON.stringify(toBuyer())).not.toMatch(IDENTIFYING);
  });

  it('gets the approved notice about "your enquiry" when the free-form window is closed', async () => {
    h.windowClosed = true;
    const { db } = seed(true, { message_templates: [template] });
    const outcome = await sendUnavailableListingReply({
      supabase: db,
      accountId: ACCOUNT,
      userId: USER,
      contactId: BUYER,
      conversationId: null,
      leadName: 'Asha Rao',
      propertyId: LISTING,
    });
    expect(outcome).toBe('template');
    const sent = toBuyer().at(-1)!;
    expect(sent.templateParams).toEqual([
      'Asha',
      'Acme Homes',
      'your enquiry',
      'Not actively listed',
    ]);
    expect(JSON.stringify(toBuyer())).not.toMatch(IDENTIFYING);
  });

  it('is approved without the listing being sent, and the agent sees why', async () => {
    const { db } = seed(true);
    const outcome = await tellApprovedLeadListingUnavailable({
      db,
      accountId: ACCOUNT,
      userId: USER,
      contactId: BUYER,
      contactName: 'Asha Rao',
      property: listing(true) as unknown as Property,
    });
    expect(outcome?.label).toBe('Hidden after a report');
    expect(toBuyer()).toHaveLength(1);
    expect(JSON.stringify(toBuyer())).not.toMatch(IDENTIFYING);

    const { db: open } = seed(false);
    await expect(
      tellApprovedLeadListingUnavailable({
        db: open,
        accountId: ACCOUNT,
        userId: USER,
        contactId: BUYER,
        contactName: 'Asha Rao',
        property: listing(false) as unknown as Property,
      })
    ).resolves.toBeNull();
  });
});

describe('[SAF-005] a deal whose listing is hidden', () => {
  const deal = (hidden: boolean): Row => ({
    id: 'deal-1',
    account_id: ACCOUNT,
    contact_id: BUYER,
    title: `Asha Rao, ${TITLE}`,
    stage: { name: 'Registration' },
    property: listing(hidden, { unit_no: '77' }),
  });

  it('is described to the buyer as their property', async () => {
    const open = seed(false, { deals: [deal(false)] });
    await expect(
      loadUpdateSources(open.db, ACCOUNT, 'deal-1')
    ).resolves.toMatchObject({
      property_label: 'Property No. 77',
      listing_hidden: false,
    });
    const hidden = seed(true, { deals: [deal(true)] });
    await expect(
      loadUpdateSources(hidden.db, ACCOUNT, 'deal-1')
    ).resolves.toMatchObject({
      property_label: 'your property',
      listing_hidden: true,
    });
  });

  it('sends the private link a buyer asked for without naming the listing', async () => {
    const run = async (hidden: boolean) => {
      h.sends = [];
      h.notified = [];
      const { db } = seed(hidden, {
        deals: [deal(hidden)],
        messages: [
          {
            id: 'msg-1',
            account_id: ACCOUNT,
            conversation_id: THREAD,
            message_id: 'wamid-1',
          },
        ],
        deal_update_recipients: [
          {
            id: 'rec-1',
            account_id: ACCOUNT,
            contact_id: BUYER,
            message_id: 'msg-1',
            update_id: 'upd-1',
            deal_id: 'deal-1',
            stakeholder_id: 'st-1',
            delivery_mode: 'template',
            status: 'sent',
            created_at: new Date().toISOString(),
            link_ttl_ms: null,
            link_otp_required: false,
            update: {
              id: 'upd-1',
              headline: 'Token received',
              body: null,
              snapshot: {
                milestones: [],
                events: [],
                progress: { done: 0, total: 0 },
              },
              supersedes_update_id: null,
            },
            stakeholder: {
              id: 'st-1',
              name: 'Asha Rao',
              email: null,
              side: 'buyer',
            },
          },
        ],
      });
      await handleUpdateNoticeReply({
        db,
        accountId: ACCOUNT,
        ownerUserId: USER,
        contact,
        conversationId: THREAD,
        contextMessageId: 'wamid-1',
        onTrack: true,
      });
      return String(toBuyer()[0]?.text);
    };
    expect(await run(false)).toContain(TITLE);
    const hidden = await run(true);
    expect(hidden).toContain('an update on your property from Acme Homes');
    expect(hidden).not.toMatch(IDENTIFYING);
    expect(h.notified[0].body).toContain(TITLE);
  });

  it('asks where the paperwork stands without naming the listing', async () => {
    const run = async (hidden: boolean) => {
      h.sends = [];
      seed(hidden, {
        journey_items: [
          {
            id: 'ji-1',
            account_id: ACCOUNT,
            contact_id: BUYER,
            property_id: LISTING,
            stage_id: 'stage-1',
            status: 'active',
          },
        ],
        messages: [
          {
            id: 'msg-1',
            conversation_id: THREAD,
            sender_type: 'customer',
            created_at: new Date().toISOString(),
          },
        ],
      });
      await handleClosingReply(
        { action: 'ask', itemId: 'ji-1' },
        ACCOUNT,
        USER,
        AGENT_THREAD
      );
      return JSON.stringify(toBuyer());
    };
    expect(await run(false)).toContain(TITLE);
    const hidden = await run(true);
    expect(hidden).toContain('your purchase');
    expect(hidden).not.toMatch(IDENTIFYING);
  });
});

describe('[SAF-005] an agent cannot send a hidden listing', () => {
  const target = (hidden: boolean) => ({
    contact,
    property: listing(hidden) as unknown as Property,
  });

  it('refuses the share, whichever route asked for it', async () => {
    seed(true);
    await expect(
      sendPropertyToContact({
        accountId: ACCOUNT,
        userId: USER,
        contactId: BUYER,
        contactName: 'Asha Rao',
        property: listing(true) as unknown as Property,
        message: `Have a look at ${TITLE}`,
      })
    ).resolves.toMatchObject({
      sent: false,
      error: HIDDEN_LISTING_SEND_MESSAGE,
    });
    expect(h.sends).toEqual([]);
  });

  it('refuses an interest check-in', async () => {
    const { db } = seed(true);
    await expect(
      sendPropertyInterestFollowUp({
        db,
        accountId: ACCOUNT,
        userId: USER,
        target: target(true),
      })
    ).resolves.toMatchObject({
      success: false,
      error: HIDDEN_LISTING_SEND_MESSAGE,
    });
    expect(h.sends).toEqual([]);
  });

  it('holds back a follow-up check-in and tells the agent why', async () => {
    seed(true);
    await handleFollowUpReply(
      { action: 'checkin', contactId: BUYER, propertyId: LISTING } as never,
      ACCOUNT,
      USER,
      AGENT_THREAD
    );
    expect(toBuyer()).toEqual([]);
    expect(toAgent()).toHaveLength(1);
    expect(toAgent()[0].text).toContain(
      `ConvoReal has hidden *${TITLE}* after a report`
    );
  });
});
