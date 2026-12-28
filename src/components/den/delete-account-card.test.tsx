// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

const { signOut } = vi.hoisted(() => ({ signOut: vi.fn(async () => {}) }));

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('./den-provider', () => ({ useDen: () => ({ signOut }) }));

import { DeleteDenAccountCard } from './delete-account-card';
import { PORTFOLIO_DELETE_CONSEQUENCE } from '@/lib/auth/account-deletion-text';

function openDialog() {
  render(<DeleteDenAccountCard />);
  fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
}

afterEach(() => {
  cleanup();
  signOut.mockClear();
  vi.unstubAllGlobals();
});

describe('[ACC-043] the delete account card in the owner portal', () => {
  it('[ACC-043] says what goes, what stays and that they are signed out', () => {
    openDialog();
    const text = screen.getByRole('dialog').textContent;
    expect(text).toContain(PORTFOLIO_DELETE_CONSEQUENCE);
    expect(text).toContain('signed out on all your devices either way');
    expect(text).toContain('Agencies keep their own record of you');
  });

  it.each([true, false])(
    '[ACC-043] signs out after the delete when loginDeleted is %s',
    async (loginDeleted) => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        json: async () => ({ ok: true, loginDeleted }),
      }));
      vi.stubGlobal('fetch', fetchMock);
      openDialog();
      fireEvent.change(screen.getByLabelText('Type DELETE to confirm'), {
        target: { value: 'DELETE' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Delete forever' }));

      await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
        '/api/den/account',
        expect.objectContaining({ method: 'DELETE' })
      );
    }
  );
});
