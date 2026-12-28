// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

const { auth } = vi.hoisted(() => ({
  auth: { accountRole: null as string | null, signOut: vi.fn(async () => {}) },
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));

import { DeleteStaffAccountButton } from './delete-staff-account-button';
import { deleteAccountConsequence } from '@/lib/auth/account-deletion-text';

const SUBSCRIPTION = 'its ConvoReal subscription is cancelled at once';

function dialogTextFor(role: string | null) {
  auth.accountRole = role;
  render(<DeleteStaffAccountButton />);
  fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
  return screen.getByRole('dialog').textContent ?? '';
}

afterEach(() => {
  cleanup();
  auth.signOut.mockClear();
  vi.unstubAllGlobals();
});

describe('[ACC-043] what the staff delete on the website says and does', () => {
  it('[ACC-043] tells an owner the workspace and its subscription go', () => {
    const text = dialogTextFor('owner');
    expect(text).toContain(deleteAccountConsequence('owner'));
    expect(text).toContain(SUBSCRIPTION);
    expect(text).toContain('signed out on all your devices');
  });

  it.each(['admin', 'agent', 'viewer'])(
    '[ACC-043] tells an %s the workspace stays, with nothing about a subscription',
    (role) => {
      const text = dialogTextFor(role);
      expect(text).toContain(deleteAccountConsequence(role));
      expect(text).toContain('stay with your organisation');
      expect(text).not.toContain(SUBSCRIPTION);
    }
  );

  it('[ACC-043] states both outcomes while the role is not known', () => {
    const text = dialogTextFor(null);
    expect(text).toContain(deleteAccountConsequence(null));
    expect(text).toContain(SUBSCRIPTION);
  });

  it('[ACC-043] deletes the staff login and signs out', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, workspaceDeleted: true }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    dialogTextFor('owner');
    fireEvent.change(screen.getByLabelText('Type DELETE to confirm'), {
      target: { value: 'DELETE' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete forever' }));

    await waitFor(() => expect(auth.signOut).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/api/account/delete',
      expect.objectContaining({ method: 'DELETE' })
    );
  });
});
