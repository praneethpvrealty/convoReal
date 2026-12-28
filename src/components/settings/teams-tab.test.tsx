// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

import { TeamsTab } from './teams-tab';

const viewer = vi.hoisted(() => ({ id: 'north-leader', isOrgManager: false }));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: viewer.id },
    isOrgManager: viewer.isOrgManager,
    isOrgLeader: !viewer.isOrgManager,
  }),
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/components/ui/select', () => ({
  Select: ({ children }: { children: React.ReactNode }) => (
    <div role="listbox">{children}</div>
  ),
  SelectTrigger: ({ children }: { children: React.ReactNode }) => children,
  SelectValue: ({ placeholder }: { placeholder?: string }) => (
    <span>{placeholder}</span>
  ),
  SelectContent: ({ children }: { children: React.ReactNode }) => children,
  SelectItem: ({ children }: { children: React.ReactNode }) => (
    <div role="option" aria-selected={false}>
      {children}
    </div>
  ),
}));

const member = (user_id: string, org_role: string, team_id: string | null) => ({
  user_id,
  full_name: user_id,
  org_role,
  team_id,
});

const MEMBERS = [
  member('owner', 'org_manager', null),
  member('north-leader', 'org_leader', 'north'),
  member('west-leader', 'org_leader', null),
  member('free-agent', 'org_agent', null),
  member('north-agent', 'org_agent', 'north'),
  member('south-agent', 'org_agent', 'south'),
];

const TEAMS = [
  { id: 'north', name: 'North', leader_id: 'north-leader' },
  { id: 'east', name: 'East', leader_id: 'north-leader' },
  { id: 'west', name: 'West', leader_id: 'west-leader' },
  { id: 'south', name: 'South', leader_id: null },
];

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.endsWith('/teams') ? { teams: TEAMS } : { members: MEMBERS }
          )
        )
    )
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function offered() {
  render(<TeamsTab />);
  await screen.findByText('North', { selector: 'h3' });
  return screen
    .getAllByRole('listbox')
    .filter((box) => within(box).queryByText('Choose a member...'))
    .map((box) =>
      within(box)
        .queryAllByRole('option')
        .map((option) => option.textContent)
    );
}

describe('[ACC-032] Settings > Teams, "Add member"', () => {
  it('offers a leader agents in no team or in another of their teams', async () => {
    viewer.id = 'north-leader';
    viewer.isOrgManager = false;
    expect(await offered()).toEqual([
      ['free-agent'],
      ['free-agent', 'north-agent'],
    ]);
  });

  it('offers a leader who is in no team the agents in no team', async () => {
    viewer.id = 'west-leader';
    viewer.isOrgManager = false;
    expect(await offered()).toEqual([['free-agent']]);
  });

  it('offers the owner everyone who is not in the team', async () => {
    viewer.id = 'owner';
    viewer.isOrgManager = true;
    expect(await offered()).toEqual([
      ['west-leader', 'free-agent', 'south-agent'],
      [
        'north-leader',
        'west-leader',
        'free-agent',
        'north-agent',
        'south-agent',
      ],
      [
        'north-leader',
        'west-leader',
        'free-agent',
        'north-agent',
        'south-agent',
      ],
      ['north-leader', 'west-leader', 'free-agent', 'north-agent'],
    ]);
  });
});
