// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EnquiriesPanel } from './enquiries-panel';

const state = vi.hoisted(() => ({ rpc: vi.fn(), canArchive: true }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc: state.rpc }),
}));
vi.mock('@/hooks/useCan', () => ({ useCan: () => state.canArchive }));

const lead = {
  kind: 'gate_lead',
  id: 'g1',
  occurred_at: new Date().toISOString(),
  contact_id: 'c1',
  contact_name: 'Asha Rao',
  contact_phone: null,
  property_id: 'p1',
  property_title: 'Plot in JP Nagar',
  property_code: 'PROP-1',
  detail: { source: 'Showcase gate' },
};

let archived = false;

function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EnquiriesPanel accountId="a1" />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  archived = false;
  state.canArchive = true;
  state.rpc.mockReset();
  state.rpc.mockImplementation(async (name: string, args) => {
    if (name === 'pulse_enquiry_feed')
      return { data: args.p_archived === archived ? [lead] : [], error: null };
    if (name === 'set_pulse_enquiry_archived') archived = args.p_archived;
    if (name === 'archive_old_pulse_enquiries') return { data: 2, error: null };
    return { data: [], error: null };
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('[PLS-023] archiving from the web enquiries panel', () => {
  it('moves a row to Archived and restores it', async () => {
    mount();
    fireEvent.click(
      await screen.findByLabelText('Archive enquiry from Asha Rao')
    );
    await waitFor(() => expect(screen.queryByText('Asha Rao')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
    fireEvent.click(
      await screen.findByLabelText('Restore enquiry from Asha Rao')
    );
    await waitFor(() => expect(screen.queryByText('Asha Rao')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Active' }));
    expect(await screen.findByText('Asha Rao')).toBeTruthy();
  });

  it('archives old rows only after confirmation', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    mount();
    const button = await screen.findByText(/Archive older than 30 days/);
    const calls = () =>
      state.rpc.mock.calls.filter(
        ([name]) => name === 'archive_old_pulse_enquiries'
      );
    fireEvent.click(button);
    expect(calls()).toHaveLength(0);
    confirm.mockReturnValue(true);
    fireEvent.click(button);
    await waitFor(() => expect(calls()).toHaveLength(1));
  });

  it('offers no archive action to a read-only member', async () => {
    state.canArchive = false;
    mount();
    await screen.findByText('Asha Rao');
    expect(screen.queryByLabelText(/Archive enquiry/)).toBeNull();
    expect(screen.queryByText(/Archive older than/)).toBeNull();
  });
});
