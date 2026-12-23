// @vitest-environment happy-dom

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Contact } from '@/types';

const state = vi.hoisted(() => ({ status: 'pending_review' }));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: () =>
          Promise.resolve({ data: { status: state.status }, error: null }),
      };
      return chain;
    },
  }),
}));
vi.mock('@/lib/contacts/detail-queries', () => ({
  loadAllProperties: () => Promise.resolve([{ id: 'prop-9', title: 'Villa' }]),
}));
vi.mock('@/components/ui/searchable-property-select', () => ({
  SearchablePropertySelect: ({
    onChange,
  }: {
    onChange: (id: string) => void;
  }) => <button onClick={() => onChange('prop-9')}>pick villa</button>,
}));
vi.mock('@/components/inventory/property-share-dialog', () => ({
  PropertyShareDialog: ({
    property,
    preSelectedContactId,
  }: {
    property: { title: string };
    preSelectedContactId: string;
  }) => <p>{`share ${property.title} with ${preSelectedContactId}`}</p>,
}));

import { useApproveLead } from './use-approve-lead';

const onApproved = vi.fn(() => Promise.resolve());
const fetchMock = vi.fn();

function Harness({ contact }: { contact: Contact }) {
  const { approvingIds, requestApprove, element } = useApproveLead(onApproved);
  return (
    <>
      <button onClick={() => requestApprove(contact)}>row approve</button>
      <span>{approvingIds.has(contact.id) ? 'busy' : 'idle'}</span>
      {element}
    </>
  );
}

function open(lastInquired: string | null) {
  const contact = {
    id: 'c1',
    name: 'Asha',
    phone: '+910000000000',
    status: 'pending_review',
    last_inquired_property_id: lastInquired,
  } as unknown as Contact;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Harness contact={contact} />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByText('row approve'));
}

const answer = (data: unknown, ok = true) =>
  fetchMock.mockResolvedValue({ ok, json: () => Promise.resolve(data) });

beforeEach(() => {
  state.status = 'pending_review';
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useApproveLead', () => {
  it('[CTM-017] approves a lead with a linked listing without asking', async () => {
    answer({ data: { approved: true, sent: true, property: { id: 'p1' } } });
    open('p1');
    await waitFor(() => expect(onApproved).toHaveBeenCalledWith('c1'));
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/api/contacts/c1/approve',
      { method: 'POST' }
    );
    expect(toast.success).toHaveBeenCalledOnce();
  });

  it('[CTM-017] asks which listing first, and sends the one picked', async () => {
    answer({
      data: { approved: true, sent: true, property: { id: 'prop-9' } },
    });
    open(null);
    await screen.findByText('Which listing did they enquire about?');
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('pick villa'));
    await waitFor(() => expect(onApproved).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      property_id: 'prop-9',
    });
  });

  it('[CTM-017] approves without a listing, or not at all on Cancel', async () => {
    answer({ data: { approved: true, sent: false } });
    open(null);
    fireEvent.click(await screen.findByText('Cancel'));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('row approve'));
    fireEvent.click(await screen.findByText('Approve without a listing'));
    await waitFor(() => expect(onApproved).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
  });

  it('opens the share dialog when the window is closed with no template', async () => {
    answer({
      data: {
        approved: true,
        sent: false,
        property: { id: 'p1', title: 'Villa' },
      },
    });
    open('p1');
    expect(await screen.findByText('share Villa with c1')).toBeTruthy();
  });

  it('[CTM-026] ignores a second tap while the first is in flight', async () => {
    let finish: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    open('p1');
    await screen.findByText('busy');
    fireEvent.click(screen.getByText('row approve'));
    expect(fetchMock).toHaveBeenCalledOnce();
    finish({ ok: true, json: () => Promise.resolve({ data: { sent: true } }) });
    await screen.findByText('idle');
  });

  it('[CTM-026] reads the status before reporting a failure', async () => {
    answer({ error: 'boom' }, false);
    open('p1');
    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
    expect(onApproved).not.toHaveBeenCalled();

    state.status = 'active';
    await screen.findByText('idle');
    fireEvent.click(screen.getByText('row approve'));
    await waitFor(() => expect(onApproved).toHaveBeenCalledWith('c1'));
    expect(toast.info).toHaveBeenCalledOnce();
    expect(toast.error).toHaveBeenCalledOnce();
  });

  it('[CTM-017] is offered on pending-review rows of the web list', () => {
    const list = readFileSync(
      join(process.cwd(), 'src/app/(dashboard)/contacts/contacts-content.tsx'),
      'utf8'
    );
    expect(list).toMatch(
      /contact\.status === 'pending_review' && \(\s+<GatedButton/
    );
    expect(list).toContain('approval.requestApprove(contact)');
    expect(list).toContain('{approval.element}');
  });
});
