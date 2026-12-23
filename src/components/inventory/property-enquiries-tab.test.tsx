// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import type { Property } from '@/types';
import type { AudienceContact } from '@/lib/inventory/listing-audience';
import { Tabs } from '@/components/ui/tabs';
import { PropertyEnquiriesTab } from './property-enquiries-tab';

const dialogs = vi.hoisted(() => ({
  schedule: [] as Array<Record<string, unknown>>,
  followUp: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/hooks/useCan', () => ({
  useCan: () => true,
}));

const owner = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: owner.row }) }),
      }),
    }),
  }),
}));

vi.mock('@/components/contacts/name-tag-badge', () => ({
  NameTagBadge: () => null,
}));

vi.mock('@/components/calendar/schedule-dialog', () => ({
  ScheduleDialog: (props: Record<string, unknown>) => {
    dialogs.schedule.push(props);
    return props.open ? <div data-testid="schedule-dialog" /> : null;
  },
}));

vi.mock('@/components/contacts/property-interest-follow-up-dialog', () => ({
  PropertyInterestFollowUpDialog: (props: Record<string, unknown>) => {
    dialogs.followUp.push(props);
    return <div data-testid="follow-up-dialog" />;
  },
}));

const PROPERTY = {
  id: 'prop-1',
  title: 'Lakeview Villa',
  property_code: 'LV-01',
} as Property;

const CONTACTS: AudienceContact[] = [
  {
    contactId: 'c1',
    name: 'Ravi Buyer',
    phone: '9800000001',
    classification: 'Buyer',
    nameTag: null,
    enquired: true,
    viewed: true,
    viewsCount: 3,
    lastAt: '2026-09-01T10:00:00Z',
  },
  {
    contactId: 'c2',
    name: null,
    phone: '+919800000002',
    classification: null,
    nameTag: null,
    enquired: true,
    viewed: false,
    viewsCount: 0,
    lastAt: null,
  },
];

function renderTab(
  overrides: Partial<Parameters<typeof PropertyEnquiriesTab>[0]> = {}
) {
  const fetchListingEnquiries = vi.fn(() => Promise.resolve());
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <Tabs value="enquiries">
        <PropertyEnquiriesTab
          property={PROPERTY}
          enquiredContacts={CONTACTS}
          loadingListingAudience={false}
          listingAudienceError={false}
          fetchListingEnquiries={fetchListingEnquiries}
          {...overrides}
        />
      </Tabs>
    </QueryClientProvider>
  );
  return { ...view, fetchListingEnquiries };
}

let report: { status: number; body: unknown };
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.endsWith('/owner-report')) {
    return Response.json(report.body, { status: report.status });
  }
  if (init?.method === 'PUT') return Response.json({ data: null });
  return Response.json({
    data: [{ contact_id: 'c1', amount: 14200000, label: '₹1.42 Cr' }],
  });
});

beforeEach(() => {
  fetchMock.mockClear();
  owner.row = { phone: '+61400000000', do_not_contact: false };
  vi.stubGlobal('fetch', fetchMock);
  report = {
    status: 200,
    body: {
      data: {
        owner: { contact_id: 'o1', name: 'Sarigama', phone: '+61400000000' },
        enquiries: 17,
        shortlisted: 4,
        quotes: ['₹1.42 Cr'],
        message: 'Hello Sarigama',
      },
    },
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  dialogs.schedule.length = 0;
  dialogs.followUp.length = 0;
});

describe('[PRP-007] PropertyEnquiriesTab', () => {
  it('lists every enquired contact with view, call, message and follow-up actions', () => {
    renderTab();

    expect(screen.getByText('2 contacts enquired')).toBeTruthy();
    expect(screen.getByText('Ravi Buyer')).toBeTruthy();
    expect(screen.getAllByText('+919800000002')).toHaveLength(2);

    const viewLinks = screen.getAllByRole('link', { name: /View contact/ });
    expect(viewLinks.map((a) => a.getAttribute('href'))).toEqual([
      '/contacts?contactId=c1',
      '/contacts?contactId=c2',
    ]);
    const callLinks = screen.getAllByRole('link', { name: /Call/ });
    expect(callLinks.map((a) => a.getAttribute('href'))).toEqual([
      'tel:+919800000001',
      'tel:+919800000002',
    ]);
    expect(screen.getAllByRole('button', { name: /Message/ })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /Follow up/ })).toHaveLength(
      2
    );
  });

  it('opens the schedule dialog for the chosen contact on Follow up', () => {
    renderTab();

    expect(screen.queryByTestId('schedule-dialog')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /Follow up/ })[0]);

    expect(screen.getByTestId('schedule-dialog')).toBeTruthy();
    const latest = dialogs.schedule.at(-1)!;
    expect(latest.contactId).toBe('c1');
    expect(latest.propertyId).toBe('prop-1');
    expect(latest.initialTitle).toBe('Follow up — LV-01');
  });

  it('opens the WhatsApp follow-up dialog on Message and reloads after a send', () => {
    const { fetchListingEnquiries } = renderTab();

    expect(screen.queryByTestId('follow-up-dialog')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /Message/ })[1]);

    expect(screen.getByTestId('follow-up-dialog')).toBeTruthy();
    const latest = dialogs.followUp.at(-1)!;
    expect(latest.contactId).toBe('c2');
    expect(latest.contactName).toBe('');
    expect(latest.contactPhone).toBe('+919800000002');
    (latest.onSent as () => void)();
    expect(fetchListingEnquiries).toHaveBeenCalledTimes(1);
  });

  it('offers a retry when the enquiries failed to load', () => {
    const { fetchListingEnquiries } = renderTab({
      enquiredContacts: [],
      listingAudienceError: true,
    });

    expect(screen.getByText('Could not load enquired contacts')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(fetchListingEnquiries).toHaveBeenCalledTimes(1);
  });
});

describe('[OLR-004] owner report and buyer quotes on the enquiries tab', () => {
  const owned = {
    ...PROPERTY,
    owner_contact_id: 'o1',
    listing_source: 'owner',
  } as Property;

  it('opens the report with its figures and an editable message', async () => {
    renderTab({ property: owned });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Send report to owner' })
    );
    const message = await screen.findByLabelText('Report message');
    expect((message as HTMLTextAreaElement).value).toBe('Hello Sarigama');
    expect(screen.getByText('17')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
  });

  it('shows why a report cannot be made', async () => {
    report = { status: 409, body: { error: 'No phone number.' } };
    renderTab({ property: owned });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Send report to owner' })
    );
    expect(await screen.findByText('No phone number.')).toBeTruthy();
  });

  it('offers no report without an owner who can be messaged', async () => {
    const hidden = async (property: Property) => {
      renderTab({ property });
      await screen.findByText('Quoted ₹1.42 Cr');
      expect(screen.queryByText('Send report to owner')).toBeNull();
      cleanup();
    };
    await hidden(PROPERTY);
    await hidden({ ...owned, listing_source: 'agent' } as Property);
    owner.row = { phone: null, do_not_contact: false };
    await hidden(owned);
    owner.row = { phone: '+614', do_not_contact: true };
    await hidden(owned);
  });

  it('shows a recorded quote and saves a new one in rupees', async () => {
    renderTab({ property: owned });
    expect(await screen.findByText('Quoted ₹1.42 Cr')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Quote' }));
    fireEvent.change(await screen.findByLabelText('Quoted amount'), {
      target: { value: '1.35' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save quote' }));
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(put?.[0]).toBe('/api/properties/prop-1/quotes');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({
      contact_id: 'c2',
      amount: 13500000,
    });
  });
});
