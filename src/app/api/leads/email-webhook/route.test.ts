import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

type MockRecord = Record<string, unknown>;

const contactUpdates: MockRecord[] = [];
const mockDb = {
  accountStatus: 'active',
  contacts: [] as MockRecord[],
  contact_property_inquiries: [] as MockRecord[],
  contact_tags: [] as MockRecord[],
  email_sync_logs: [] as MockRecord[],
  tags: [] as MockRecord[],
  property_portal_listings: [] as MockRecord[],
  properties: [
    {
      id: 'prop-123',
      title: 'Industrial Land in Bommasandra',
      type: 'Industrial Land',
      location: 'Bommasandra, Bangalore',
      bedrooms: null,
      area_sqft: 5000,
      price: 25000000, // 2.5 Cr
      property_code: 'IND123',
    },
  ] as MockRecord[],
  profiles: { user_id: 'user-456' },
  whatsapp_config: { account_id: 'acc-789' },
  email_sync_configs: { account_id: 'acc-789', is_active: true },
  existingContact: null as MockRecord | null,
  contact_notes: [] as MockRecord[],
  contactUpdateError: null as { message: string } | null,
};

const lifecycle = vi.hoisted(() => ({
  revive: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
}));
vi.mock('@/lib/contacts/lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/contacts/lifecycle')>()),
  reviveContact: (...args: unknown[]) => lifecycle.revive(...args),
}));

const journeyInterest = vi.hoisted(() => ({
  clear: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  record: vi.fn<
    (...args: unknown[]) => Promise<{ itemId: string; error: null }>
  >(async () => ({ itemId: 'ji-1', error: null })),
}));
vi.mock('@/lib/journey/lead-interest', () => ({
  clearJourneyLeadInterest: (...args: unknown[]) =>
    journeyInterest.clear(...args),
  recordJourneyLeadInterest: (...args: unknown[]) =>
    journeyInterest.record(...args),
}));

vi.mock('@/lib/supabase/admin', () => {
  const selectImpl = (table: string) => {
    if (table === 'accounts')
      return { data: { status: mockDb.accountStatus }, error: null };
    if (table === 'whatsapp_config')
      return { data: { account_id: 'acc-789' }, error: null };
    if (table === 'email_sync_configs')
      return { data: { account_id: 'acc-789', is_active: true }, error: null };
    if (table === 'profiles')
      return { data: { user_id: 'user-456' }, error: null };
    if (table === 'properties') return { data: mockDb.properties, error: null };
    if (table === 'property_portal_listings')
      return { data: mockDb.property_portal_listings[0] ?? null, error: null };
    if (table === 'contacts')
      return {
        data: mockDb.existingContact ? [mockDb.existingContact] : [],
        error: null,
      };
    return { data: null, error: null };
  };

  const mockSupabase = {
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
    from: vi.fn().mockImplementation((table) => {
      let propertyId: unknown;
      const builder = {
        then: (
          resolve: (value: {
            data: MockRecord | MockRecord[] | null;
            error: null;
          }) => unknown
        ) => Promise.resolve(selectImpl(table)).then(resolve),
        select: vi.fn().mockImplementation(() => builder),
        insert: vi.fn().mockImplementation((payload) => {
          const records = Array.isArray(payload) ? payload : [payload];
          const recordsWithId = records.map((r) => {
            const record = { id: `${table}-mock-id`, ...r };
            if (table === 'contacts') mockDb.contacts.push(record);
            if (table === 'email_sync_logs')
              mockDb.email_sync_logs.push(record);
            if (table === 'tags') mockDb.tags.push(record);
            if (table === 'contact_notes') mockDb.contact_notes.push(record);
            return record;
          });
          const chain = {
            select: vi.fn().mockImplementation(() => ({
              single: vi
                .fn()
                .mockResolvedValue({ data: recordsWithId[0], error: null }),
            })),
          };
          return chain;
        }),
        update: vi.fn().mockImplementation((patch: MockRecord) => {
          if (table !== 'contacts') return builder;
          contactUpdates.push(patch);
          return mockDb.contactUpdateError
            ? {
                eq: async () => ({
                  data: null,
                  error: mockDb.contactUpdateError,
                }),
              }
            : builder;
        }),
        upsert: vi.fn().mockImplementation((payload) => {
          if (table === 'contact_property_inquiries') {
            const records = Array.isArray(payload) ? payload : [payload];
            mockDb.contact_property_inquiries.push(...records);
          }
          if (table === 'contact_tags') {
            const records = Array.isArray(payload) ? payload : [payload];
            mockDb.contact_tags.push(...records);
          }
          return { data: null, error: null };
        }),
        delete: vi.fn().mockImplementation(() => builder),
        eq: vi.fn().mockImplementation((column: string, value: unknown) => {
          if (table === 'properties' && column === 'id') propertyId = value;
          return builder;
        }),
        or: vi.fn().mockImplementation(() => builder),
        in: vi.fn().mockImplementation(() => builder),
        order: vi.fn().mockImplementation(() => builder),
        limit: vi.fn().mockImplementation(() => builder),
        maybeSingle: vi.fn().mockImplementation(() => {
          if (table === 'contacts')
            return Promise.resolve({
              data: mockDb.existingContact,
              error: null,
            });
          if (table === 'properties' && propertyId !== undefined)
            return Promise.resolve({
              data: mockDb.properties.find((p) => p.id === propertyId) ?? null,
              error: null,
            });
          return Promise.resolve({ data: selectImpl(table).data, error: null });
        }),
        single: vi.fn().mockImplementation(() => {
          return Promise.resolve({ data: selectImpl(table).data, error: null });
        }),
      };
      return builder;
    }),
  };
  return {
    supabaseAdmin: () => mockSupabase,
  };
});

const dnsLookup = vi.fn();
vi.mock('node:dns/promises', () => ({
  lookup: (...args: unknown[]) => dnsLookup(...args),
}));

vi.mock('./auto-reply', () => ({
  sendAutoReply: vi
    .fn()
    .mockResolvedValue({ success: true, messageId: 'auto-reply-msg-id' }),
}));

vi.mock('./unavailable-listing', () => ({
  sendUnavailableListingReply: vi.fn().mockResolvedValue('available'),
}));

vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: vi.fn().mockResolvedValue(undefined),
}));

import {
  parsePortalLead,
  extractHousingUrls,
  resolvePhoneNumberFromUrl,
  resolveHousingPhone,
  decodeQuotedPrintable,
  decodeMimeSubject,
  parseMimeEmail,
  checkIsNonLeadEmail,
  stripOwnerSuffix,
  classificationFromNameSuffix,
  classifyPortalLead,
  isInquiryAboutOwnListing,
  isValidContactName,
  isUsableLocation,
  areaLabelFromListing,
  extractLeadPhone,
  checkLocationMatch,
  matchableSqft,
  interestFromTypeText,
  POST,
} from './route';
import { sendUnavailableListingReply } from './unavailable-listing';
import { sendAutoReply } from './auto-reply';

