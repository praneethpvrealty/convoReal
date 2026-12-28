import { describe, it, expect } from 'vitest';
import {
  isOwnerContact,
  isTellMeMoreText,
  buildOwnerFallbackReply,
  buildOwnerReplyPrompt,
  replyUsesExpectedScript,
  resolveOwnerReplyLanguage,
  type OwnedListing,
  claimsSubscriptionChange,
  speaksAsBuyer,
  BUYER_CONTEXT_WINDOW_MS,
  asksWhoWeAre,
  buildOwnerIdentityReply,
} from './owner-reply';
import { decideSubjects, type SubjectThread } from '@/lib/learning/subject';
import type { OwnerDigest } from './owner-digest';

function listing(overrides?: Partial<OwnedListing>): OwnedListing {
  return {
    id: 'p1',
    title: '2400 Sq.Ft. Commercial Plot in HSR Sector 2',
    property_code: 'PROP-1006',
    type: 'Commercial Land',
    status: 'Available',
    location: 'HSR Layout, Bangalore',
    sublocality: 'HSR Sector 2',
    city: 'Bangalore',
    is_published: true,
    ...overrides,
  };
}

function digest(overrides?: Partial<OwnerDigest>): OwnerDigest {
  return {
    contactId: 'c1',
    name: 'Umapathy',
    properties: [
      {
        property_id: 'p1',
        title: '2400 Sq.Ft. Commercial Plot in HSR Sector 2',
        inquiries: 2,
        shortlisted: 1,
        visits: 0,
        views: 14,
        dropped: 0,
        drop_feedback: [],
      },
    ],
    ...overrides,
  };
}

describe('isOwnerContact', () => {
  it('treats owner-ish classifications as owners', () => {
    expect(isOwnerContact({ classification: 'Owner' })).toBe(true);
    expect(isOwnerContact({ classification: 'Seller' })).toBe(true);
    expect(isOwnerContact({ classification: 'Owner & Buyer' })).toBe(true);
    expect(isOwnerContact({ classification: 'Buyer' })).toBe(false);
    expect(isOwnerContact({ classification: 'Others' })).toBe(false);
    expect(isOwnerContact({})).toBe(false);
  });

  it('ignores the default pending consent but honors explicit decisions', () => {
    // Every contact has owner_digest_consent='pending' by default — that
    // alone must never classify a buyer as an owner.
    expect(
      isOwnerContact({
        classification: 'Buyer',
        owner_digest_consent: 'pending',
      })
    ).toBe(false);
    expect(isOwnerContact({ owner_digest_consent: 'granted' })).toBe(true);
    expect(isOwnerContact({ owner_digest_consent: 'declined' })).toBe(true);
  });

  it('treats digest-targeted contacts as owners', () => {
    expect(
      isOwnerContact({
        classification: 'Others',
        owner_digest_consent: 'pending',
        owner_digest_consent_requested_at: '2026-07-22T04:30:00Z',
      })
    ).toBe(true);
  });
});

describe('isTellMeMoreText', () => {
  it('matches the digest quick reply, case-insensitively', () => {
    expect(isTellMeMoreText('Tell me more')).toBe(true);
    expect(isTellMeMoreText('  tell me more ')).toBe(true);
    expect(isTellMeMoreText('tell me more about buyers')).toBe(false);
    expect(isTellMeMoreText('')).toBe(false);
    expect(isTellMeMoreText(null)).toBe(false);
  });
});

describe('owner reply language', () => {
  it('locks an English reply to the latest English owner message', () => {
    expect(resolveOwnerReplyLanguage('Please send details', 'hi', 'hi')).toBe(
      'en'
    );
    expect(
      replyUsesExpectedScript('Hi Swaroop, here are the details.', 'en')
    ).toBe(true);
    expect(replyUsesExpectedScript('नमस्ते Swaroop जी', 'en')).toBe(false);
  });

  it('detects supported Indian scripts before stored fallbacks', () => {
    expect(resolveOwnerReplyLanguage('कृपया विवरण भेजें', 'en', 'en')).toBe('hi');
    expect(resolveOwnerReplyLanguage('ದಯವಿಟ್ಟು ವಿವರ ಕಳುಹಿಸಿ', 'en', 'en')).toBe(
      'kn'
    );
    expect(resolveOwnerReplyLanguage('விவரங்களை அனுப்பவும்', 'en', 'en')).toBe(
      'ta'
    );
    expect(resolveOwnerReplyLanguage('దయచేసి వివరాలు పంపండి', 'en', 'en')).toBe(
      'te'
    );
    expect(resolveOwnerReplyLanguage('വിശദാംശങ്ങൾ അയയ്ക്കുക', 'en', 'en')).toBe(
      'ml'
    );
  });

  it('uses contact then account preference for language-neutral replies', () => {
    expect(resolveOwnerReplyLanguage('👍', 'mr', 'hi')).toBe('mr');
    expect(resolveOwnerReplyLanguage('1', null, 'kn')).toBe('kn');
  });
});

