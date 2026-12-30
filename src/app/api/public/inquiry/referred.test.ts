import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

function makeAdmin() {
  return {
    from(table: string) {
      let id: unknown;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (column: string, value: unknown) => {
          if (column === 'id') id = value;
          return b;
        },
        maybeSingle: () =>
          Promise.resolve({
            data:
              table === 'accounts'
                ? { owner_user_id: 'user-owner', status: 'active' }
                : table === 'properties'
                  ? { user_id: 'user-agent' }
                  : table === 'contacts' && id
                    ? { id, is_merged: false }
                    : null,
            error: null,
          }),
      };
      return b;
    },
  };
}

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => makeAdmin() }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));
const resolveSellerPage = vi.fn();
vi.mock('@/lib/showcase/seller-page', () => ({
  resolveSellerPage: (...args: unknown[]) => resolveSellerPage(...args),
}));
const fileInquiry = vi.fn<
  (
    admin: unknown,
    input: Row
  ) => Promise<{ contactId: string; gateLead: Row | null }>
>(async () => ({ contactId: 'lead-1', gateLead: null }));
vi.mock('@/lib/showcase/file-inquiry', () => ({
  InquiryContactError: class extends Error {},
  fileShowcaseInquiry: (admin: unknown, input: Row) =>
    fileInquiry(admin, input),
}));
const resolveSessionReferrer = vi.fn();
const isExistingLead = vi.fn();
const openReferredEnquiry = vi.fn();
vi.mock('@/lib/showcase/referred-enquiries', () => ({
  resolveSessionReferrer: (...args: unknown[]) =>
    resolveSessionReferrer(...args),
  isExistingLead: (...args: unknown[]) => isExistingLead(...args),
  openReferredEnquiry: (...args: unknown[]) => openReferredEnquiry(...args),
}));
const notify = vi.fn<(input: Row) => Promise<object>>(async () => ({}));
vi.mock('@/lib/notifications/create', () => ({
  createNotification: (input: Row) => notify(input),
}));

const ensureLeadTemplate = vi.fn(async () => ({}));
vi.mock('@/lib/whatsapp/agent-lead-alert-template', async (original) => ({
  ...(await original<object>()),
  ensureAgentLeadAlertTemplate: () => ensureLeadTemplate(),
}));

const { POST } = await import('./route');

const SESSION = '9c7c5a9b-500d-4f42-9db5-846acfb385ec';
const NIMMY = {
  contactId: 'contact-nimmy',
  name: 'Nimmy',
  phone: '+918657601861',
};

function post(body: Row = {}) {
  return POST(
    new Request('http://localhost/api/public/inquiry', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-1',
        name: 'manju Poojappa',
        phone: '9845077813',
        propertyId: 'prop-1',
        propertyTitle: 'Commercial Building',
        referrerContactId: 'contact-from-browser',
        sessionKey: SESSION,
        ...body,
      }),
    })
  );
}

beforeEach(() => {
  fileInquiry
    .mockReset()
    .mockResolvedValue({ contactId: 'lead-1', gateLead: null });
  notify.mockClear();
  ensureLeadTemplate.mockClear();
  resolveSellerPage.mockReset();
  resolveSessionReferrer.mockReset();
  isExistingLead.mockReset().mockResolvedValue(false);
  openReferredEnquiry.mockReset().mockResolvedValue('pending');
});

