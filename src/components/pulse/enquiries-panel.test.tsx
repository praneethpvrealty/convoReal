// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EnquiriesPanel } from './enquiries-panel';

const state = vi.hoisted(() => ({ rpc: vi.fn(), canArchive: true }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));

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

const callsTo = (name: string) =>
  state.rpc.mock.calls.filter(([called]) => called === name);

function failing(name: string) {
  const answer = state.rpc.getMockImplementation()!;
  state.rpc.mockImplementation(async (called: string, args) =>
    called === name
      ? { data: null, error: { message: 'network request failed' } }
      : answer(called, args)
  );
  return () => state.rpc.mockImplementation(answer);
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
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

  it('offers no restore to a read-only member', async () => {
    state.canArchive = false;
    archived = true;
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
    await screen.findByText('Asha Rao');
    expect(screen.queryByLabelText(/Restore enquiry/)).toBeNull();
  });

  it('puts a row back when Undo is chosen', async () => {
    mount();
    fireEvent.click(
      await screen.findByLabelText('Archive enquiry from Asha Rao')
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [message, options] = toast.success.mock.calls[0];
    expect(message).toBe('Enquiry archived');
    expect(options.action.label).toBe('Undo');
    act(() => options.action.onClick());
    expect(await screen.findByText('Asha Rao')).toBeTruthy();
    expect(
      callsTo('set_pulse_enquiry_archived').map(([, args]) => args)
    ).toEqual(
      [true, false].map((p_archived) => ({
        p_account_id: 'a1',
        p_kind: 'gate_lead',
        p_id: 'g1',
        p_archived,
      }))
    );
  });

  it.each([
    ['archive', 'Active', 'Archive'],
    ['restore', 'Archived', 'Restore'],
  ])('keeps the row and allows a retry when %s fails', async (_, tab, verb) => {
    archived = tab === 'Archived';
    const recover = failing('set_pulse_enquiry_archived');
    mount();
    fireEvent.click(screen.getByRole('button', { name: tab }));
    const label = `${verb} enquiry from Asha Rao`;
    fireEvent.click(await screen.findByLabelText(label));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Could not update the enquiry. Try again.'
      )
    );
    expect(toast.success).not.toHaveBeenCalled();
    const button = screen.getByLabelText<HTMLButtonElement>(label);
    await waitFor(() => expect(button.disabled).toBe(false));
    recover();
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByText('Asha Rao')).toBeNull());
  });

  it('asks about, and archives, only the chosen kind past 30 days', async () => {
    const confirm = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Ratings' }));
    fireEvent.click(screen.getByText(/Archive older than 30 days/));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('2 enquiries archived.')
    );
    expect(confirm.mock.calls[0][0]).toContain('everything under');
    expect(confirm.mock.calls[0][0]).toContain('awaiting approval stay');
    const [[, args]] = callsTo('archive_old_pulse_enquiries');
    expect(args).toMatchObject({ p_account_id: 'a1', p_kind: 'rating' });
    const days = (Date.now() - Date.parse(args.p_before)) / 86_400_000;
    expect(days).toBeCloseTo(30, 3);
  });

  it.each([
    ['one row', 'set_pulse_enquiry_archived', /^Archive enquiry/],
    ['the bulk step', 'archive_old_pulse_enquiries', /^Archive older than/],
  ])('shows what was saved when the reply to %s is lost', async (...args) => {
    const [, request, name] = args;
    vi.stubGlobal('confirm', () => true);
    const answer = state.rpc.getMockImplementation()!;
    state.rpc.mockImplementation(async (called: string, params) => {
      if (called !== request) return answer(called, params);
      archived = true;
      return { data: null, error: { message: 'connection lost' } };
    });
    mount();
    await screen.findByText('Asha Rao');
    fireEvent.click(screen.getByRole('button', { name }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Asha Rao')).toBeNull());
  });

  it('says so and keeps the list when the bulk archive fails', async () => {
    vi.stubGlobal('confirm', () => true);
    failing('archive_old_pulse_enquiries');
    mount();
    await screen.findByText('Asha Rao');
    fireEvent.click(screen.getByText(/Archive older than 30 days/));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Could not archive old enquiries. Try again.'
      )
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByText('Asha Rao')).toBeTruthy();
  });

  it('takes one change at a time', async () => {
    let finish = () => {};
    const answer = state.rpc.getMockImplementation()!;
    state.rpc.mockImplementation((name: string, args) =>
      name === 'set_pulse_enquiry_archived'
        ? new Promise((resolve) => {
            finish = () => resolve(answer(name, args));
          })
        : answer(name, args)
    );
    mount();
    const button = await screen.findByLabelText<HTMLButtonElement>(
      'Archive enquiry from Asha Rao'
    );
    fireEvent.click(button);
    await waitFor(() => expect(button.disabled).toBe(true));
    fireEvent.click(button);
    expect(
      screen.getByText(/Archive older than/).closest('button')!.disabled
    ).toBe(true);
    expect(callsTo('set_pulse_enquiry_archived')).toHaveLength(1);
    act(() => finish());
    await waitFor(() => expect(screen.queryByText('Asha Rao')).toBeNull());
  });

  it('does not call a list empty when it failed to load', async () => {
    failing('pulse_enquiry_feed');
    mount();
    expect(
      await screen.findByText(
        'Enquiries could not be loaded. Refresh to retry.'
      )
    ).toBeTruthy();
    expect(screen.queryByText(/No active enquiries/)).toBeNull();
  });
});
