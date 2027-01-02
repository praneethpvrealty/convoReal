import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = { kind: string; id: string; contact_name: string };
type Dialog = {
  title: string;
  message?: string;
  actions?: { label: string; onPress: () => void }[];
};

const state = vi.hoisted(() => ({
  profile: {} as Record<string, unknown>,
  fetchPulseEnquiries: vi.fn(),
  setPulseEnquiryArchived: vi.fn(),
  archiveOldPulseEnquiries: vi.fn(),
  showAppDialog: vi.fn(),
}));

const passthrough = ({ children }: { children?: ReactNode }) => children;

vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: vi.fn() },
}));
vi.mock('@/components/app-dialog', () => ({
  showAppDialog: state.showAppDialog,
}));
vi.mock('@/components/copilot-tour', () => ({ TourTarget: passthrough }));
vi.mock('@/components/motion', () => ({
  EnterRow: passthrough,
  PressScale: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => (
    <div aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </div>
  ),
}));
vi.mock('@/components/property-viewers-sheet', () => ({
  PropertyViewersSheet: () => null,
}));
vi.mock('@/components/pulse-shortlist-sheet', () => ({
  PulseShortlistSheet: ({
    visitor,
  }: {
    visitor: { label: string; contactId: string | null } | null;
  }) => (visitor ? `Sheet for ${visitor.label} ${visitor.contactId}` : null),
}));
vi.mock('@/components/contact-photo', () => ({ ContactPhoto: () => null }));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: passthrough }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => undefined },
}));
vi.mock('@/lib/auth-store', () => ({
  useAuthStore: (select: (s: unknown) => unknown) =>
    select({ profile: state.profile }),
}));
vi.mock('@/lib/pulse', () => ({
  fetchPulseFeed: async () => [],
  fetchPulseSharedLinks: async () => [],
  fetchPulseStats: async () => null,
  fetchPulseViewedListings: async () => [],
}));
vi.mock('@/lib/pulse-enquiries', () => ({
  ENQUIRY_KIND_ICONS: {},
  fetchGateFunnel: () => new Promise(() => {}),
  fetchPulseEnquiryCounts: () => new Promise(() => {}),
  fetchPulseEnquiries: state.fetchPulseEnquiries,
  setPulseEnquiryArchived: state.setPulseEnquiryArchived,
  archiveOldPulseEnquiries: state.archiveOldPulseEnquiries,
}));

const lead = {
  kind: 'gate_lead',
  id: 'g1',
  occurred_at: new Date().toISOString(),
  contact_id: 'c1',
  contact_name: 'Fixture Visitor',
  contact_phone: null,
  property_id: 'p1',
  property_title: 'Fixture Plot',
  property_code: 'FIX-1',
  detail: { source: 'Showcase gate' },
};

let archived = false;

async function openPulse() {
  const screenPath = '../mobile/app/(app)/pulse.tsx';
  const { default: PulseScreen } = (await import(
    /* @vite-ignore */ screenPath
  )) as { default: ComponentType };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <PulseScreen />
    </QueryClientProvider>
  );
}

const lastDialog = () => state.showAppDialog.mock.lastCall![0] as Dialog;
const choose = (label: string) =>
  act(() =>
    lastDialog()
      .actions!.find((action) => action.label === label)!
      .onPress()
  );

beforeEach(() => {
  vi.resetAllMocks();
  archived = false;
  state.profile = {
    account_id: 'a1',
    account_role: 'agent',
    is_read_only: false,
  };
  state.fetchPulseEnquiries.mockImplementation(
    async (_account, _cursor, _kind, wanted) =>
      wanted === archived ? [lead] : []
  );
  state.setPulseEnquiryArchived.mockImplementation(
    async (_account: string, _row: Row, value: boolean) => {
      archived = value;
    }
  );
  state.archiveOldPulseEnquiries.mockResolvedValue(2);
});
afterEach(cleanup);

