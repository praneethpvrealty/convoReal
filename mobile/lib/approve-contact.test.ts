import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The approve flow's contract with POST /api/contacts/[id]/approve.
 *
 * The orchestration this used to cover — the status flip, the drafted
 * details, the conversation lookup — moved into the route, so what is
 * worth pinning here is the mapping: which server fields become which
 * outcome, and which failures the caller may safely retry.
 *
 * `api` is mocked so the module loads under the plain Node runner
 * (importing it for real reaches for EXPO_PUBLIC_* config).
 */

let response: unknown;
let thrown: Error | null;
let calls: { path: string; init?: { method?: string; body?: string } }[];
let storedStatus: string | null;

class FakeApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

vi.mock('./api', () => ({
  ApiError: FakeApiError,
  isTimeout: (err: unknown) =>
    err instanceof FakeApiError && err.status === 408,
  apiFetch: async (path: string, init?: { method?: string; body?: string }) => {
    calls.push({ path, init });
    if (thrown) throw thrown;
    return response;
  },
}));

vi.mock('./supabase', () => {
  const query = {
    select: () => query,
    eq: () => query,
    abortSignal: () => query,
    maybeSingle: async () => ({
      data: storedStatus === null ? null : { status: storedStatus },
      error: null,
    }),
  };
  return { supabase: { from: () => query } };
});
vi.mock('./welcome-message', () => ({
  getShowcaseUrl: async () => 'https://showcase.test',
}));

import type { Contact } from './types';

const { approveAndSendDetails } = await import('./approve-contact');

const CONTACT: Contact = {
  id: 'contact-1',
  name: 'Veena Gupta',
  phone: '+919415224490',
  last_inquired_property_id: 'prop-1',
} as Contact;

const PROPERTY = {
  id: 'prop-1',
  title: '50x80 Residential Plot in BTM Layout',
};

beforeEach(() => {
  calls = [];
  thrown = null;
  storedStatus = 'pending_review';
  response = {
    data: {
      approved: true,
      sent: true,
      channel: 'freeform',
      property: PROPERTY,
      details_message:
        'Here are the complete details for the property "50x80 Residential Plot in BTM Layout"',
      conversation_id: 'conv-1',
    },
  };
});

