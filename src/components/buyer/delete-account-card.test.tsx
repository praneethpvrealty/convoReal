// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

const { signOut, toastError } = vi.hoisted(() => ({
  signOut: vi.fn(async () => {}),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: toastError } }));
vi.mock('./buyer-provider', () => ({ useBuyer: () => ({ signOut }) }));

import { DeleteBuyerAccountCard } from './delete-account-card';

const deleteButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Delete forever' });

function openAndType(text: string) {
  render(<DeleteBuyerAccountCard />);
  fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
  fireEvent.change(screen.getByLabelText('Type DELETE to confirm'), {
    target: { value: text },
  });
}

function mockDelete(ok: boolean, body: unknown) {
  const fetchMock = vi.fn(async () => ({ ok, json: async () => body }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  signOut.mockClear();
  toastError.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('[ACC-041] the delete account card in the buyer portal', () => {
  it('[ACC-041] says what goes and what stays before anything is deleted', () => {
    const fetchMock = mockDelete(true, {});
    openAndType('');

    const text = screen.getByRole('dialog').textContent;
    expect(text).toContain('shortlist are deleted permanently');
    expect(text).toContain('WhatsApp property alerts from your agencies stop');
    expect(text).toContain('unless you also use it for a ConvoReal workspace');
    expect(text).toContain('signed out on all your devices');
    expect(text).toContain('Agencies keep their own record of you');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('[ACC-041] stays locked until DELETE is typed', () => {
    openAndType('delet');
    expect(deleteButton().disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Type DELETE to confirm'), {
      target: { value: 'delete ' },
    });
    expect(deleteButton().disabled).toBe(false);
  });

  it.each([true, false])(
    '[ACC-041] signs out after the delete when loginDeleted is %s',
    async (loginDeleted) => {
      const fetchMock = mockDelete(true, { ok: true, loginDeleted });
      openAndType('DELETE');
      fireEvent.click(deleteButton());

      await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/buyer/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      expect(toastError).not.toHaveBeenCalled();
    }
  );

  it('[ACC-041] keeps the buyer signed in and able to retry when the delete fails', async () => {
    mockDelete(false, { error: 'Could not delete your account' });
    openAndType('DELETE');
    fireEvent.click(deleteButton());

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('Could not delete your account')
    );
    expect(signOut).not.toHaveBeenCalled();
    expect(deleteButton().disabled).toBe(false);
  });

  it('[ACC-041] reports a delete that never reached the server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );
    openAndType('DELETE');
    fireEvent.click(deleteButton());

    await waitFor(() => expect(toastError).toHaveBeenCalledOnce());
    expect(signOut).not.toHaveBeenCalled();
  });
});