describe('[PLS-023] the mobile Pulse screen', () => {
  it('archives a row, lists it under Archived and restores it', async () => {
    await openPulse();
    fireEvent.click(await screen.findByLabelText(/^Archive enquiry/));
    await waitFor(() =>
      expect(screen.queryByText('Fixture Visitor')).toBeNull()
    );
    fireEvent.click(screen.getByText('Archived'));
    fireEvent.click(await screen.findByLabelText(/^Restore enquiry/));
    expect(await screen.findByText('Nothing archived here')).toBeTruthy();
    fireEvent.click(screen.getByText('Active'));
    expect(await screen.findByText('Fixture Visitor')).toBeTruthy();
  });

  it('archives in bulk only after its dialog is confirmed', async () => {
    await openPulse();
    fireEvent.click(await screen.findByText(/Archive older than/));
    expect(lastDialog().title).toBe('Archive old enquiries?');
    expect(lastDialog().message).toContain('awaiting approval stay');
    choose('Cancel');
    expect(state.archiveOldPulseEnquiries).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(/Archive older than/));
    choose('Archive');
    await waitFor(() =>
      expect(lastDialog().title).toBe('2 enquiries archived.')
    );
    expect(state.archiveOldPulseEnquiries).toHaveBeenCalledTimes(1);
    expect(state.archiveOldPulseEnquiries).toHaveBeenCalledWith('a1', null);
  });

  it('shows a row in Active again once it has new activity', async () => {
    archived = true;
    await openPulse();
    expect(await screen.findByText(/No active enquiries/)).toBeTruthy();
    archived = false;
    cleanup();
    await openPulse();
    expect(await screen.findByText('Fixture Visitor')).toBeTruthy();
  });

  it('keeps the row and allows a retry when an archive fails', async () => {
    state.setPulseEnquiryArchived.mockRejectedValueOnce(new Error('offline'));
    await openPulse();
    fireEvent.click(await screen.findByLabelText(/^Archive enquiry/));
    await waitFor(() =>
      expect(lastDialog().title).toBe('Could not update the enquiry')
    );
    fireEvent.click(await screen.findByLabelText(/^Archive enquiry/));
    await waitFor(() =>
      expect(screen.queryByText('Fixture Visitor')).toBeNull()
    );
  });

  it.each([
    ['one row', /^Archive enquiry/, state.setPulseEnquiryArchived],
    ['the bulk step', /Archive older than/, state.archiveOldPulseEnquiries],
  ])('shows what was saved when the reply to %s is lost', async (...args) => {
    const [, control, request] = args;
    request.mockImplementation(async () => {
      archived = true;
      throw new Error('timed out');
    });
    await openPulse();
    await screen.findByText('Fixture Visitor');
    fireEvent.click(
      screen.queryByLabelText(control) ?? screen.getByText(control)
    );
    if (request === state.archiveOldPulseEnquiries) choose('Archive');
    await waitFor(() => expect(lastDialog().title).toMatch(/^Could not/));
    await waitFor(() =>
      expect(screen.queryByText('Fixture Visitor')).toBeNull()
    );
  });

  it('says so when the bulk archive fails', async () => {
    state.archiveOldPulseEnquiries.mockRejectedValue(new Error('offline'));
    await openPulse();
    fireEvent.click(await screen.findByText(/Archive older than/));
    choose('Archive');
    await waitFor(() =>
      expect(lastDialog().title).toBe('Could not archive old enquiries')
    );
    expect(screen.getByText('Fixture Visitor')).toBeTruthy();
  });

  it.each([
    ['read-only member', { is_read_only: true }],
    ['viewer', { account_role: 'viewer' }],
  ])('offers a %s no archive control', async (_label, limits) => {
    Object.assign(state.profile, limits);
    await openPulse();
    await screen.findByText('Fixture Visitor');
    expect(screen.queryByLabelText(/^Archive enquiry/)).toBeNull();
    expect(screen.queryByText(/Archive older than/)).toBeNull();
    archived = true;
    fireEvent.click(screen.getByText('Archived'));
    await screen.findByText('Fixture Visitor');
    expect(screen.queryByLabelText(/^Restore enquiry/)).toBeNull();
  });
});

describe('[PLS-024] the mobile Pulse screen', () => {
  it('opens on enquiries and shows a visitor\u2019s shortlist from one row', async () => {
    const saved = (id: string, title: string) => ({
      ...lead,
      kind: 'shortlist',
      id,
      property_id: id,
      property_title: title,
      detail: { action: 'add', session_key: 'abcd1234' },
    });
    state.fetchPulseEnquiries.mockResolvedValue([
      saved('s1', 'Plot A'),
      saved('s2', 'Plot B'),
    ]);
    await openPulse();
    expect(await screen.findAllByText('Fixture Visitor')).toHaveLength(1);
    screen.getByText('Shortlisted 2 properties: Plot A and Plot B.');
    fireEvent.click(screen.getByLabelText('See shortlist of Fixture Visitor'));
    expect(screen.getByText('Sheet for Fixture Visitor c1')).toBeTruthy();
  });
});