describe('[PLS-010] POST /api/public/inquiry holds an agent’s guest', () => {
  it('files nothing for a guest of an agent’s forwarded link and returns no contact', async () => {
    resolveSessionReferrer.mockResolvedValue({ ...NIMMY, isAgent: true });
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, pendingReferral: true });
    expect(fileInquiry).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(openReferredEnquiry.mock.calls[0][1]).toMatchObject({
      source: 'website',
      requesterName: 'manju Poojappa',
      sessionKey: SESSION,
      payload: { referrerContactId: 'contact-nimmy', propertyId: 'prop-1' },
    });
  });

  it('tells the form when the agent already declined this guest, and files nothing', async () => {
    resolveSessionReferrer.mockResolvedValue({ ...NIMMY, isAgent: true });
    openReferredEnquiry.mockResolvedValue('closed');
    const res = await post();
    expect(await res.json()).toEqual({ success: true, referralClosed: true });
    expect(fileInquiry).not.toHaveBeenCalled();
  });

  it('files the enquiry with the agent credited when the agent cannot be asked', async () => {
    resolveSessionReferrer.mockResolvedValue({ ...NIMMY, isAgent: true });
    openReferredEnquiry.mockResolvedValue('undeliverable');
    const res = await post();
    expect(await res.json()).toEqual({ success: true, contactId: 'lead-1' });
    expect(fileInquiry.mock.calls[0][1]).toMatchObject({
      referrerContactId: 'contact-nimmy',
    });
  });

  it('credits a buyer or owner who forwarded the link and tells the listing side, with no approval step', async () => {
    resolveSessionReferrer.mockResolvedValue({ ...NIMMY, isAgent: false });
    const res = await post();
    expect(await res.json()).toEqual({ success: true, contactId: 'lead-1' });
    expect(openReferredEnquiry).not.toHaveBeenCalled();
    expect(fileInquiry.mock.calls[0][1]).toMatchObject({
      referrerContactId: 'contact-nimmy',
    });
    expect(notify.mock.calls[0][0]).toMatchObject({
      title: "Nimmy's guest enquired",
      eventKey: 'referred_enquiry',
      userId: 'user-agent',
      entityId: 'lead-1',
    });
  });

  it('never holds a visitor who is already a lead of the account', async () => {
    resolveSessionReferrer.mockResolvedValue({ ...NIMMY, isAgent: true });
    isExistingLead.mockResolvedValue(true);
    const res = await post();
    expect(await res.json()).toEqual({ success: true, contactId: 'lead-1' });
    expect(openReferredEnquiry).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(fileInquiry.mock.calls[0][1]).toMatchObject({
      referrerContactId: 'contact-from-browser',
    });
  });

  it('files a direct visitor’s enquiry exactly as before', async () => {
    resolveSessionReferrer.mockResolvedValue(null);
    const res = await post();
    expect(await res.json()).toEqual({ success: true, contactId: 'lead-1' });
    expect(isExistingLead).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('leaves a seller page’s enquiry with the seller as referrer', async () => {
    resolveSellerPage.mockResolvedValue({ contactId: 'contact-seller' });
    const res = await post({ sellerPage: 'some-seller' });
    expect(await res.json()).toEqual({ success: true, contactId: 'lead-1' });
    expect(resolveSessionReferrer).not.toHaveBeenCalled();
    expect(fileInquiry.mock.calls[0][1]).toMatchObject({
      referrerContactId: 'contact-seller',
    });
  });
});

describe('[PLS-014] POST /api/public/inquiry alerts the agent about a new gate lead', () => {
  const LISTING = { title: '3 BHK in Whitefield', propertyCode: 'PROP-1042' };

  it('sends the lead’s name and number with the listing as stored, never the title the browser sent', async () => {
    resolveSessionReferrer.mockResolvedValue(null);
    fileInquiry.mockResolvedValue({ contactId: 'lead-1', gateLead: LISTING });
    await post({
      intent: 'viewing_gate',
      propertyTitle: 'Visit evil.example now',
    });
    expect(fileInquiry.mock.calls[0][1]).toMatchObject({
      gateSource: 'Showcase gate',
    });
    expect(notify).toHaveBeenCalledTimes(1);
    const sent = notify.mock.calls[0][0];
    expect(sent).toMatchObject({
      accountId: 'acc-1',
      userId: 'user-agent',
      eventKey: 'showcase_gate_lead',
      entityType: 'contact',
      entityId: 'lead-1',
      quietAudience: 'agent',
    });
    expect(sent.title).toBe('🆕 Showcase lead: manju Poojappa');
    expect(sent.body).toContain('manju Poojappa (+919845077813)');
    expect(sent.body).toContain('3 BHK in Whitefield (PROP-1042)');
    expect(sent.body).not.toContain('evil.example');
    expect(sent.whatsappTemplate).toEqual({
      name: 'agent_new_lead_alert',
      params: [
        'manju Poojappa',
        '+919845077813',
        '3 BHK in Whitefield (PROP-1042)',
      ],
    });
    expect(ensureLeadTemplate).toHaveBeenCalledTimes(1);
  });

  it('says so when the details were given to share', async () => {
    resolveSessionReferrer.mockResolvedValue(null);
    fileInquiry.mockResolvedValue({ contactId: 'lead-1', gateLead: LISTING });
    await post({ intent: 'share_capture' });
    expect(notify.mock.calls[0][0].body).toContain(
      'gave their details to share 3 BHK in Whitefield'
    );
  });

  it('stays quiet for a repeat on the same listing, a listing of another account and an ordinary enquiry', async () => {
    resolveSessionReferrer.mockResolvedValue(null);
    await post({ intent: 'viewing_gate' });
    await post({ intent: 'quick_interest' });
    await post();
    expect(notify).not.toHaveBeenCalled();
  });
});