describe('Email Webhook Lead Parsing', () => {
  describe('parsePortalLead', () => {
    it('should parse Magicbricks emails correctly', () => {
      const subject =
        'Buyer has contacted you on Magicbricks for - Commercial Showroom';
      const body = `
        Dear Praneeth,
        A user is interested in your Property.
        Details of Contact Made:
        Name: S (Individual)
        Mobile: 9738622542
        Email: shreyasrvce@gmail.com
        Requirement: Commercial Showroom in Indiranagar
      `;
      const res = parsePortalLead(subject, body, '');
      expect(res.source).toBe('Magic Bricks');
      expect(res.name).toBe('S (Individual)');
      expect(res.phone).toBe('9738622542');
      expect(res.email).toBe('shreyasrvce@gmail.com');
      expect(res.requirementText).toBe('Commercial Showroom in Indiranagar');
    });

    it('should parse Magicbricks Industrial Land emails correctly', () => {
      const subject =
        'Hot Lead - Buyer has contacted you on Magicbricks for - Industrial Land for sale in Bommasandra';
      const body = `
        Dear Praneeth,
        A user is interested in your Property, ID 79221031: Industrial Land in Bommasandra, Bangalore.
        Details of Contact Made:
        Sender's Name: Pushpa (Individual)
        Mobile: 9740750397
        Email: pushpa9876@gmail.com
        Message: I am interested in your property.
        Please get in touch with me
      `;
      const res = parsePortalLead(subject, body, '');
      expect(res.source).toBe('Magic Bricks');
      expect(res.name).toBe('Pushpa (Individual)');
      expect(res.phone).toBe('9740750397');
      expect(res.email).toBe('pushpa9876@gmail.com');
      expect(res.propertyType).toBe('Industrial Land');
      expect(res.propertyLocation).toBe('Bommasandra');
    });

    it('does not read Housing subject-line boilerplate as the locality', () => {
      const subject = 'Housing - Lead interested in your property';
      const body = `
        Housing User would like to talk to you
        We have received a contact request from our user:
        Name: Housing User
        who would like to talk to you regarding your independent house:
        3 BHK Independent House
        Koramangala
        4200 sq. ft.
      `;
      const res = parsePortalLead(subject, body, '');
      expect(res.source).toBe('Housing');
      expect(res.propertyLocation).not.toBe('your property');
      expect(res.propertyLocation).toBeNull();
    });

    it('does not read the "Chat On WhatsApp" button as the locality', () => {
      const subject = 'Housing - Lead interested in your property';
      const body = `
        We have received a contact request from our user:
        Name: Veena Gupta
        Email: Send Email
        Contact: Call Now Chat On WhatsApp
        who would like to talk to you regarding your independent house:
        3 BHK Independent House
        Koramangala
        4200 sq. ft.
        ₹ 14.7 Cr
      `;
      const res = parsePortalLead(subject, body, '');
      expect(res.propertyLocation).not.toBe('On WhatsApp');
      expect(res.propertyLocation).toBeNull();
      expect(res.areaSqft).toBe(4200);
      expect(res.propertyPrice).toBe(147000000);
    });

    it('should parse 99acres emails correctly', () => {
      const subject = 'Property Advertisement Response';
      const body = `
        Dear PRANEETH KUMAR,
        You have received a response on 99acres.
        Details of the response:
        Name: Pavan
        Mobile: +91-9700364876
        Email: srivirinchi.kadiyala@gmail.com
        Requirements: 4 BHK Villa in HSR
      `;
      const res = parsePortalLead(subject, body, '');
      expect(res.source).toBe('99acres');
      expect(res.name).toBe('Pavan');
      expect(res.phone).toBe('+91-9700364876');
      expect(res.email).toBe('srivirinchi.kadiyala@gmail.com');
      expect(res.requirementText).toBe('4 BHK Villa in HSR');
    });

    it('should parse Housing.com emails with plain fallback', () => {
      const subject = 'Housing - Lead interested in your property';
      const body = `
        Name: Sreeramkrishna Krishna
        Phone: +91-9988776655
        Email: sreeram@example.com
      `;
      const res = parsePortalLead(subject, body, '');
      expect(res.source).toBe('Housing');
      expect(res.name).toBe('Sreeramkrishna Krishna');
      expect(res.phone).toBe('+91-9988776655');
      expect(res.email).toBe('sreeram@example.com');
    });

    it('should parse Housing.com emails with button text (Send Email, Call Now)', () => {
      const subject = 'Housing - Lead interested in your property';
      const html = `
        <div style="font-family: Arial;">
          <p>We have received a contact request:</p>
          <p>Name: Kg Subramanian (Owner)</p>
          <p>Email: <a href="mailto:kgsubramanian@gmail.com?subject=Inquiry">Send Email</a></p>
          <p>Contact: <a href="https://housing.com/leads/call?lead_id=12345">Call Now</a> <a href="https://housing.com/leads/whatsapp?lead_id=12345">Chat On WhatsApp</a></p>
          <p>Property ID: 20327451</p>
        </div>
      `;
      const body = `
        Name: Kg Subramanian (Owner)
        Email: Send Email
        Contact: Call Now Chat On WhatsApp
        Property ID: 20327451
      `;
      const res = parsePortalLead(subject, body, html);
      expect(res.source).toBe('Housing');
      expect(res.name).toBe('Kg Subramanian (Owner)');
      expect(res.email).toBe('kgsubramanian@gmail.com');
      // Phone should be empty here since it needs URL resolution
      expect(res.phone).toBe('');
    });

    it('should parse Housing.com email without falling back to URL/Property ID, and resolve phone via resolveHousingPhone', async () => {
      const subject = 'Housing - Lead interested in your property';
      const html = `
        <div style="font-family: Arial;">
          <p>Name: Md Shalam</p>
          <p>Email: <a href="mailto:support@housing.com?subject=Inquiry">Send Email</a></p>
          <p>Contact: <a href="https://pahal.housing.com/lead/cta/number?phone=+919731330512&userName=Md+Shalam">Call Now</a> <a href="https://pahal.housing.com/lead/cta/whatsapp?phone=+919731330512&userName=Md+Shalam">Chat On WhatsApp</a></p>
          <p>Property ID: 15782099</p>
        </div>
      `;
      const body = `
        Name: Md Shalam
        Email: Send Email
        Contact: Call Now Chat On WhatsApp
        Property ID: 15782099
        https://housing.com/leads/call?lead_id=15782099
      `;
      const res = parsePortalLead(subject, body, html);
      expect(res.source).toBe('Housing');
      expect(res.name).toBe('Md Shalam');
      // Phone should be empty or a suspended/suspicious value that will get resolved
      // Since the body has the URL, the fallback parser might pick it up, but it contains a '/' and 'http', so it will be ignored now!
      expect(res.phone).toBe('');

      const resolvedPhone = await resolveHousingPhone(html, body);
      expect(resolvedPhone).toBe('+919731330512');
    });
  });

  describe('extractHousingUrls', () => {
    it('should parse mailto, whatsapp and call now links from email HTML', () => {
      const html = `
        <div style="font-family: Arial;">
          <p>We have received a contact request:</p>
          <a href="mailto:sreeram@gmail.com?subject=Inquiry">Send Email</a>
          <a href="https://housing.com/leads/whatsapp?lead_id=12345">Chat On WhatsApp</a>
          <a href="https://housing.com/leads/call?lead_id=12345">Call Now</a>
        </div>
      `;
      const res = extractHousingUrls(html);
      expect(res.mailtoEmail).toBe('sreeram@gmail.com');
      expect(res.whatsappUrl).toBe(
        'https://housing.com/leads/whatsapp?lead_id=12345'
      );
      expect(res.callNowUrl).toBe(
        'https://housing.com/leads/call?lead_id=12345'
      );
    });
  });

  describe('resolvePhoneNumberFromUrl', () => {
    beforeEach(() => {
      vi.stubGlobal('fetch', vi.fn());
      dnsLookup.mockReset();
      dnsLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
      vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.mocked(console.error).mockRestore();
    });

    it('should extract phone number directly if present in the URL', async () => {
      const url = 'https://api.whatsapp.com/send?phone=919876543210&text=hello';
      const res = await resolvePhoneNumberFromUrl(url);
      expect(res).toBe('919876543210');
    });

    it('should follow redirect headers manually to extract number', async () => {
      const mockFetch = vi.fn().mockImplementation((url) => {
        if (url === 'https://housing.com/leads/whatsapp?lead_id=12345') {
          return Promise.resolve({
            status: 302,
            headers: new Headers({
              location: 'https://api.whatsapp.com/send?phone=919900112233',
            }),
          });
        }
        return Promise.reject(new Error('Unknown url'));
      });
      vi.stubGlobal('fetch', mockFetch);

      const res = await resolvePhoneNumberFromUrl(
        'https://housing.com/leads/whatsapp?lead_id=12345'
      );
      expect(res).toBe('919900112233');
    });

    it('follows the SES click tracker Housing wraps its links in, through the shortener', async () => {
      const tracker =
        'https://8czw49zf.r.ap-southeast-1.awstrack.me/L0/https:%2F%2Fhsng.co%2Fabc/1/0100';
      const mockFetch = vi.fn().mockImplementation((url) => {
        const location =
          url === tracker
            ? 'https://hsng.co/abc'
            : url === 'https://hsng.co/abc'
              ? 'https://housing.com/leads/whatsapp?lead_id=9'
              : 'https://api.whatsapp.com/send?phone=919900112233';
        return Promise.resolve({
          status: 302,
          headers: new Headers({ location }),
        });
      });
      vi.stubGlobal('fetch', mockFetch);

      expect(await resolvePhoneNumberFromUrl(tracker)).toBe('919900112233');
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it.each([
      ['the metadata address', 'http://169.254.169.254/latest/meta-data/'],
      ['an internal address', 'http://10.0.0.8:8080/admin'],
      ['localhost', 'http://localhost:6379/'],
      ['a file: URL', 'file:///etc/passwd'],
      ['a portal URL with credentials', 'https://a:b@housing.com/leads'],
      ['a host that is not a portal', 'https://evil.example.com/whatsapp'],
      ['a look-alike portal host', 'https://housing.com.evil.io/whatsapp'],
    ])('never requests %s', async (_label, url) => {
      const mockFetch = vi.fn();
      vi.stubGlobal('fetch', mockFetch);

      expect(await resolvePhoneNumberFromUrl(url)).toBeNull();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('never requests a portal host that resolves inside the network', async () => {
      dnsLookup.mockResolvedValue([{ address: '10.0.0.8', family: 4 }]);
      const mockFetch = vi.fn();
      vi.stubGlobal('fetch', mockFetch);

      expect(
        await resolvePhoneNumberFromUrl('https://housing.com/leads/call')
      ).toBeNull();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('does not follow a portal redirect that points off the allow-list', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        status: 302,
        headers: new Headers({
          location: 'http://169.254.169.254/latest/meta-data/',
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      expect(
        await resolvePhoneNumberFromUrl('https://housing.com/leads/call')
      ).toBeNull();
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][0]).toBe('https://housing.com/leads/call');
    });
  });

  describe('resolveHousingPhone', () => {
    beforeEach(() => {
      vi.stubGlobal('fetch', vi.fn());
      dnsLookup.mockReset();
      dnsLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('should resolve phone number from whatsapp redirect in HTML', async () => {
      const html = `<a href="https://housing.com/rd?id=555">Chat On WhatsApp</a>`;
      const mockFetch = vi.fn().mockResolvedValue({
        status: 302,
        headers: new Headers({
          location: 'https://api.whatsapp.com/send?phone=918887776665',
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const phone = await resolveHousingPhone(html, '');
      expect(phone).toBe('918887776665');
    });
  });

  describe('MIME & QP Decoders', () => {
    it('should decode MIME UTF-8 Q-encoded subject headers', () => {
      const input =
        '=?UTF-8?Q?=28Gmail_Forwarding_confirmation_=E2=80=93_Receive_mail_from?=';
      const decoded = decodeMimeSubject(input);
      expect(decoded).toContain('Gmail Forwarding confirmation');
    });

    it('should decode Quoted-Printable body text with soft breaks', () => {
      const input =
        'Confirmation code: =\r\n12345678\r\nTo confirm, click: https://mail.google.com/mail/f-=3D12345';
      const decoded = decodeQuotedPrintable(input);
      expect(decoded).toBe(
        'Confirmation code: 12345678\r\nTo confirm, click: https://mail.google.com/mail/f-=12345'
      );
    });
  });

  describe('99acres Fallback Parsing', () => {
    it('should parse 99acres email in block format without labels', () => {
      const subject = 'Fwd: Property Advertisement Response on 99acres';
      const body = `
        Details of the response
        Pavan
        srivirinchi.kadiyala@gmail.com
        +91-9700364876 (Verified)
      `;
      const res = parsePortalLead(subject, body, '');
      expect(res.source).toBe('99acres');
      expect(res.name).toBe('Pavan');
      expect(res.phone).toBe('+91-9700364876');
      expect(res.email).toBe('srivirinchi.kadiyala@gmail.com');
    });

    it('should ignore SMTP routing headers, received lines, and system sync emails', () => {
      const subject = 'Fwd: Property Advertisement Response on 99acres';
      const body = `
        Received: by cloudflare-email.net (cloudflare) id 85IrCefi6a5y
        To: lead-sync-4f1247de-269c-47c2-8974-36ef8f77f77d@leads.convoreal.com
        From: noreply@99acres.com
        
        Details of the response:
        Robert Smith
        robert@gmail.com
        +919876543210 (Verified)
      `;
      const res = parsePortalLead(subject, body, '');
      expect(res.source).toBe('99acres');
      expect(res.name).toBe('Robert Smith');
      expect(res.email).toBe('robert@gmail.com');
      expect(res.phone).toBe('+919876543210');
    });

    it('should parse 99acres email in block format without labels and without lead email', () => {
      const subject = 'Property Advertisement Response';
      const body = `
        Dear PRANEETH KUMAR
        You have received a response on Rs 17.5 Crore , Residential Land/Plot in Sector 6 HSR Layout (G69065068) on 99acres.com

        Details of the response
        M Naveen
        +91-9811122232 (Verified)
        Send Mail
      `;
      const res = parsePortalLead(subject, body, '');
      expect(res.source).toBe('99acres');
      expect(res.name).toBe('M Naveen');
      expect(res.phone).toBe('+91-9811122232');
      expect(res.phone.replace(/\D/g, '')).toBe('919811122232');
      expect(res.email).toBeNull();
    });

    // Both live failures this guards against are real: on 2026-08-06 two
    // 99acres responses were saved as contacts named ", Other in" and
    // ", Commercial Land/Inst. Land in", each with the advertisement's own
    // code as its phone number (+693313942, +89065520). The dealer who
    // actually responded was never recorded. The header sentence wraps
    // across lines in the HTML, so the code lands on a line of its own,
    // with no "Rs"/"received" left on it to disqualify it.
    it('reads the responder, not the advertisement code, when the header sentence wraps', () => {
      const subject =
        'Advertisement Response for Rs15 Crore, Other in  6th block Koramangala';
      const body = `
        Property Advertisement Response
        Dear PRANEETH KUMAR
        You have received a response on Rs15 Crore
        , Other in
        6th block Koramangala (C93313942) on
        99acres.com
        Details of the response
        Sheetal Sawarthia [DEALER]
        +91-9886155488 (Verified)
        Send Mail
      `;
      const res = parsePortalLead(subject, body, '');
      expect(res.phone.replace(/\D/g, '')).toBe('919886155488');
      expect(res.name).toBe('Sheetal Sawarthia [DEALER]');
      expect(stripOwnerSuffix(res.name)).toBe('Sheetal Sawarthia');
      expect(classificationFromNameSuffix(res.name)).toBe('Agent');
    });

    it('keeps a name that merely contains a stop-word as a substring', () => {
      const subject = 'Property Advertisement Response';
      const body = `
        Details of the response
        Abhishek Rathi
        +91-9886155488 (Verified)
      `;
      // "Abhishek" and "Rathi" both contain "hi"; as a bare substring test
      // that threw the name away and saved the lead as "Portal Lead".
      expect(parsePortalLead(subject, body, '').name).toBe('Abhishek Rathi');
    });
  });

  describe('extractLeadPhone', () => {
    it('takes a real number, with or without a country code', () => {
      expect(extractLeadPhone('+91-9886155488 (Verified)')).toBe(
        '+91-9886155488'
      );
      expect(extractLeadPhone('9886155488')).toBe('9886155488');
      expect(extractLeadPhone('Mobile 098 8615 5488')).toBe('098 8615 5488');
    });

    it('refuses an advertisement or listing code', () => {
      expect(
        extractLeadPhone('6th block Koramangala (C93313942) on')
      ).toBeNull();
      expect(extractLeadPhone('Dollars Colony (C89065520)')).toBeNull();
      expect(extractLeadPhone('Property ID 20327451')).toBeNull();
    });

    it('refuses money and area, however long the number', () => {
      expect(extractLeadPhone('₹1,50,00,00,000')).toBeNull();
      expect(extractLeadPhone('Rs 15 Crore')).toBeNull();
      expect(extractLeadPhone('4200 sq. ft.')).toBeNull();
    });

    it('refuses a run of digits too short to be a subscriber number', () => {
      expect(extractLeadPhone('693313942')).toBeNull();
      expect(extractLeadPhone('89065520')).toBeNull();
    });
  });

  describe('parseMimeEmail', () => {
    it('should parse raw multipart MIME emails with boundary', () => {
      const rawEmail = `
Received: from mail.example.com
Content-Type: multipart/alternative; boundary="boundary-123"
Subject: =?UTF-8?Q?Test_Subject?=

--boundary-123
Content-Type: text/plain; charset=UTF-8
Content-Transfer-Encoding: quoted-printable

Hello plain text.

--boundary-123
Content-Type: text/html; charset=UTF-8
Content-Transfer-Encoding: quoted-printable

<h1>Hello HTML</h1>

--boundary-123--
      `.trim();

      const parsed = parseMimeEmail(rawEmail);
      expect(parsed.text.trim()).toBe('Hello plain text.');
      expect(parsed.html.trim()).toBe('<h1>Hello HTML</h1>');
    });
  });

  describe('checkIsNonLeadEmail', () => {
    it('should not filter out legitimate lead emails containing real estate keywords like sale, offer, or deal', () => {
      const subject1 =
        'Hot Lead - Buyer has contacted you on Magicbricks for - Industrial Land for sale in Bommasandra';
      const sender1 = 'MagicBricks <info@magicbricks.com>';
      expect(checkIsNonLeadEmail(subject1, sender1)).toBe(false);

      const subject2 = 'Buyer has contacted you for 3BHK flat resale';
      const sender2 = '99acres <services@99acres.com>';
      expect(checkIsNonLeadEmail(subject2, sender2)).toBe(false);

      const subject3 = 'New offer received on Property ID 12345';
      const sender3 = 'MagicBricks <info@magicbricks.com>';
      expect(checkIsNonLeadEmail(subject3, sender3)).toBe(false);
    });

    it('should exempt legitimate portal senders from noreply/no-reply sender filtering', () => {
      const subject = 'Housing - Lead interested in your property';
      const sender = 'noreply@housing-mailer.com';
      expect(checkIsNonLeadEmail(subject, sender)).toBe(false);

      const subject2 = 'Fwd: Property Advertisement Response on 99acres';
      const sender2 = 'noreply@99acres.com';
      expect(checkIsNonLeadEmail(subject2, sender2)).toBe(false);
    });

    it('should correctly filter out actual system notifications and marketing blasts', () => {
      expect(
        checkIsNonLeadEmail('Your password was updated', 'noreply@somebank.com')
      ).toBe(true);
      expect(
        checkIsNonLeadEmail('Account security notification', 'info@service.com')
      ).toBe(true);
      expect(
        checkIsNonLeadEmail('Magicbricks Weekly Digest', 'info@magicbricks.com')
      ).toBe(true);
      expect(
        checkIsNonLeadEmail('Flash Sale! Save 50% now', 'marketing@deals.com')
      ).toBe(true);
      expect(
        checkIsNonLeadEmail(
          'Exclusive Offer for subscribers',
          'promo@service.com'
        )
      ).toBe(true);
    });

    // The portals' listing-lifecycle mail is not a lead — it announces the
    // agent's OWN ad being posted, reviewed, made live or refreshed, and
    // Housing's variant even quotes the agent's registered phone number,
    // which the extractor would otherwise file as a buyer. Driven by the
    // real samples in __fixtures__ so a re-worded template shows up here.
    it('filters every listing-lifecycle fixture out of the lead path', () => {
      const fixtures = readdirSync(join(__dirname, '__fixtures__')).filter(
        (f) => f.endsWith('.txt')
      );
      expect(fixtures.length).toBeGreaterThan(0);
      for (const file of fixtures) {
        const raw = readFileSync(join(__dirname, '__fixtures__', file), 'utf8');
        const [subject, , fromLine] = raw.split('\n');
        const sender =
          fromLine?.match(/<([^>]+)>/)?.[1] ??
          fromLine?.replace(/^From:\s*/, '') ??
          '';
        expect(
          checkIsNonLeadEmail(subject, sender),
          `${file}: "${subject}"`
        ).toBe(true);
      }
    });
  });

  describe('stripOwnerSuffix', () => {
    it('should strip owner and individual role suffixes from contact names', () => {
      expect(stripOwnerSuffix('Kg Subramanian (Owner)')).toBe('Kg Subramanian');
      expect(stripOwnerSuffix('Pushpa (Individual)')).toBe('Pushpa');
      expect(stripOwnerSuffix('Robert Smith (Agent)')).toBe('Robert Smith');
      expect(stripOwnerSuffix('John Doe (Buyer)')).toBe('John Doe');
      expect(stripOwnerSuffix('No Suffix')).toBe('No Suffix');
    });
  });

  describe('classificationFromNameSuffix', () => {
    it('maps a "(Broker)" suffix to Agent classification', () => {
      expect(classificationFromNameSuffix('Jaffar (Broker)')).toBe('Agent');
    });

    it('maps each recognized role suffix to its classification', () => {
      expect(classificationFromNameSuffix('Kg Subramanian (Owner)')).toBe(
        'Owner'
      );
      expect(classificationFromNameSuffix('Acme Builders (Developer)')).toBe(
        'Developer'
      );
      expect(classificationFromNameSuffix('Acme Builders (Builder)')).toBe(
        'Developer'
      );
      expect(classificationFromNameSuffix('Robert Smith (Agent)')).toBe(
        'Agent'
      );
      expect(classificationFromNameSuffix('Some Landlord (Landlord)')).toBe(
        'Owner'
      );
      expect(classificationFromNameSuffix('A Seller (Seller)')).toBe('Seller');
      expect(classificationFromNameSuffix('Pushpa (Individual)')).toBe('Buyer');
      expect(classificationFromNameSuffix('John Doe (Buyer)')).toBe('Buyer');
      expect(classificationFromNameSuffix('A Tenant (Tenant)')).toBe('Buyer');
      expect(classificationFromNameSuffix('A Customer (Customer)')).toBe(
        'Buyer'
      );
    });

    it('returns null when there is no role suffix, so the caller can apply its own default', () => {
      expect(classificationFromNameSuffix('No Suffix')).toBeNull();
      expect(classificationFromNameSuffix('')).toBeNull();
    });
  });

  describe('classifyPortalLead', () => {
    // The Housing email that misclassified M L Srivastava: "(Owner)"
    // is the inquirer's PORTAL account type, but they are asking about
    // the recipient's own plot — for this deal they are a buyer.
    const housingInquiryEmail = `
      Hi Price,
      We have received a contact request from our user:
      Name: M L Srivastava (Owner)
      who would like to talk to you regarding your plot:
      Residential Plot
      Devanahalli
      4200 sq. ft.
      ₹ 4.4 Cr
      Property ID: 17443808
      They are awaiting your reponse, please connect with them.
    `;

    it('classifies an "(Owner)"-suffixed inquirer about YOUR listing as a Buyer', () => {
      expect(
        classifyPortalLead('M L Srivastava (Owner)', housingInquiryEmail)
      ).toBe('Buyer');
    });

    it('collapses all ownership-type suffixes to Buyer on own-listing inquiries', () => {
      const ctx = 'A user is interested in your Property.';
      expect(classifyPortalLead('X (Owner)', ctx)).toBe('Buyer');
      expect(classifyPortalLead('X (Landlord)', ctx)).toBe('Buyer');
      expect(classifyPortalLead('X (Seller)', ctx)).toBe('Buyer');
      expect(classifyPortalLead('Acme (Developer)', ctx)).toBe('Buyer');
      expect(classifyPortalLead('Acme (Builder)', ctx)).toBe('Buyer');
    });

    it('keeps Agent classification even on own-listing inquiries — knowing the inquirer is an agent is real signal', () => {
      expect(classifyPortalLead('Jaffar (Broker)', housingInquiryEmail)).toBe(
        'Agent'
      );
      expect(
        classifyPortalLead('Robert Smith (Agent)', housingInquiryEmail)
      ).toBe('Agent');
    });

    it('keeps the suffix mapping when the email is NOT an inquiry about your own listing', () => {
      const ownerLeadEmail =
        'An owner has posted a new property for sale in Devanahalli. Name: Kg Subramanian (Owner)';
      expect(classifyPortalLead('Kg Subramanian (Owner)', ownerLeadEmail)).toBe(
        'Owner'
      );
    });

    it('returns null when there is no role suffix', () => {
      expect(classifyPortalLead('No Suffix', housingInquiryEmail)).toBeNull();
    });
  });

  describe('isInquiryAboutOwnListing', () => {
    it('detects the Housing "contact request from our user" phrasing', () => {
      expect(
        isInquiryAboutOwnListing(
          'We have received a contact request from our user'
        )
      ).toBe(true);
    });

    it('detects "regarding your <property-type>" phrasing', () => {
      expect(
        isInquiryAboutOwnListing(
          'who would like to talk to you regarding your plot:'
        )
      ).toBe(true);
      expect(isInquiryAboutOwnListing('is interested in your Property')).toBe(
        true
      );
      expect(
        isInquiryAboutOwnListing('enquiry for your villa in Whitefield')
      ).toBe(true);
    });

    it('does not fire on owner-lead marketplace emails', () => {
      expect(
        isInquiryAboutOwnListing('An owner has posted a new property for sale')
      ).toBe(false);
      expect(isInquiryAboutOwnListing('')).toBe(false);
    });
  });

  describe('isValidContactName', () => {
    it('accepts upper-cased personal names portals send verbatim', () => {
      expect(isValidContactName('ADH')).toBe(true);
      expect(isValidContactName('KARTHIK')).toBe(true);
      expect(isValidContactName('SYED THANVEER')).toBe(true);
    });

    it('rejects the masks portals send instead of a name', () => {
      expect(isValidContactName('Mbuser')).toBe(false);
      expect(isValidContactName('USER')).toBe(false);
      expect(isValidContactName('Housing User')).toBe(false);
    });

    it('rejects company names regardless of casing', () => {
      expect(isValidContactName('SBS PROPERTIES')).toBe(false);
      expect(isValidContactName('VK GROUPS PVT LTD')).toBe(false);
      expect(isValidContactName('Anand Builders & Developers')).toBe(false);
    });

    it('still rejects junk, marketing text, and numeric noise', () => {
      expect(isValidContactName('')).toBe(false);
      expect(isValidContactName('A')).toBe(false);
      expect(isValidContactName('=0A =')).toBe(false);
      expect(isValidContactName('https://example.com')).toBe(false);
      expect(isValidContactName('Exclusive savings inside')).toBe(false);
      expect(isValidContactName('9876543210')).toBe(false);
    });
  });

  describe('isUsableLocation', () => {
    it('rejects subject-line boilerplate read as a locality', () => {
      expect(isUsableLocation('your property')).toBe(false);
      expect(isUsableLocation('His property search')).toBe(false);
      expect(isUsableLocation('the listing')).toBe(false);
      expect(isUsableLocation('property')).toBe(false);
      expect(isUsableLocation('')).toBe(false);
    });

    it('accepts real localities', () => {
      expect(isUsableLocation('Koramangala')).toBe(true);
      expect(isUsableLocation('HSR')).toBe(true);
      expect(isUsableLocation('Bommasandra')).toBe(true);
      expect(isUsableLocation('Sector 6 HSR Layout')).toBe(true);
      expect(isUsableLocation('Landmark Colony')).toBe(true);
    });
  });

  describe('areaLabelFromListing', () => {
    it('prefers the agent-entered sublocality', () => {
      expect(
        areaLabelFromListing({
          location:
            'WJGP+87H Classic Property Developers, 1st Block Koramangala, Bengaluru',
          sublocality: 'Koramangala 1st block',
        })
      ).toBe('Koramangala 1st block');
    });

    it('skips a plus-code segment instead of filing it as an area', () => {
      expect(
        areaLabelFromListing({
          location:
            'WJGP+87H Classic Property Developers, 1st Block Koramangala, HSR Layout 5th Sector, Bengaluru, Karnataka 560034',
          sublocality: null,
        })
      ).toBe('1st Block Koramangala');
    });

    it('[CTM-010] skips a door number or street at the head of the address', () => {
      expect(
        areaLabelFromListing({
          location: '#365, 24th Main, JP Nagar 6th Phase, Bengaluru',
          sublocality: null,
        })
      ).toBe('JP Nagar 6th Phase');
      expect(
        areaLabelFromListing({
          location: 'Sector, HSR Layout, Bengaluru',
          sublocality: 'Block',
        })
      ).toBe('HSR Layout');
    });

    it('keeps a plain address line working', () => {
      expect(
        areaLabelFromListing({
          location: 'Kudlu, SJR Blue waters, Bangalore, Karnataka',
          sublocality: null,
        })
      ).toBe('Kudlu');
    });

    it('returns null when nothing usable remains', () => {
      expect(
        areaLabelFromListing({ location: null, sublocality: null })
      ).toBeNull();
      expect(
        areaLabelFromListing({ location: 'WJGP+87H', sublocality: '  ' })
      ).toBeNull();
    });
  });

  describe('checkLocationMatch', () => {
    it('should match exact locations', () => {
      expect(checkLocationMatch('HSR Layout', 'HSR Layout, Bangalore')).toBe(
        true
      );
      expect(checkLocationMatch('JP Nagar', 'JP Nagar')).toBe(true);
    });

    it('should normalize Roman numerals to Arabic numbers', () => {
      expect(
        checkLocationMatch('Surya City Phase II', 'Surya City Phase 2')
      ).toBe(true);
      expect(checkLocationMatch('Phase I', 'Phase 1')).toBe(true);
    });

    it('should match using token overlap regardless of word order', () => {
      expect(
        checkLocationMatch(
          'Surya City Phase II',
          '#365, Sector C, Phase 2 Surya City'
        )
      ).toBe(true);
      expect(
        checkLocationMatch('Phase 2 Surya City', 'Surya City Phase II')
      ).toBe(true);
    });

    it('should return false for unrelated locations', () => {
      expect(checkLocationMatch('HSR Layout', 'JP Nagar 2nd Phase')).toBe(
        false
      );
      expect(checkLocationMatch('Whitefield', 'Electronic City')).toBe(false);
    });

    it('matches a locality held only in sublocality', () => {
      expect(checkLocationMatch('Koramangala', 'Koramangala 1st block')).toBe(
        true
      );
      expect(checkLocationMatch('Koramangala', 'BTM Layout')).toBe(false);
    });
  });

  describe('matchableSqft', () => {
    it('falls back to land_area when a house or plot has no built-up area', () => {
      expect(
        matchableSqft({
          area_sqft: null,
          land_area: 4200,
          land_area_unit: 'Sq.Ft.',
        })
      ).toBe(4200);
    });

    it('converts non-sqft land units', () => {
      expect(
        matchableSqft({ area_sqft: null, land_area: 1, land_area_unit: 'Acre' })
      ).toBe(43560);
    });

    it('prefers the built-up area when both are recorded', () => {
      expect(
        matchableSqft({
          area_sqft: 1800,
          land_area: 4200,
          land_area_unit: 'Sq.Ft.',
        })
      ).toBe(1800);
    });

    it('is null when the listing records no size at all', () => {
      expect(
        matchableSqft({
          area_sqft: null,
          land_area: null,
          land_area_unit: null,
        })
      ).toBeNull();
    });
  });

  describe('interestFromTypeText', () => {
    it('does not read a BHK count on a villa or house as a flat inquiry', () => {
      expect(interestFromTypeText('4 BHK Villa in HSR')).toBe('Villa');
      expect(
        interestFromTypeText('3 BHK Independent House in Koramangala')
      ).toBe('Residential House');
    });

    it('maps villas and houses to their own interests, not Vacant building', () => {
      expect(interestFromTypeText('Villa')).toBe('Villa');
      expect(interestFromTypeText('Residential House')).toBe(
        'Residential House'
      );
      expect(interestFromTypeText('Farm House')).toBe('Farm House');
      expect(interestFromTypeText('Rental building with some ROI')).toBe(
        'Vacant building'
      );
    });

    it('keeps the generic catch-all for plain flat inquiries', () => {
      expect(interestFromTypeText('2 BHK flat')).toBe('Flat/ Apartment');
      expect(interestFromTypeText('Builder Floor Apartment')).toBe(
        'Flat/ Apartment'
      );
      expect(interestFromTypeText('Penthouse')).toBe('Penthouse');
    });

    it('recognises plots without tripping on site visits, websites or landmarks', () => {
      expect(interestFromTypeText('30x40 site in Sarjapur')).toBe(
        'Vacant plot'
      );
      expect(interestFromTypeText('Residential Land/ Plot')).toBe(
        'Vacant plot'
      );
      expect(interestFromTypeText('Please arrange a site visit')).toBeNull();
      expect(
        interestFromTypeText('saw it on your website near the landmark')
      ).toBeNull();
    });

    it('keeps commercial and industrial precedence', () => {
      expect(interestFromTypeText('Warehouse/ Godown')).toBe('Industrial');
      expect(interestFromTypeText('Commercial Office Space')).toBe(
        'Commercial'
      );
    });
  });

  describe('POST Webhook Endpoint', () => {
    beforeEach(() => {
      process.env.LEADS_WEBHOOK_TOKEN = 'test-token';
      mockDb.contacts = [];
      mockDb.contact_property_inquiries = [];
      mockDb.contact_tags = [];
      mockDb.property_portal_listings = [];
      vi.mocked(sendUnavailableListingReply).mockClear();
      vi.mocked(sendAutoReply).mockClear();
      mockDb.email_sync_logs = [];
      // reset properties to initial state
      mockDb.properties = [
        {
          id: 'prop-123',
          title: 'Industrial Land in Bommasandra',
          type: 'Industrial Land',
          location: 'Bommasandra, Bangalore',
          bedrooms: null,
          area_sqft: 5000,
          price: 25000000, // 2.5 Cr
          property_code: 'IND123',
        },
      ];
    });

    it('should process a Magicbricks Industrial Land lead, match with properties, extract preferences and auto-tag', async () => {
      const payload = {
        subject:
          'Hot Lead - Buyer has contacted you on Magicbricks for - Industrial Land for sale in Bommasandra',
        from: 'MagicBricks <info@magicbricks.com>',
        text: `
          Dear Praneeth,
          A user is interested in your Property, ID 79221031: Industrial Land in Bommasandra, Bangalore.
          Details of Contact Made:
          Sender's Name: Pushpa (Individual)
          Mobile: 9740750397
          Email: pushpa9876@gmail.com
          Message: I am interested in your property.
          Please get in touch with me
        `,
      };

      const req = new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      const response = await POST(req);
      expect(response.status).toBe(200);

      // Verify contact was inserted
      expect(mockDb.contacts.length).toBe(1);
      const contact = mockDb.contacts[0];
      expect(contact.name).toBe('Pushpa');
      expect(contact.phone).toBe('+919740750397');
      expect(contact.email).toBe('pushpa9876@gmail.com');

      // Preferences read off the listing are inferred, not stated: they
      // land in the pref_* columns so the UI shows them as AI-derived.
      expect(contact.max_budget).toBeNull();
      expect(contact.pref_budget_max).toBe(25000000); // 2.5 Cr from property
      // [INB-029] Recorded as the enquiry's anchor, so matching reads it
      // as a ceiling rather than a stated budget with a floor.
      expect(contact.pref_budget_anchor).toBe(25000000);
      expect(contact.pref_areas).toContain('Bommasandra');
      expect(contact.property_interests).toContain('Industrial');

      // Verify contact was associated with the property
      expect(mockDb.contact_property_inquiries.length).toBe(1);
      expect(mockDb.contact_property_inquiries[0].property_id).toBe('prop-123');
      expect(sendUnavailableListingReply).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'acc-789',
          userId: 'user-456',
          leadName: 'Pushpa',
          propertyId: 'prop-123',
        })
      );

      // Verify tags were assigned correctly
      expect(mockDb.contact_tags.length).toBeGreaterThan(0);

      // The sync log records what was asked for next to what was picked,
      // so a wrong match is reviewable without the mailbox (migration 200).
      const log = mockDb.email_sync_logs.at(-1) as Record<string, unknown>;
      expect(log.matched_property_id).toBe('prop-123');
      expect(log.match_score).toBeGreaterThanOrEqual(2);
      expect(log.parsed_property_type).toBe('Industrial Land');
      expect(log.parsed_location).toBe('Bommasandra');
      expect(String(log.body_preview).length).toBeGreaterThan(200);
    });

    it('should parse 99acres lead, match with HSR property and assign tags', async () => {
      // Add a property in HSR Layout
      mockDb.properties.push({
        id: 'prop-456',
        title: '4 BHK Villa in HSR Layout',
        type: 'Villa',
        location: 'HSR Layout, Bangalore',
        bedrooms: 4,
        area_sqft: 3500,
        price: 45000000, // 4.5 Cr
        property_code: 'VIL456',
      });

      const payload = {
        subject: 'Property Advertisement Response',
        from: '99acres <noreply@99acres.com>',
        text: `
          Dear PRANEETH KUMAR,
          You have received a response on 99acres.
          Details of the response:
          Name: Syed Thanveer
          Mobile: +91-6381139611
          Email: thanveer@gmail.com
          Requirements: 4 BHK Villa in HSR
        `,
      };

      const req = new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      const response = await POST(req);
      expect(response.status).toBe(200);

      expect(mockDb.contacts.length).toBe(1);
      const contact = mockDb.contacts[0];
      expect(contact.name).toBe('Syed Thanveer');
      expect(contact.phone).toBe('+916381139611');
      // The listing's price is an inquired-at price point, not a stated
      // budget; "HSR" was stated in the requirement text itself.
      expect(contact.max_budget).toBeNull();
      expect(contact.pref_budget_max).toBe(45000000); // 4.5 Cr from property
      expect(contact.pref_budget_anchor).toBe(45000000);
      expect(contact.areas_of_interest).toContain('HSR');
      expect(contact.property_interests).toContain('Villa');
      // "4 BHK Villa" is not a flat inquiry, and a villa is not a vacant building
      expect(contact.property_interests).not.toContain('Flat/ Apartment');
      expect(contact.property_interests).not.toContain('Vacant building');

      // Verify contact was associated with the property
      expect(mockDb.contact_property_inquiries.length).toBe(1);
      expect(mockDb.contact_property_inquiries[0].property_id).toBe('prop-456');

      // Verify tags were assigned correctly
      expect(mockDb.contact_tags.length).toBeGreaterThan(0);
    });

    it('keeps a budget the buyer stated themselves in the explicit field', async () => {
      mockDb.properties.push({
        id: 'prop-456',
        title: '4 BHK Villa in HSR Layout',
        type: 'Villa',
        location: 'HSR Layout, Bangalore',
        bedrooms: 4,
        area_sqft: 3500,
        price: 45000000,
        property_code: 'VIL456',
      });

      const payload = {
        subject: 'Property Advertisement Response',
        from: '99acres <noreply@99acres.com>',
        text: `
          Dear PRANEETH KUMAR,
          You have received a response on 99acres.
          Details of the response:
          Name: Syed Thanveer
          Mobile: +91-6381139611
          Email: thanveer@gmail.com
          Requirements: 4 BHK Villa in HSR, budget 5 Cr
        `,
      };

      const req = new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      const response = await POST(req);
      expect(response.status).toBe(200);

      const contact = mockDb.contacts[0];
      expect(contact.max_budget).toBe(50000000); // buyer wrote "budget 5 Cr"
    });

    it('captures a Housing lead whose name the portal masked, instead of dropping it', async () => {
      const payload = {
        subject: 'Housing - Lead interested in your property',
        from: '"Housing.com" <noreply@housing-mailer.com>',
        text: [
          'Housing User would like to talk to you',
          'We have received a contact request from our user:',
          'Name: Housing User',
          'Email:',
          'Contact:',
          'Call Now',
          'Chat On WhatsApp',
          'who would like to talk to you regarding your independent house:',
          '3 BHK Independent House',
          'Koramangala',
          '4200 sq. ft.',
        ].join('\n'),
        html: '<a href="https://wa.me/919876543210">Chat On WhatsApp</a>',
      };

      const req = new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      const response = await POST(req);
      expect(response.status).toBe(200);

      // The number is the part that matters and it survived.
      expect(mockDb.contacts.length).toBe(1);
      const contact = mockDb.contacts[0];
      expect(contact.phone).toBe('+919876543210');
      expect(contact.name).toBe('Housing Lead');
      expect(contact.status).toBe('pending_review');

      // The masked name is preserved in the audit trail, not the contact.
      const log = mockDb.email_sync_logs.at(-1) as Record<string, string>;
      expect(log.status).toBe('success');
      expect(log.error_message).toContain('Housing User');

      // Subject boilerplate must not become an area of interest.
      expect((contact.areas_of_interest as string[]) ?? []).not.toContain(
        'Your property'
      );
      expect((contact.pref_areas as string[]) ?? []).not.toContain(
        'Your property'
      );
    });

    it('never requests a link in a lead email that points inside the network', async () => {
      const mockFetch = vi.fn();
      vi.stubGlobal('fetch', mockFetch);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const payload = {
        subject: 'Housing - Lead interested in your property',
        from: '"Housing.com" <noreply@housing-mailer.com>',
        text: [
          'Test Buyer would like to talk to you',
          'We have received a contact request from our user:',
          'Name: Test Buyer',
          'Email:',
          'Contact:',
          'Call Now',
          'Chat On WhatsApp',
          'who would like to talk to you regarding your independent house:',
          '3 BHK Independent House',
          'Koramangala',
        ].join('\n'),
        html: [
          '<a href="http://169.254.169.254/latest/meta-data/whatsapp">Chat On WhatsApp</a>',
          '<a href="http://10.0.0.8:8080/call">Call Now</a>',
        ].join(''),
      };

      const req = new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      const response = await POST(req);

      expect(response.status).toBeLessThan(500);
      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockDb.contacts).toHaveLength(0);

      errorSpy.mockRestore();
      vi.unstubAllGlobals();
    });

    it('does not file a Koramangala enquiry against the only house in inventory', async () => {
      mockDb.properties.push({
        id: 'prop-hsr',
        title: '4 BHK Independent Bungalow in HSR Layout',
        type: 'Residential House',
        location: 'HSR Layout, Bengaluru, Karnataka',
        sublocality: 'HSR Layout',
        bedrooms: 4,
        area_sqft: null,
        land_area: 4000,
        land_area_unit: 'Sq.Ft.',
        price: 165000000,
        property_code: 'PROP-1194',
      });

      const payload = {
        subject: 'Housing - Lead interested in your property',
        from: '"Housing.com" <noreply@housing-mailer.com>',
        text: [
          'Ranjith would like to talk to you',
          'Name: Ranjith',
          'Contact: 9626806002',
          '3 BHK Independent House in Koramangala',
        ].join('\n'),
      };

      const req = new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      expect((await POST(req)).status).toBe(200);

      expect(mockDb.contacts.length).toBe(1);
      // Same type, wrong locality — the listing must not be tagged, and
      // its price must not become the buyer's inferred budget.
      expect(mockDb.contact_property_inquiries.length).toBe(0);
      expect(mockDb.contacts[0].last_inquired_property_id).toBeNull();
      expect(mockDb.contacts[0].pref_budget_max).toBeNull();
      expect(mockDb.contacts[0].pref_budget_anchor ?? null).toBeNull();
      expect(sendUnavailableListingReply).not.toHaveBeenCalled();

      const log = mockDb.email_sync_logs.at(-1) as Record<string, unknown>;
      expect(log.matched_property_id).toBeNull();
      expect(log.parsed_location).toBe('Koramangala');
    });

    it('keeps the ad id every portal quotes, in each portal own wording', async () => {
      // The real shapes. MagicBricks labels it mid-sentence after a
      // comma, Housing labels it plainly, and 99acres does not label it
      // at all — it parenthesises the id in prose, which is why its leads
      // used to arrive with nothing to map.
      //
      // The MagicBricks body below never spells the brand out, on
      // purpose: attribution comes from the sender, and a lead that is
      // not attributed to a portal discards its ad id however cleanly
      // that id parsed.
      const cases = [
        {
          from: 'MagicBricks <info@magicbricks.com>',
          subject: 'Response on your Property Listing',
          text: [
            'A user is interested in your Property, ID 83691103: 5 BHK , Villa in Krishnarajapura , Bangalore.',
            "Sender's Name: manigandan (Individual)",
            'Mobile: 8867503373',
          ].join('\n'),
          portal: 'magicbricks',
          adId: '83691103',
        },
        {
          from: '99acres <noreply@99acres.com>',
          subject: 'Property Advertisement Response',
          text: [
            'You have received a response on Rs8.4 Crore , Commercial Land/Inst. Land in Dollars Colony (K89065520) on 99acres.com',
            'Jay Shankar',
            '+91-9342169577 (Verified)',
          ].join('\n'),
          portal: '99acres',
          adId: 'K89065520',
        },
      ];

      for (const c of cases) {
        mockDb.contacts = [];
        const req = new Request(
          'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              subject: c.subject,
              from: c.from,
              text: c.text,
            }),
          }
        );
        expect((await POST(req)).status).toBe(200);
        expect(mockDb.contacts[0].lead_portal).toBe(c.portal);
        expect(mockDb.contacts[0].lead_portal_listing_id).toBe(c.adId);
      }
    });

    it('keeps the portal ad id on the lead so the agent can map it once', async () => {
      const payload = {
        subject: 'Housing - Lead interested in your property',
        from: '"Housing.com" <noreply@housing-mailer.com>',
        text: [
          'Ranjith would like to talk to you',
          'Name: Ranjith',
          'Contact: 9626806002',
          'Property ID: 20327451',
        ].join('\n'),
      };

      const req = new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      expect((await POST(req)).status).toBe(200);

      // Unresolved — no property_portal_listings row names this ad yet.
      // The id is what the agent asserts against, so it is kept whether
      // or not it resolved.
      expect(mockDb.contacts[0].lead_portal).toBe('housing');
      expect(mockDb.contacts[0].lead_portal_listing_id).toBe('20327451');
    });

    it('[CNV-001] records the exact-matched listing own locality, type and price beside the portal wording', async () => {
      // 99acres calls the plot's area "Dollars Colony"; inventory files
      // it under JP Nagar 4th Phase. A lead filed under the portal's
      // name alone never matched a single JP Nagar listing afterwards.
      mockDb.properties.push({
        id: 'prop-20',
        title: '#20, 2400 Sqft Commercial Plot on 100 feet JP Nagar 4th Phase.',
        type: 'Commercial Land',
        location: 'JP Nagar 4th Phase, Bangalore, Karnataka',
        sublocality: 'JP Nagar 4th Phase',
        bedrooms: null,
        area_sqft: null,
        land_area: 2400,
        land_area_unit: 'Sq.Ft.',
        // The ad still quotes ₹8.4 Cr; the listing was repriced since.
        price: 90000000,
        property_code: 'PROP-20',
      });
      mockDb.property_portal_listings.push({
        account_id: 'acc-789',
        portal: '99acres',
        portal_listing_id: 'K89065520',
        property_id: 'prop-20',
      });

      const req = new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subject:
              'Buyer wants to know about your Rs8.4 Crore, Commercial Land/Inst. Land in  Dollars Colony',
            from: '99_SUPPORT <nnacres-services@99acres.com>',
            text: [
              'You have received a response on Rs8.4 Crore , Commercial Land/Inst. Land in Dollars Colony (K89065520) on 99acres.com',
              'Shirish',
              '+91-9986054104 (Verified)',
            ].join('\n'),
          }),
        }
      );

      expect((await POST(req)).status).toBe(200);

      const contact = mockDb.contacts[0];
      expect(contact.last_inquired_property_id).toBe('prop-20');
      expect(contact.pref_areas).toEqual([
        'Dollars Colony',
        'JP Nagar 4th Phase',
      ]);
      expect(contact.property_interests).toContain('Commercial');
      expect(contact.pref_budget_max).toBe(90000000);
      expect(contact.pref_budget_anchor).toBe(90000000);
    });

    it('[CNV-001] greets a lead on an unavailable listing with the status notice alone', async () => {
      vi.mocked(sendUnavailableListingReply).mockResolvedValueOnce('template');

      const req = new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subject:
              'Hot Lead - Buyer has contacted you on Magicbricks for - Industrial Land for sale in Bommasandra',
            from: 'MagicBricks <info@magicbricks.com>',
            text: [
              'A user is interested in your Property, ID 79221031: Industrial Land in Bommasandra, Bangalore.',
              "Sender's Name: Pushpa (Individual)",
              'Mobile: 9740750397',
            ].join('\n'),
          }),
        }
      );

      expect((await POST(req)).status).toBe(200);
      expect(sendUnavailableListingReply).toHaveBeenCalledTimes(1);
      expect(sendAutoReply).not.toHaveBeenCalled();
    });

    it('does not file an enquiry that names no locality against a same-type listing', async () => {
      mockDb.properties.push({
        id: 'prop-hsr',
        title: '4 BHK Independent Bungalow in HSR Layout',
        type: 'Residential House',
        location: 'HSR Layout, Bengaluru, Karnataka',
        sublocality: 'HSR Layout',
        bedrooms: 4,
        area_sqft: null,
        land_area: 4000,
        land_area_unit: 'Sq.Ft.',
        price: 165000000,
        property_code: 'PROP-1194',
      });

      const payload = {
        subject: 'Housing - Lead interested in your property',
        from: '"Housing.com" <noreply@housing-mailer.com>',
        text: [
          'Ranjith would like to talk to you',
          'Name: Ranjith',
          'Contact: 9626806002',
          'who would like to talk to you regarding your independent house:',
          '4 BHK Independent House',
        ].join('\n'),
      };

      const req = new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );

      expect((await POST(req)).status).toBe(200);

      expect(mockDb.contacts.length).toBe(1);
      expect(mockDb.contact_property_inquiries.length).toBe(0);
      expect(mockDb.contacts[0].last_inquired_property_id).toBeNull();
    });
  });
});

