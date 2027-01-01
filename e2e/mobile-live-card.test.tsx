import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-audio', () => {
  const recorder = {
    prepareToRecordAsync: async () => undefined,
    record: () => undefined,
    stop: async () => undefined,
    uri: null,
  };
  const state = { isRecording: false };
  return {
    RecordingPresets: { HIGH_QUALITY: {} },
    requestRecordingPermissionsAsync: async () => ({ granted: false }),
    setAudioModeAsync: async () => undefined,
    useAudioRecorder: () => recorder,
    useAudioRecorderState: () => state,
  };
});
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
vi.mock('@/components/app-dialog', () => ({
  AppDialog: () => null,
  showAppDialog: vi.fn(),
}));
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
const confirmLiveCommand = vi.fn();
const saveLiveNote = vi.fn();
const readLiveCallNumber = vi.fn();
const startCall = vi.fn();
const callLog: { onNavigate?: () => void } = {};
vi.mock('@/lib/use-call-log', () => ({
  useCallLog: (hooks: { onNavigate?: () => void } = {}) => {
    callLog.onNavigate = hooks.onNavigate;
    return { startCall, callLogProps: { visible: false } };
  },
}));
const invalidateQueries = vi.fn(async () => undefined);
vi.mock('@/lib/query', () => ({ queryClient: { invalidateQueries } }));
vi.mock('@/lib/copilot-live-transport', () => ({
  createLiveInvoice: vi.fn(),
  confirmLiveCommand: (...args: unknown[]) => confirmLiveCommand(...args),
  fetchLiveShareLinks: vi.fn(),
  recordLiveShare: vi.fn(),
  runCopilotLiveTurn: vi.fn(),
  saveLiveNote: (...args: unknown[]) => saveLiveNote(...args),
  readLiveCallNumber: (...args: unknown[]) => readLiveCallNumber(...args),
}));
vi.mock('@/lib/copilot-speech', () => ({
  readLiveMuted: async () => true,
  saveLiveMuted: async () => undefined,
  speakAloud: async () => undefined,
  stopSpeaking: async () => undefined,
}));
vi.mock('@/lib/errors', () => ({ friendlyError: (text: string) => text }));
vi.mock('@/lib/haptics', () => ({
  haptic: {
    tap: () => undefined,
    success: () => undefined,
    warn: () => undefined,
  },
}));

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

const meetingCard = {
  task: 'Schedule a meeting with Anand Rao on 4 January at 11 am',
  result: {
    title: 'Meeting with Anand Rao',
    summary: 'Check the details and confirm.',
    groups: [{ items: [{ label: 'When', subtitle: 'Mon 4 Jan, 11:00 am' }] }],
    notes: ['Nothing is saved until you confirm.'],
    command: {
      id: 'a1',
      type: 'create_event',
      confirmLabel: 'Add to calendar',
    },
  },
};

async function openLive(
  results: unknown[],
  onEditResult: (edit: unknown) => void = () => undefined
) {
  const componentPath = '../mobile/components/copilot-live.tsx';
  const { CopilotLive } = (await import(/* @vite-ignore */ componentPath)) as {
    CopilotLive: ComponentType<Record<string, unknown>>;
  };
  render(
    <CopilotLive
      results={results}
      onResult={() => undefined}
      onEditResult={onEditResult}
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

describe('[CPL-058] a drafted change on the mobile Helper Live card', () => {
  it('saves it from the card and refreshes the calendar', async () => {
    confirmLiveCommand.mockResolvedValue({ navigateTo: '/calendar' });
    const edits: Array<(kept: unknown, index: number) => unknown> = [];
    await openLive([meetingCard], (edit) => edits.push(edit as never));
    fireEvent.click(screen.getByLabelText('Show earlier results'));
    expect(
      await screen.findByText('Say a change, like “make it 11 am”, or confirm.')
    ).toBeTruthy();

    fireEvent.click(screen.getByText('Add to calendar'));
    await vi.waitFor(() => expect(edits).toHaveLength(1));
    expect(confirmLiveCommand).toHaveBeenCalledWith(meetingCard.result.command);
    const other = { title: '3 buyers', groups: [], notes: [] };
    expect(edits[0](other, 0)).toBe(other);
    const saved = edits[0](meetingCard.result, 1) as {
      summary: string;
      command?: unknown;
      notes: string[];
    };
    expect(saved.summary).toBe('Saved.');
    expect(saved.command).toBeUndefined();
    expect(saved.notes).toEqual([]);
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['appointments'],
    });
  });

  it('keeps the card and says why when saving fails', async () => {
    confirmLiveCommand.mockResolvedValue({
      error: 'This card expired. Ask again to redo it.',
    });
    const edits: unknown[] = [];
    await openLive([meetingCard], (edit) => edits.push(edit));
    await screen.findByText(/Microphone access is off/);
    fireEvent.click(screen.getByLabelText('Show earlier results'));
    fireEvent.click(await screen.findByText('Add to calendar'));
    expect(
      await screen.findByText('This card expired. Ask again to redo it.')
    ).toBeTruthy();
    expect(edits).toEqual([]);
    expect(screen.getByText('Add to calendar')).toBeTruthy();
  });
});

