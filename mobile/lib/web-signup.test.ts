import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openWebSignup, webSignupUrl } from './web-signup';

const { openBrowserAsync } = vi.hoisted(() => ({ openBrowserAsync: vi.fn() }));

vi.mock('expo-web-browser', () => ({ openBrowserAsync }));
vi.mock('./env', () => ({ ENV: { apiBaseUrl: 'https://app.test' } }));

const SIGNUP_URL =
  'https://app.test/signup?utm_source=mobile_app&utm_medium=login';

describe('[ACC-019] web sign-up from the mobile login', () => {
  beforeEach(() =>
    openBrowserAsync.mockReset().mockResolvedValue({ type: 'opened' })
  );

  it('[ACC-019] points at the sign-up page of the configured web app, tagged as an app visit', () => {
    expect(webSignupUrl()).toBe(SIGNUP_URL);
  });

  it('[ACC-019] opens that page once in the in-app browser', async () => {
    await openWebSignup();

    expect(openBrowserAsync).toHaveBeenCalledTimes(1);
    expect(openBrowserAsync).toHaveBeenCalledWith(SIGNUP_URL);
  });

  it('[ACC-019] passes a browser failure on to the caller', async () => {
    openBrowserAsync.mockRejectedValueOnce(new Error('no browser'));

    await expect(openWebSignup()).rejects.toThrow('no browser');
  });
});
