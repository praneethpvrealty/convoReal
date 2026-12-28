// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));

vi.mock('sonner', () => ({ toast: { error: toastError } }));

import { DeleteAccountButton } from './delete-account-button';

const onDeleted = vi.fn(async () => {});

const deleteButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Delete forever' });
const confirmInput = () =>
  screen.getByLabelText<HTMLInputElement>('Type DELETE to confirm');

function openAndType(text: string, appearance?: 'button' | 'link') {
  render(
    <DeleteAccountButton
      endpoint="/api/account/delete"
      consequence="Everything goes."
      details={['One thing stays.']}
      onDeleted={onDeleted}
      appearance={appearance}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
  fireEvent.change(confirmInput(), { target: { value: text } });
}

function mockDelete(ok: boolean, body: unknown) {
  const fetchMock = vi.fn(async () => ({ ok, json: async () => body }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  onDeleted.mockClear();
  toastError.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('[ACC-043] the delete account dialog every web portal shares', () => {
  it.each(['button', 'link'] as const)(
    '[ACC-043] says what goes and what stays before anything is sent (%s)',
    (appearance) => {
      const fetchMock = mockDelete(true, {});
      openAndType('', appearance);

      const text = screen.getByRole('dialog').textContent;
      expect(text).toContain('Everything goes.');
      expect(text).toContain('One thing stays.');
      expect(text).toContain('This cannot be undone.');
      expect(deleteButton().disabled).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it('[ACC-043] stays locked until DELETE is typed', () => {
    openAndType('delet');
    expect(deleteButton().disabled).toBe(true);

    fireEvent.change(confirmInput(), { target: { value: 'delete ' } });
    expect(deleteButton().disabled).toBe(false);
  });

  it('[ACC-043] forgets what was typed when it is closed', () => {
    openAndType('DELETE');
    fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));

    expect(confirmInput().value).toBe('');
    expect(deleteButton().disabled).toBe(true);
  });

  it('[ACC-043] sends the confirmation once and then signs out', async () => {
    const fetchMock = mockDelete(true, { ok: true });
    openAndType('DELETE');
    fireEvent.click(deleteButton());
    expect(deleteButton().disabled).toBe(true);
    fireEvent.click(deleteButton());

    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/account/delete', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    expect(toastError).not.toHaveBeenCalled();
  });

  it('[ACC-043] cannot be closed while the delete is running', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {}))
    );
    openAndType('DELETE');
    fireEvent.click(deleteButton());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('[ACC-043] shows why a refused delete failed and lets them try again', async () => {
    mockDelete(false, { error: 'Read-only members cannot make changes.' });
    openAndType('DELETE');
    fireEvent.click(deleteButton());

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        'Read-only members cannot make changes.'
      )
    );
    expect(onDeleted).not.toHaveBeenCalled();
    expect(deleteButton().disabled).toBe(false);
  });

  it('[ACC-043] reports a delete that never reached the server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );
    openAndType('DELETE');
    fireEvent.click(deleteButton());

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('Could not delete your account')
    );
    expect(onDeleted).not.toHaveBeenCalled();
    expect(deleteButton().disabled).toBe(false);
  });
});