describe('[PRP-014] a repeat portal enquiry reopens a closed one', () => {
  it('marks the listing interested again for an existing contact', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./route.ts', import.meta.url), 'utf8');
    expect(source).toMatch(
      /from\('listing_feedback'\)\.upsert\(\s*\{\s*account_id: accountId,\s*contact_id: existingContact\.id,\s*property_id: matchedPropertyIds\[0\],\s*verdict: 'interested',/
    );
    expect(source).toContain(
      'const reopenError = reopened.find((result) => result.error)?.error;'
    );
  });
});

describe('[JRN-026] a portal enquiry lands on the Journey tab', () => {
  it('stamps the journey for a new contact and an existing one alike, after the enquiry is saved', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./route.ts', import.meta.url), 'utf8');
    expect(source).toMatch(
      /from\('listing_feedback'\)\.upsert\(\s*\{\s*account_id: accountId,\s*contact_id: newContact\.id,\s*property_id: matchedPropertyIds\[0\],\s*verdict: 'interested',/
    );
    expect(source).toMatch(
      /const recordError = recorded\.find\(\(result\) => result\.error\)\?\.error;[\s\S]*?\} else \{\s*await recordJourneyLeadInterest\(supabase, \{\s*accountId,\s*userId,\s*contactId: newContact\.id,\s*propertyId: matchedPropertyIds\[0\],\s*source: 'portal_enquiry',/
    );
    expect(source).toMatch(
      /return NextResponse\.json\(\s*\{ error: reopenError\.message \},\s*\{ status: 500 \}\s*\);\s*\}\s*await recordJourneyLeadInterest\(supabase, \{\s*accountId,\s*userId,\s*contactId: existingContact\.id,/
    );
  });
});

describe('[INB-049] a closed lead who enquires again on a portal', () => {
  const payload = {
    subject:
      'Buyer wants to know about your Rs. 2.4 Cr, Residential Land/Plot in KHB Suryanagar Phase 3 Attibele',
    from: '99_SUPPORT <nnacres-services@99acres.com>',
    text: `
      Dear Praneeth,
      A buyer has responded to your advertisement.
      Name: vasudha
      Mobile: 9313858423
      Email: vasudha@example.com
      Message: Interested in the plot.
    `,
  };
  const post = () =>
    POST(
      new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      )
    );

  beforeEach(() => {
    mockDb.contacts = [];
    mockDb.email_sync_logs = [];
    mockDb.contact_property_inquiries = [];
    mockDb.properties = [];
    lifecycle.revive.mockClear();
    vi.mocked(sendAutoReply).mockClear();
  });

  afterEach(() => {
    mockDb.existingContact = null;
  });

  it('revives the lead before the welcome goes out and drops the anchor of the closed search', async () => {
    mockDb.existingContact = {
      id: 'contact-dead',
      name: 'vasudha',
      pref_areas: [],
      is_dead: true,
      dead_reason: 'closed_enquiry',
      last_inquired_property_id: 'prop-dropped',
    };

    expect((await post()).status).toBe(200);

    expect(lifecycle.revive).toHaveBeenCalledTimes(1);
    expect(lifecycle.revive.mock.calls[0][0]).toMatchObject({
      accountId: 'acc-789',
      contactId: 'contact-dead',
      lastInquiredPropertyId: null,
      note: 'Lead enquired again on 99acres — revived from closed enquiry',
    });
    expect(sendAutoReply).toHaveBeenCalledTimes(1);
    expect(lifecycle.revive.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(sendAutoReply).mock.invocationCallOrder[0]
    );
    expect(mockDb.contacts.length).toBe(0);
  });

  it('sends nothing and reports a retryable failure when the revival does not land', async () => {
    mockDb.existingContact = {
      id: 'contact-dead',
      name: 'vasudha',
      pref_areas: [],
      is_dead: true,
      dead_reason: 'closed_enquiry',
    };
    lifecycle.revive.mockResolvedValueOnce(false);

    expect((await post()).status).toBe(500);

    expect(sendAutoReply).not.toHaveBeenCalled();
    expect(mockDb.email_sync_logs).toHaveLength(0);
  });

  it('records the enquiry but neither revives nor greets a contact an agent took off automated sending', async () => {
    mockDb.existingContact = {
      id: 'contact-cleaned',
      name: 'vasudha',
      pref_areas: [],
      is_dead: true,
      dead_reason: 'bulk_cleanup',
    };

    expect((await post()).status).toBe(200);

    expect(lifecycle.revive).not.toHaveBeenCalled();
    expect(sendAutoReply).not.toHaveBeenCalled();
    expect(mockDb.email_sync_logs).toHaveLength(1);
  });

  it('[CNV-018] records the enquiry of a buyer who stopped all messages without reviving or greeting them', async () => {
    mockDb.existingContact = {
      id: 'contact-stopped',
      name: 'vasudha',
      pref_areas: [],
      is_dead: true,
      dead_reason: 'stop_alerts',
    };
    mockDb.contact_notes = [];

    expect((await post()).status).toBe(200);

    expect(lifecycle.revive).not.toHaveBeenCalled();
    expect(sendAutoReply).not.toHaveBeenCalled();
    expect(mockDb.contacts).toHaveLength(0);
    expect(mockDb.email_sync_logs).toHaveLength(1);
    expect(mockDb.contact_notes).toEqual([
      expect.objectContaining({
        contact_id: 'contact-stopped',
        note_text: expect.stringContaining('replied STOP to all messages'),
      }),
    ]);
  });

  it('[CNV-018] ends a STOP hold before greeting a buyer who enquires again', async () => {
    mockDb.existingContact = {
      id: 'contact-held',
      name: 'vasudha',
      pref_areas: [],
      is_dead: false,
      stop_asked_at: '2026-12-22T14:01:55Z',
    };
    contactUpdates.length = 0;

    expect((await post()).status).toBe(200);

    expect(contactUpdates[0]).toMatchObject({ stop_asked_at: null });
    expect(sendAutoReply).toHaveBeenCalledTimes(1);
  });

  it('[CNV-018] fails the webhook for a retry when the STOP hold could not be ended', async () => {
    mockDb.existingContact = {
      id: 'contact-held',
      name: 'vasudha',
      pref_areas: [],
      is_dead: false,
      stop_asked_at: '2026-12-22T14:01:55Z',
    };
    mockDb.contactUpdateError = { message: 'down' };

    const status = (await post()).status;
    mockDb.contactUpdateError = null;

    expect(status).toBe(500);
    expect(sendAutoReply).not.toHaveBeenCalled();
  });

  it('leaves a live lead alone', async () => {
    mockDb.existingContact = {
      id: 'contact-live',
      name: 'vasudha',
      pref_areas: [],
      is_dead: false,
    };

    expect((await post()).status).toBe(200);

    expect(lifecycle.revive).not.toHaveBeenCalled();
    expect(sendAutoReply).toHaveBeenCalledTimes(1);
  });
});

describe('[INB-029] an existing contact re-seeded from an enquiry', () => {
  it('records the budget and its anchor in one call, not in the enrichment update', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./route.ts', import.meta.url), 'utf8');
    expect(source).toMatch(
      /supabase\.rpc\(\s*'record_enquiry_budget',\s*\{\s*p_account_id: accountId,\s*p_contact_id: existingContact\.id,\s*p_budget: inferredBudget,/
    );
    expect(source).not.toMatch(/updatePayload\.pref_budget_max\s*=/);
    expect(source).not.toMatch(/updatePayload\.pref_budget_anchor\s*=/);
    expect(source).not.toContain('.update({ pref_budget_anchor');
  });

  it('decides under the row lock whether the budget was stated', async () => {
    const sql = readFileSync(
      join(
        process.cwd(),
        'supabase/migrations/20261004171000_record_enquiry_budget.sql'
      ),
      'utf8'
    );
    expect(sql).toMatch(
      /SELECT pref_budget_max IS NOT NULL AND pref_budget_anchor IS NULL[\s\S]*?account_id = p_account_id\s+FOR UPDATE;/
    );
    expect(sql).toMatch(
      /IF NOT v_stated THEN\s+UPDATE contacts\s+SET pref_budget_anchor = p_budget/
    );
    expect(sql).toMatch(/FROM PUBLIC, anon, authenticated;/);
    expect(sql).toMatch(/TO service_role;/);
  });
});

describe('[SAF-006] a lead emailed to an archived workspace', () => {
  it('is refused before anything is saved', async () => {
    mockDb.accountStatus = 'archived';
    mockDb.contacts = [];
    const response = await POST(
      new Request(
        'http://localhost/api/leads/email-webhook?account_id=acc-789&token=test-token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subject: 'Lead', text: 'Mobile: 9800000000' }),
        }
      )
    );
    mockDb.accountStatus = 'active';
    expect(response.status).toBe(404);
    expect(mockDb.contacts).toEqual([]);
  });
});