describe('buildOwnerFallbackReply', () => {
  it('names the listing so "which property?" is always answered', () => {
    const msg = buildOwnerFallbackReply('Umapathy G', [listing()], digest());
    expect(msg).toContain('Hi Umapathy');
    expect(msg).toContain('*2400 Sq.Ft. Commercial Plot in HSR Sector 2*');
    expect(msg).toContain('PROP-1006');
    expect(msg).toContain('HSR Sector 2, Bangalore');
    expect(msg).toContain('This week:');
    expect(msg).toContain('START UPDATES');
  });

  it('omits the activity line when there is none and caps the listing list', () => {
    const listings = ['A', 'B', 'C', 'D', 'E'].map((t, i) =>
      listing({ id: `p${i}`, title: t, property_code: null })
    );
    const msg = buildOwnerFallbackReply(null, listings, null);
    expect(msg).toContain('Hi there');
    expect(msg).not.toContain('This week:');
    expect(msg).toContain('…and 2 more.');
  });
});

describe('buildOwnerReplyPrompt', () => {
  it('grounds the AI with listings, activity, consent state and the question', () => {
    const prompt = buildOwnerReplyPrompt(
      'Umapathy',
      [listing()],
      digest(),
      'pending',
      'Which land are you talking about'
    );
    expect(prompt).toContain(
      '"2400 Sq.Ft. Commercial Plot in HSR Sector 2" (code PROP-1006)'
    );
    expect(prompt).toContain(
      '2 new enquiries, 1 prospects shortlisted, 14 showcase views'
    );
    expect(prompt).toContain('subscription: pending');
    expect(prompt).toContain('Which land are you talking about');
  });

  it('states when there is no tracked activity instead of leaving a gap to hallucinate into', () => {
    const prompt = buildOwnerReplyPrompt(
      'U',
      [listing()],
      null,
      'granted',
      'any update?'
    );
    expect(prompt).toContain('No fresh tracked activity this week.');
  });
});

describe('[CNV-007] claimsSubscriptionChange', () => {
  it('catches a reply that says a subscription was changed', () => {
    for (const reply of [
      'We have successfully processed your request. You have been unsubscribed from our updates.',
      'Done — you are now subscribed to weekly reports.',
      'Your preference has been updated.',
      'Your updates have been stopped.',
      "I've paused the activity updates for you.",
      'You will no longer receive these messages.',
    ]) {
      expect(claimsSubscriptionChange(reply), reply).toBe(true);
    }
  });

  it('lets an ordinary reply through', () => {
    expect(
      claimsSubscriptionChange(
        'Your listing is live on our showcase. Reply STOP UPDATES to pause these updates.'
      )
    ).toBe(false);
  });
});

