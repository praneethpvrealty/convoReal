// @vitest-environment happy-dom

import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';

import ResetPasswordPage from './page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));

const confirm = vi.fn<typeof fetch>();

beforeEach(() => {
  confirm.mockReset();
  confirm.mockResolvedValue(Response.json({ success: true }));
  vi.stubGlobal('fetch', confirm);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const open = (address: string) => {
  window.history.replaceState(null, '', address);
  render(<ResetPasswordPage />);
};

const choose = async (password: string) => {
  for (const label of ['New Password', 'Confirm Password']) {
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: password },
    });
  }
  fireEvent.submit(screen.getByLabelText('New Password').closest('form')!);
  await screen.findByText('Password Updated');
};

it('[ACC-046] sends the token after the # in the body, never in an address', async () => {
  open('/reset-password#token=made-up_token');
  await choose('new-password');
  expect(confirm).toHaveBeenCalledTimes(1);
  const [address, init] = confirm.mock.calls[0];
  expect(address).toBe('/api/auth/reset-password/confirm');
  expect(JSON.parse(String(init?.body))).toEqual({
    token: 'made-up_token',
    password: 'new-password',
  });
});

it.each([
  '/reset-password',
  '/reset-password#',
  '/reset-password#token=',
  '/reset-password#access_token=other',
  '/reset-password?token=in-the-query',
])('[ACC-046] calls %s an invalid link', (address) => {
  open(address);
  expect(screen.getByText('Invalid Link')).toBeTruthy();
  expect(screen.queryByLabelText('New Password')).toBeNull();
});

const openInSameTab = (address: string) =>
  act(() => {
    window.history.replaceState(null, '', address);
    window.dispatchEvent(new Event('hashchange'));
  });

it('[ACC-046] starts afresh when a second link is opened in the same tab', async () => {
  confirm.mockResolvedValueOnce(
    Response.json({ error: 'The first link has expired.' }, { status: 400 })
  );
  open('/reset-password#token=first');
  const field = () => screen.getByLabelText<HTMLInputElement>('New Password');
  for (const label of ['New Password', 'Confirm Password']) {
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: 'typed-for-the-first' },
    });
  }
  fireEvent.submit(field().closest('form')!);
  await screen.findByText('The first link has expired.');

  openInSameTab('/reset-password#token=second');

  expect(screen.queryByText('The first link has expired.')).toBeNull();
  expect(field().value).toBe('');
  await choose('new-password');
  expect(JSON.parse(String(confirm.mock.calls[1][1]?.body)).token).toBe(
    'second'
  );
});

it('opens the form from the page the server sent, without a mismatch', () => {
  const complaints = vi.spyOn(console, 'error').mockImplementation(() => {});
  window.history.replaceState(null, '', '/reset-password#token=made-up_token');
  const container = document.createElement('div');
  document.body.append(container);
  container.innerHTML = renderToString(<ResetPasswordPage />);
  render(<ResetPasswordPage />, { container, hydrate: true });
  expect(screen.getByLabelText('New Password')).toBeTruthy();
  expect(complaints).not.toHaveBeenCalled();
  complaints.mockRestore();
  container.remove();
});

it('does not call the link invalid before the browser has read it', () => {
  expect(renderToString(<ResetPasswordPage />)).toBe('');
});