describe('approveAndSendDetails', () => {
  it('approves in a single POST and reports how the details went out', async () => {
    const result = await approveAndSendDetails(CONTACT);

    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe('/api/contacts/contact-1/approve');
    expect(calls[0].init?.method).toBe('POST');
    expect(result).toMatchObject({ ok: true, sent: true, channel: 'freeform' });
  });

  it('[CTM-017] sends the listing the agent picked for a lead that had none linked', async () => {
    await approveAndSendDetails(
      { ...CONTACT, last_inquired_property_id: null },
      'prop-9'
    );

    expect(calls[0].init?.body).toBe(JSON.stringify({ property_id: 'prop-9' }));
  });

  it('[CTM-017] posts no body when no listing was picked', async () => {
    await approveAndSendDetails(CONTACT);

    expect(calls[0].init?.body).toBeUndefined();
  });

  it('surfaces a failed approval as retryable, having sent nothing', async () => {
    thrown = new FakeApiError(500, 'row level security');

    const result = await approveAndSendDetails(CONTACT);

    expect(result.ok).toBe(false);
    expect(result.sent).toBe(false);
    expect(result.error).toBe('row level security');
  });

  it('[CTM-026] reports a lead the server says is already approved, with nothing to celebrate', async () => {
    response = {
      data: { approved: true, sent: false, already_approved: true },
    };

    const result = await approveAndSendDetails(CONTACT);

    expect(result).toEqual({ ok: true, sent: false, alreadyApproved: true });
  });

  it('[CTM-026] reports an approval whose reply was lost as approved once the lead is no longer pending', async () => {
    thrown = new TypeError('Network request failed');
    storedStatus = 'active';

    const result = await approveAndSendDetails(CONTACT);

    expect(result).toEqual({ ok: true, sent: false, alreadyApproved: true });
  });

  it('[CTM-026] reports a timed-out approval as approved once the lead is no longer pending', async () => {
    thrown = new FakeApiError(408, 'The server did not respond');
    storedStatus = 'active';

    const result = await approveAndSendDetails(CONTACT);

    expect(result).toMatchObject({ ok: true, alreadyApproved: true });
  });

  it('[CTM-026] reports a server error raised after the lead was approved as approved', async () => {
    thrown = new FakeApiError(500, 'Meta API unavailable');
    storedStatus = 'active';

    const result = await approveAndSendDetails(CONTACT);

    expect(result).toMatchObject({ ok: true, alreadyApproved: true });
  });

  it('[CTM-026] keeps a lost reply a failure while the lead is still pending review', async () => {
    thrown = new TypeError('Network request failed');

    const result = await approveAndSendDetails(CONTACT);

    expect(result).toEqual({
      ok: false,
      sent: false,
      error: 'Network request failed',
    });
  });

  it('[CTM-026] trusts a refusal the server answered without re-reading the lead', async () => {
    thrown = new FakeApiError(
      403,
      'You do not have permission to approve this contact.'
    );
    storedStatus = 'active';

    const result = await approveAndSendDetails(CONTACT);

    expect(result.ok).toBe(false);
  });

  it('still activates a contact that inquired about nothing', async () => {
    response = { data: { approved: true, sent: false } };

    const result = await approveAndSendDetails(CONTACT);

    expect(result).toMatchObject({ ok: true, sent: false });
    expect(result.reengageConversationId).toBeUndefined();
  });

  it('[CNV-008] reports a listing that left the market as the regret sent, not the details', async () => {
    response = {
      data: {
        approved: true,
        sent: true,
        channel: 'freeform',
        property: { ...PROPERTY, status: 'Under Contract' },
        details_message:
          'Hi Veena, thank you for your interest … Browse every live listing any time: https://showcase.test/?v=contact-1',
        conversation_id: 'conv-1',
        unavailable: {
          status: 'Under Contract',
          label: 'Under contract',
          notice: 'freeform',
        },
      },
    };

    const result = await approveAndSendDetails(CONTACT);

    expect(result).toMatchObject({
      ok: true,
      sent: true,
      channel: 'freeform',
      unavailable: { label: 'Under contract', notice: 'freeform' },
    });
    expect(result.reengageConversationId).toBeUndefined();
  });

  it('[CNV-008] offers no re-engage for a lead who already holds the regret', async () => {
    response = {
      data: {
        approved: true,
        sent: false,
        property: { ...PROPERTY, status: 'Sold' },
        details_message: 'Hi Veena, …',
        conversation_id: 'conv-1',
        unavailable: { status: 'Sold', label: 'Sold', notice: 'already_told' },
      },
    };

    const result = await approveAndSendDetails(CONTACT);

    expect(result).toMatchObject({
      ok: true,
      sent: false,
      unavailable: { notice: 'already_told' },
    });
    expect(result.reengageConversationId).toBeUndefined();
    expect(result.error).toBeUndefined();
  });

  it('[CNV-008] hands the regret to the wa.me hand-off when the window is closed and no notice is approved', async () => {
    response = {
      data: {
        approved: true,
        sent: false,
        property: { ...PROPERTY, status: 'Off Market' },
        details_message: 'Hi Veena, … https://showcase.test/?v=contact-1',
        conversation_id: 'conv-1',
        unavailable: {
          status: 'Off Market',
          label: 'Off market',
          notice: 'none',
        },
      },
    };

    const result = await approveAndSendDetails(CONTACT);

    expect(result).toMatchObject({
      ok: true,
      sent: false,
      reengageConversationId: 'conv-1',
      detailsMessage: 'Hi Veena, … https://showcase.test/?v=contact-1',
      unavailable: { notice: 'none' },
    });
  });

  it('hands back the conversation for a template when the window has closed', async () => {
    response = {
      data: {
        approved: true,
        sent: false,
        property: PROPERTY,
        details_message: 'details for 50x80 Residential Plot in BTM Layout',
        conversation_id: 'conv-1',
        template_status: 'NONE',
      },
    };

    const result = await approveAndSendDetails(CONTACT);

    expect(result).toMatchObject({
      ok: true,
      sent: false,
      reengageConversationId: 'conv-1',
    });
    expect(result.detailsMessage).toContain(
      '50x80 Residential Plot in BTM Layout'
    );
  });

  it('does not offer a re-engage thread when the details actually went out', async () => {
    const result = await approveAndSendDetails(CONTACT);

    expect(result.sent).toBe(true);
    expect(result.reengageConversationId).toBeUndefined();
  });

  it('reports a send failure without failing the approval, so no retry re-sends', async () => {
    response = {
      data: {
        approved: true,
        sent: false,
        property: PROPERTY,
        conversation_id: null,
        send_error: 'Contact phone invalid format',
      },
    };

    const result = await approveAndSendDetails(CONTACT);

    expect(result.ok).toBe(true);
    expect(result.error).toBe('Contact phone invalid format');
    expect(result.reengageConversationId).toBeUndefined();
  });
});
