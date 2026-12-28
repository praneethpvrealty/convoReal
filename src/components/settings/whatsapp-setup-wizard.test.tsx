// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

const auth = vi.hoisted(() => ({ isOwner: true }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    accountId: 'acc-1',
    user: { id: 'user-1' },
    loading: false,
    profileLoading: false,
    isOwner: auth.isOwner,
  }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
    };
    return { from: () => query };
  },
}));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WhatsAppConfig } from './whatsapp-config';
import { WhatsAppSetupWizard } from './whatsapp-setup-wizard';

const FALSE_REASSURANCE =
  /stay backed up|chats .{0,20}(are )?not deleted|keep using the app/i;
const OWN_APP_ROUTE =
  /developers\.facebook\.com|create (a|your) (meta )?app|system user|generate new token/i;

function text() {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ');
}

beforeEach(() => {
  auth.isOwner = true;
  vi.stubEnv('NEXT_PUBLIC_WHATSAPP_ESU_APP_ID', '777');
  vi.stubEnv('NEXT_PUBLIC_WHATSAPP_ESU_CONFIG_ID', '888');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ connected: false, reason: 'no_config' }))
  );
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('[WAN-009] moving a number that is already on WhatsApp', () => {
  it('warns on the setup page that deleting the account erases its chats', () => {
    render(<WhatsAppSetupWizard />);
    expect(text()).toContain('permanently erases its chats');
    expect(text()).toContain('Use a new SIM or an unused number if you can.');
    expect(text()).not.toMatch(FALSE_REASSURANCE);
  });

  it('warns in the Do it for me form once the number is said to be in use', () => {
    render(<WhatsAppSetupWizard />);
    fireEvent.click(screen.getByText('Do it for me'));
    expect(text()).not.toContain('permanently erases its chats');

    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));

    expect(text()).toContain('We suggest a new number');
    expect(text()).toContain('permanently erases its chats');
    expect(text()).not.toMatch(FALSE_REASSURANCE);
  });
});

describe("[WAN-010] no route through the customer's own Meta app", () => {
  it('offers Connect with Meta and Do it for me, and no app or token steps', () => {
    render(<WhatsAppSetupWizard />);
    expect(screen.getByText('Connect in one step')).toBeTruthy();
    expect(screen.getByText('Do it for me')).toBeTruthy();
    expect(text()).not.toMatch(OWN_APP_ROUTE);
    expect(document.querySelector('input')).toBeNull();
  });

  it('brings back someone who had stopped halfway through the old steps', async () => {
    localStorage.setItem(
      'wa_setup_progress_acc-1',
      JSON.stringify({ mode: 'guided', step: 4 })
    );
    render(<WhatsAppSetupWizard />);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(screen.getByText('Connect in one step')).toBeTruthy();
  });

  it('tells a member who is not the owner who can connect', () => {
    auth.isOwner = false;
    render(<WhatsAppSetupWizard />);
    expect(screen.queryByText('Connect in one step')).toBeNull();
    expect(text()).toContain('Only the account owner can connect');
  });

  it('keeps the token form in Settings closed, and says whose token it takes', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WhatsAppConfig />
      </QueryClientProvider>
    );
    await waitFor(() => screen.getByText('Connect in one step'));
    expect(text()).not.toMatch(OWN_APP_ROUTE);
    expect(screen.queryByText('Permanent Access Token')).toBeNull();
    expect(screen.queryByText('Save Configuration')).toBeNull();

    fireEvent.click(screen.getByText('ConvoReal gave me an access token'));

    expect(screen.getByText('Permanent Access Token')).toBeTruthy();
    expect(screen.getByText('Save Configuration')).toBeTruthy();
    expect(text()).toContain('A token from your own Meta app is refused');
  });
});