describe('[CNV-012] speaksAsBuyer', () => {
  const ivcRoad = {
    id: 'ivc',
    title: '26 Gunta Corner Commercial Land on IVC Road',
    property_code: 'PROP-1290',
    status: 'Available',
  };
  const koramangala = {
    id: 'kor',
    title: '2 BHK Fully Furnished Apartment for Rent',
    property_code: 'PROP-1213',
    status: 'Available',
  };
  const now = Date.parse('2026-10-28T04:52:00Z');

  function photosThread(overrides?: Partial<SubjectThread>): SubjectThread {
    return {
      messages: [
        {
          sender: 'customer',
          text: 'pls send me site google location',
          at: '2026-10-28T04:52:00Z',
          messageId: 'in-1',
        },
        {
          sender: 'bot',
          text: 'Hi Natarajan, sharing the photos you requested for your property enquiry with Aryavarta Ventures:\n\nProperty: 26 Gunta Corner Commercial Land on IVC Road\nDetails: ₹11.05 Cr · 26 Gunta\nLocation: IVC Road, Bengaluru',
          at: '2026-10-28T04:49:00Z',
        },
      ],
      shares: [{ propertyId: 'ivc', at: '2026-10-28T04:49:00Z' }],
      candidates: [ivcRoad, koramangala],
      currentMessageId: 'in-1',
      ...overrides,
    };
  }

  it('hands an owner asking about a listing they enquired on to the buyer Q&A', () => {
    expect(speaksAsBuyer(photosThread(), ['kor'], now)).toBe(true);
  });

  it('keeps the owner reply when the latest listing in the thread is their own', () => {
    const thread = photosThread();
    thread.messages.splice(1, 0, {
      sender: 'bot',
      text: 'Weekly update on 2 BHK Fully Furnished Apartment for Rent (PROP-1213): 3 new enquiries.',
      at: '2026-10-28T04:50:00Z',
    });
    expect(speaksAsBuyer(thread, ['kor'], now)).toBe(false);
  });

  it('keeps the owner reply when no listing was ever sent to them', () => {
    expect(
      speaksAsBuyer(photosThread({ messages: [], shares: [] }), ['kor'], now)
    ).toBe(false);
  });

  it('keeps the owner reply after a digest that names none of the listings', () => {
    const digestAt = Date.parse('2026-10-28T04:50:00Z');
    const thread = photosThread();
    thread.messages.splice(1, 0, {
      sender: 'bot',
      text: '📊 *Your Property Update*\n\nHi Natarajan, here is the latest activity on your 2 listings (this week):',
      at: '2026-10-28T04:50:00Z',
    });
    expect(speaksAsBuyer(thread, ['kor'], now, digestAt)).toBe(false);
    expect(
      speaksAsBuyer(photosThread(), ['kor'], now, digestAt - 2 * 60 * 1000)
    ).toBe(true);
  });

  it('keeps the owner reply after an agent names their listing among others', () => {
    const thread = photosThread();
    thread.messages.splice(1, 0, {
      sender: 'agent',
      text: 'Natarajan, about PROP-1213 and the IVC Road land, let us talk today.',
      at: '2026-10-28T04:50:00Z',
    });
    expect(speaksAsBuyer(thread, ['kor'], now)).toBe(false);
  });

  describe('a broadcast that pitches a listing in prose', () => {
    const itPark = {
      id: 'itpark',
      title: 'IT Park for Sale in HAL Domlur',
      property_code: 'PROP-2645',
      status: 'Available',
    };
    const hollywood = {
      id: 'hollywood',
      title: '3710 Sqft corner plot in HOLLYWOOD TOWN, Devanahalli.',
      project: 'HOLLYWOOD TOWN',
      property_code: 'PROP-3151',
      status: 'Available',
      land_area: 3710,
      land_area_unit: 'Sq.Ft.',
    };
    const broadcast =
      'Hello Mr. Dhruv, here is an update from Aryavarta Ventures for you.\n\nWe have a new property listed in Hollywood Town measuring 3,710 sq ft. Please let us know if you would like more details or wish to arrange a site visit.\n\nReply to this message if you would like to know more, and we will get back to you.';
    const askedAt = Date.parse('2026-12-28T14:42:08Z');
    const digestAt = Date.parse('2026-12-22T04:30:39Z');
    const thread = (overrides?: Partial<SubjectThread>): SubjectThread => ({
      messages: [
        {
          sender: 'customer',
          text: 'Send me details',
          at: '2026-12-28T14:41:11Z',
          messageId: 'in-1',
        },
        { sender: 'agent', text: broadcast, at: '2026-12-28T14:39:29Z' },
      ],
      shares: [{ propertyId: 'old-share', at: '2026-11-18T04:55:41Z' }],
      candidates: [itPark, hollywood],
      currentMessageId: 'in-1',
      ...overrides,
    });

    it('answers an owner who replies to it as a buyer', () => {
      expect(speaksAsBuyer(thread(), ['itpark'], askedAt, digestAt)).toBe(true);
      expect(decideSubjects(thread())).toEqual(['hollywood']);
    });

    it('answers a quote of it as a buyer whatever was said since', () => {
      const quoting = thread({ quotedText: broadcast });
      quoting.messages.splice(1, 0, {
        sender: 'agent',
        text: 'Regarding your listing, IT Park for Sale in HAL Domlur (PROP-2645)',
        at: '2026-12-28T14:41:35Z',
      });
      expect(speaksAsBuyer(quoting, ['itpark'], askedAt, askedAt)).toBe(true);
      expect(decideSubjects(quoting)).toEqual(['hollywood']);
    });

    it('settles a project with several listings by the figure', () => {
      const sibling = {
        ...hollywood,
        id: 'sibling',
        title: '2400 Sqft plot in HOLLYWOOD TOWN',
        property_code: 'PROP-3152',
        land_area: 2400,
      };
      const candidates = [itPark, sibling, hollywood];
      expect(decideSubjects(thread({ candidates }))).toEqual(['hollywood']);
      expect(
        decideSubjects(thread({ candidates, quotedText: broadcast }))
      ).toEqual(['hollywood']);
    });

    it('never answers about their own listing when the quoted project is ambiguous', () => {
      const candidates = [itPark, hollywood, { ...hollywood, id: 'twin' }];
      const quoting = thread({ candidates, quotedText: broadcast });
      expect(speaksAsBuyer(quoting, ['itpark'], askedAt, digestAt)).toBe(true);
      expect(decideSubjects(quoting)).toEqual([]);
    });

    it('keeps the owner reply when it pitches their own listing or a digest followed it', () => {
      expect(speaksAsBuyer(thread(), ['hollywood'], askedAt, digestAt)).toBe(
        false
      );
      expect(
        speaksAsBuyer(
          thread({ quotedText: broadcast }),
          ['hollywood'],
          askedAt,
          digestAt
        )
      ).toBe(false);
      expect(speaksAsBuyer(thread(), ['itpark'], askedAt, askedAt)).toBe(false);
    });
  });

  it('lets a buyer context lapse after the window', () => {
    expect(
      speaksAsBuyer(
        photosThread(),
        ['kor'],
        Date.parse('2026-10-28T04:49:00Z') + BUYER_CONTEXT_WINDOW_MS + 1
      )
    ).toBe(false);
  });
});