describe('[CPL-059] a note drafted on the mobile Helper Live card', () => {
  const noteCard = {
    task: 'Note that Anand Rao wants possession by March',
    result: {
      title: 'Note for Anand Rao',
      text: 'Wants possession by March.',
      groups: [],
      notes: ['Not saved yet. Tap Save note to keep it.'],
      note: {
        id: '22222222-2222-4222-8222-222222222222',
        contactId: '11111111-1111-4111-8111-111111111111',
        text: 'Wants possession by March.',
      },
    },
  };

  it('saves it from the card and refreshes the contact’s notes', async () => {
    saveLiveNote.mockResolvedValue({ navigateTo: '/contacts?contactId=c1' });
    const edits: Array<(kept: unknown, index: number) => unknown> = [];
    await openLive([noteCard], (edit) => edits.push(edit as never));
    fireEvent.click(screen.getByLabelText('Show earlier results'));
    expect(
      await screen.findByText('Say a change to the note, or save it.')
    ).toBeTruthy();

    fireEvent.click(screen.getByText('Save note'));
    await vi.waitFor(() => expect(edits).toHaveLength(1));
    expect(saveLiveNote).toHaveBeenCalledWith(noteCard.result.note);
    const other = { title: '3 buyers', groups: [], notes: [] };
    expect(edits[0](other, 0)).toBe(other);
    const saved = edits[0](noteCard.result, 1) as {
      summary: string;
      note?: unknown;
      notes: string[];
    };
    expect(saved.summary).toBe('Saved on the contact.');
    expect(saved.note).toBeUndefined();
    expect(saved.notes).toEqual([]);
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['contact-notes', noteCard.result.note.contactId],
    });
  });

  it('keeps the note and says why when saving fails', async () => {
    saveLiveNote.mockResolvedValue({
      error: 'That contact is no longer here.',
    });
    const edits: unknown[] = [];
    await openLive([noteCard], (edit) => edits.push(edit));
    await screen.findByText(/Microphone access is off/);
    fireEvent.click(screen.getByLabelText('Show earlier results'));
    fireEvent.click(await screen.findByText('Save note'));
    expect(
      await screen.findByText('That contact is no longer here.')
    ).toBeTruthy();
    expect(edits).toEqual([]);
    expect(screen.getByText('Save note')).toBeTruthy();
  });
});

describe('[CPL-061] calling from a row on the mobile Helper Live card', () => {
  const callCard = {
    task: 'Who should I call today',
    result: {
      title: '1 buyer and 1 listing',
      groups: [
        {
          items: [
            {
              label: 'Anand Rao',
              subtitle: 'Buyer',
              navigateTo: '/contacts?contactId=c1',
              ref: { entity: 'contacts', id: 'c1' },
            },
            {
              label: 'Corner site',
              navigateTo: '/inventory?propertyId=p1',
              ref: { entity: 'properties', id: 'p1' },
            },
          ],
        },
      ],
      notes: [],
    },
  };

  it('reads the number when Call is tapped and starts the app’s own call flow', async () => {
    readLiveCallNumber.mockResolvedValue({
      id: 'c1',
      name: 'Anand Rao',
      phone: '+919845012345',
    });
    await openLive([callCard]);
    fireEvent.click(screen.getByLabelText('Show earlier results'));
    const call = await screen.findByLabelText('Call Anand Rao');
    expect(screen.queryByLabelText('Call Corner site')).toBeNull();
    expect(readLiveCallNumber).not.toHaveBeenCalled();

    fireEvent.click(call);
    await vi.waitFor(() =>
      expect(startCall).toHaveBeenCalledWith({
        id: 'c1',
        name: 'Anand Rao',
        phone: '+919845012345',
      })
    );
    expect(readLiveCallNumber).toHaveBeenCalledWith('c1');

    act(() => callLog.onNavigate?.());
    expect(screen.queryByLabelText('Call Anand Rao')).toBeNull();
  });

  it('says so when the contact has no number, and dials nothing', async () => {
    startCall.mockClear();
    readLiveCallNumber.mockResolvedValue({
      error: 'No phone number is saved for this contact.',
    });
    await openLive([callCard]);
    await screen.findByText(/Microphone access is off/);
    fireEvent.click(screen.getByLabelText('Show earlier results'));
    fireEvent.click(await screen.findByLabelText('Call Anand Rao'));
    expect(
      await screen.findByText('No phone number is saved for this contact.')
    ).toBeTruthy();
    expect(startCall).not.toHaveBeenCalled();
  });
});
