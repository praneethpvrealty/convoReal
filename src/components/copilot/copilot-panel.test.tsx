// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const copilot = vi.hoisted(() => ({ handoff: null as unknown }));
vi.mock('./copilot-context', () => ({
  useCopilot: () => ({
    panelOpen: true,
    closePanel: vi.fn(),
    startTour: vi.fn(),
    startLive: vi.fn(),
    handoff: copilot.handoff,
    clearHandoff: vi.fn(),
  }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/hooks/useLocale', () => ({
  useLocale: () => ({ language: 'en', t: (key: string) => key }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ accountId: 'a1' }) }));
vi.mock('./copilot-entity-picker', () => ({ CopilotEntityPicker: () => null }));

import { CopilotPanel } from './copilot-panel';

const failure = 'Could not save this card.';

function card(timeAssumed: boolean, title = 'Sample discussion') {
  return {
    id: 'card-1',
    type: 'create_event',
    title: 'Add this meeting to the calendar?',
    description: '',
    confirmLabel: timeAssumed ? 'Add at 10:00 am' : 'Add to calendar',
    fields: [{ label: 'What', value: title, edit: 'title' }],
    event: {
      title,
      date: '2030-01-08',
      time: '10:00',
      timeAssumed,
      contactId: null,
      unmatchedName: null,
      suggestions: [],
      location: null,
    },
  };
}
function show(timeAssumed: boolean) {
  copilot.handoff = {
    message: 'Sample request',
    answer: { reply: 'Here it is', action: card(timeAssumed) },
  };
  render(<CopilotPanel />);
}
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'PATCH'
        ? Response.json({ data: card(false, 'New title') })
        : Response.json({ error: failure }, { status: 500 })
    )
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a calendar card whose save failed', () => {
  it('[CPL-057] drops the old failure once a change is stored', async () => {
    show(false);
    press('Add to calendar');
    await screen.findByText(failure);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    press(/^Change What/);
    press('Update card');
    await screen.findByRole('button', { name: 'Add to calendar' });
    expect(screen.queryByText(failure)).toBeNull();
  });

  it('[CPL-055] still names the assumed time', async () => {
    show(true);
    press('Add at 10:00 am');
    await screen.findByText(failure);
    expect(
      screen.getByRole('button', { name: 'Add at 10:00 am' })
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
