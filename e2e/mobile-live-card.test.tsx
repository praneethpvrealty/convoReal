import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-audio', () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: async () => ({ granted: false }),
  setAudioModeAsync: async () => undefined,
  useAudioRecorder: () => ({
    prepareToRecordAsync: async () => undefined,
    record: () => undefined,
    stop: async () => undefined,
    uri: null,
  }),
  useAudioRecorderState: () => ({ isRecording: false }),
}));
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => true }));
vi.mock('expo-file-system', () => ({ File: class {} }));
vi.mock('expo-router', () => ({
  router: { push: vi.fn() },
  usePathname: () => '/contacts',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => undefined },
}));
vi.mock('@/components/app-dialog', () => ({ showAppDialog: vi.fn() }));
vi.mock('@/components/contact-picker-sheet', () => ({
  ContactPickerSheet: () => null,
}));
vi.mock('@/components/live-follow-up', () => ({ LiveFollowUp: () => null }));
vi.mock('@/components/load-error', () => ({ InlineLoadError: () => null }));
vi.mock('@/components/live-people-group', () => ({
  LivePeopleGroup: () => null,
}));
vi.mock('@/components/live-text-box', () => ({ LiveTextBox: () => null }));
vi.mock('@/components/live-voice-wave', () => ({
  LiveMicPulse: () => null,
  LivePanel: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? children : null,
  LiveVoiceWave: () => null,
}));
vi.mock('@/lib/copilot', () => ({
  appHrefForWebRoute: () => null,
  transcribeCopilotAudio: vi.fn(),
}));
vi.mock('@/lib/copilot-live-transport', () => ({
  createLiveInvoice: vi.fn(),
  fetchLiveShareLinks: vi.fn(),
  recordLiveShare: vi.fn(),
  runCopilotLiveTurn: vi.fn(),
}));
vi.mock('@/lib/copilot-speech', () => ({
  readLiveMuted: async () => true,
  saveLiveMuted: async () => undefined,
  speakAloud: async () => undefined,
  stopSpeaking: async () => undefined,
}));
vi.mock('@/lib/errors', () => ({ friendlyError: (text: string) => text }));
vi.mock('@/lib/haptics', () => ({ haptic: { tap: () => undefined } }));

const invoiceCard = {
  task: 'Raise an invoice for Ravi at 1 percent',
  result: {
    title: 'Invoice draft for Ravi',
    summary: 'Brokerage of 1% on the sale value.',
    groups: [
      {
        heading: 'Invoice',
        items: [
          { title: 'Brokerage 1%', subtitle: '₹8,16,000' },
          { title: 'No GST', subtitle: 'As set in your invoice settings.' },
        ],
      },
    ],
    notes: [],
    invoice: { contactId: 'c1', percent: 1 },
  },
};

async function openLive(results: unknown[]) {
  const componentPath = '../mobile/components/copilot-live.tsx';
  const { CopilotLive } = (await import(/* @vite-ignore */ componentPath)) as {
    CopilotLive: ComponentType<Record<string, unknown>>;
  };
  render(
    <CopilotLive
      results={results}
      onResult={() => undefined}
      onEditResult={() => undefined}
      onClearResults={async () => undefined}
      onReloadResults={() => undefined}
      resultsState="ready"
      onClose={() => undefined}
      onOpenHelper={() => undefined}
      onAnswer={() => undefined}
    />
  );
  await screen.findByText('Type a task');
}

afterEach(cleanup);

describe('[CPL-038] the mobile Helper Live bar', () => {
  it('holds the result card above its controls and says the next words carry on', async () => {
    await openLive([invoiceCard]);
    expect(screen.queryByTestId('copilot-live-card')).toBeNull();
    expect(screen.queryByText(/Ask for a change/)).toBeNull();

    fireEvent.click(screen.getByLabelText('Show earlier results'));
    const card = await screen.findByTestId('copilot-live-card');
    const shell = card.parentElement!;
    expect(shell.firstElementChild).toBe(card);
    expect(shell.contains(screen.getByLabelText('End Helper Live'))).toBe(true);
    expect(card.contains(screen.getByText('Invoice draft for Ravi'))).toBe(
      true
    );
    expect(
      screen.getByText('Ask for a change, like “add 18% GST”.')
    ).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Close result'));
    expect(screen.queryByTestId('copilot-live-card')).toBeNull();
    expect(screen.queryByText(/Ask for a change/)).toBeNull();
  });

  it('holds the empty history notice in the same place', async () => {
    await openLive([]);
    fireEvent.click(screen.getByLabelText('Show earlier results'));
    const notice = await screen.findByText('No results yet');
    const end = screen.getByLabelText('End Helper Live');
    const shell = end.parentElement!.parentElement!;
    expect(shell.contains(notice)).toBe(true);
    expect(screen.getByText('Type a task')).toBeTruthy();
  });
});
