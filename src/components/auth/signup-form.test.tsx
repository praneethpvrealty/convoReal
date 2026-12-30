// @vitest-environment happy-dom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  params: new URLSearchParams(),
  signUp: vi.fn(),
  startMetaPixel: vi.fn(),
  trackMetaPixel: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => mocks.params,
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signUp: mocks.signUp } }),
}));

vi.mock('@/lib/auth/signup-attempt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/signup-attempt')>()),
  recordSignupAttempt: vi.fn(),
}));

vi.mock('@/lib/marketing/meta-pixel', () => ({
  startMetaPixel: mocks.startMetaPixel,
  trackMetaPixel: mocks.trackMetaPixel,
}));

import { SignupForm } from './signup-form';

const PIXEL = '123456789012345';

function submitForm() {
  fireEvent.change(screen.getByLabelText('Full name'), {
    target: { value: 'Asha Rao' },
  });
  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: 'asha@example.com' },
  });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'secret12' },
  });
  fireEvent.change(screen.getByLabelText('Confirm password'), {
    target: { value: 'secret12' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('SignupForm Meta Pixel [ACC-016]', () => {
  beforeEach(() => {
    mocks.params = new URLSearchParams();
    mocks.signUp.mockReset().mockResolvedValue({
      data: { user: { id: 'new-user', identities: [{ id: 'identity' }] } },
      error: null,
    });
    mocks.startMetaPixel.mockReset();
    mocks.trackMetaPixel.mockReset();
    window.localStorage.clear();
    window.history.replaceState(null, '', '/signup');
  });
  afterEach(cleanup);

  it('starts the pixel for a plain visit and reports a completed sign-up', async () => {
    render(<SignupForm inviteRequired={false} metaPixelId={PIXEL} />);
    expect(mocks.startMetaPixel).toHaveBeenCalledWith(PIXEL);
    expect(mocks.trackMetaPixel).not.toHaveBeenCalled();

    submitForm();

    await waitFor(() => screen.getByText('Check your email'));
    expect(mocks.trackMetaPixel).toHaveBeenCalledTimes(1);
    expect(mocks.trackMetaPixel).toHaveBeenCalledWith(
      PIXEL,
      'CompleteRegistration'
    );
  });

  it('reports nothing when the sign-up is refused', async () => {
    mocks.signUp.mockResolvedValue({
      error: { message: 'User already registered' },
    });
    render(<SignupForm inviteRequired={false} metaPixelId={PIXEL} />);

    submitForm();

    await waitFor(() => screen.getByText('User already registered'));
    expect(mocks.trackMetaPixel).not.toHaveBeenCalled();
  });

  it('reports nothing when the email already has an account', async () => {
    mocks.signUp.mockResolvedValue({
      data: { user: { id: 'obfuscated', identities: [] } },
      error: null,
    });
    render(<SignupForm inviteRequired={false} metaPixelId={PIXEL} />);

    submitForm();

    await waitFor(() => screen.getByText('Check your email'));
    expect(mocks.trackMetaPixel).not.toHaveBeenCalled();
  });

  it.each(['invite', 'beta'])(
    'never starts the pixel on a link that carries a %s token',
    async (param) => {
      mocks.params = new URLSearchParams({ [param]: 'secret-token' });
      render(<SignupForm inviteRequired={false} metaPixelId={PIXEL} />);

      submitForm();

      await waitFor(() => screen.getByText('Check your email'));
      expect(mocks.startMetaPixel).not.toHaveBeenCalled();
      expect(mocks.trackMetaPixel).not.toHaveBeenCalled();
    }
  );

  it('never starts the pixel on a visit from the mobile app, even once the tag is gone', async () => {
    window.history.replaceState(null, '', '/signup?utm_source=mobile_app');
    render(<SignupForm inviteRequired={false} metaPixelId={PIXEL} />);
    cleanup();
    window.history.replaceState(null, '', '/signup');
    render(<SignupForm inviteRequired={false} metaPixelId={PIXEL} />);

    submitForm();

    await waitFor(() => screen.getByText('Check your email'));
    expect(mocks.signUp).toHaveBeenCalledTimes(1);
    expect(mocks.startMetaPixel).not.toHaveBeenCalled();
    expect(mocks.trackMetaPixel).not.toHaveBeenCalled();
  });

  it('loads nothing when no pixel id is configured', async () => {
    render(<SignupForm inviteRequired={false} />);

    submitForm();

    await waitFor(() => screen.getByText('Check your email'));
    expect(mocks.startMetaPixel).not.toHaveBeenCalled();
    expect(mocks.trackMetaPixel).not.toHaveBeenCalled();
  });
});