describe('[CNV-014] an owner asking who we are', () => {
  it('recognises the question however it is put', () => {
    for (const text of [
      "Can I know your details please of  the same what's app number",
      'Your team means you developer Or the channel partner Or real estate representative',
      'Who are you?',
      'Which company is this',
      'who is this?',
      'Who’s this',
      'whos this',
      'What is your company name',
      'Your name please',
      'Please tell me your name and company name',
      'Who are you people? I never listed with anyone',
      'Are you a broker or the builder?',
    ]) {
      expect(asksWhoWeAre(text), text).toBe(true);
    }
    for (const text of [
      'Which land are you talking about',
      'any update?',
      'Who is that buyer who visited?',
      'Who is this buyer you mentioned',
      'Which company is the buyer from?',
      'I will come to your office tomorrow',
      'I sent your details to my brother yesterday',
      'You are the agent, you tell me what price it will fetch',
      'Put your name board on the site',
      'Who are you sending for the site visit?',
      'Can I send your details to the buyer directly?',
      'Please share your details with my lawyer',
      'Are you the agent who visited the site yesterday?',
      'Who are you showing the land to this week',
      'Hi we will discuss regarding the above property 2 Acre 4 guntas & 3 acre IVC road...call me after 10.00 a.m today',
    ]) {
      expect(asksWhoWeAre(text), text).toBe(false);
    }
  });

  it('answers with the agency, the agent and their number', () => {
    const reply = buildOwnerIdentityReply('Chamraju R', [listing()], {
      agencyName: 'Aryavarta Ventures',
      agentName: 'Praneeth',
      agentPhone: '919900000001',
    });
    expect(reply).toContain('Hi Chamraju');
    expect(reply).toContain('*Aryavarta Ventures*');
    expect(reply).toContain('real-estate brokerage');
    expect(reply).toContain('*Praneeth* — +919900000001');
    expect(reply).toContain('(PROP-1006)');
  });

  it('never leaves the agent blank when none is on file', () => {
    const reply = buildOwnerIdentityReply('Chamraju', [listing()], {});
    expect(reply).toContain('Your agent will follow up with you personally.');
    expect(reply).not.toContain('**');
  });

  it('gives the model the agency, the agent and the logged call-back', () => {
    const prompt = buildOwnerReplyPrompt(
      'Chamraju',
      [listing()],
      null,
      'granted',
      'call me after 10.00 a.m today',
      {
        agencyName: 'Aryavarta Ventures',
        agentName: 'Praneeth',
        agentPhone: '919900000001',
      },
      { filed: true, when: 'after 10:00 am today' }
    );
    expect(prompt).toContain('Our agency: Aryavarta Ventures');
    expect(prompt).toContain('Praneeth, phone +919900000001');
    expect(prompt).toContain(
      'Call-back: logged for Praneeth, requested time after 10:00 am today (IST).'
    );
  });

  it('tells the model not to promise a time when the call-back was not logged', () => {
    const prompt = buildOwnerReplyPrompt(
      'Chamraju',
      [listing()],
      null,
      'granted',
      'call me',
      {},
      { filed: false, when: null }
    );
    expect(prompt).toContain('could not be logged');
    expect(prompt).toContain('do not promise a time');
  });
});
