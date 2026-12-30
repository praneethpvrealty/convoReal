// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { toast } from 'sonner';

import { PasswordForm } from './password-form';

const { auth, removeSignedOutPhones } = vi.hoisted(() => ({
  auth: { signInWithPassword: vi.fn(), updateUser: vi.fn() },
  removeSignedOutPhones: vi.fn(async () => {}),
}));

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth }) }));
vi.mock('@/lib/auth/end-session', () => ({ removeSignedOutPhones }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ profile: { email: 'asha@example.com' } }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ok = { error: null };
const refused = { error: { message: 'refused' } };

async function changePassword() {
  render(<PasswordForm />);
  const fill = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fill('Current password', 'old-password');
  fill('New password', 'new-password');
  fill('Confirm new password', 'new-password');
  fireEvent.submit(screen.getByLabelText('Current password').closest('form')!);
  await vi.waitFor(() =>
    expect(
      vi.mocked(toast.success).mock.calls.length +
        vi.mocked(toast.error).mock.calls.length
    ).toBe(1)
  );
}

beforeEach(() => {
  auth.signInWithPassword.mockResolvedValue(ok);
  auth.updateUser.mockResolvedValue(ok);
});
afterEach(cleanup);

it('[ACC-026] takes phones off the notification list once the password has changed', async () => {
  auth.updateUser.mockImplementation(async () => {
    expect(removeSignedOutPhones).not.toHaveBeenCalled();
    return ok;
  });
  await changePassword();
  expect(removeSignedOutPhones).toHaveBeenCalledExactlyOnceWith(auth);
  expect(toast.success).toHaveBeenCalledWith('Password updated');
});

it.each(['signInWithPassword', 'updateUser'] as const)(
  '[ACC-026] leaves phones alone when %s is refused',
  async (step) => {
    auth[step].mockResolvedValue(refused);
    await changePassword();
    expect(removeSignedOutPhones).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  }
);
