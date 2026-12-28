import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({
  apiFetch: vi.fn(),
  ApiError: class extends Error {
    constructor(
      readonly status: number,
      message: string
    ) {
      super(message);
    }
  },
}));

const { apiFetch, ApiError } = await import('./api');
const { openPersonalChat } = await import('./personal-share');

const URL = 'https://wa.me/919800000001?text=Hi';
const OPENED = { refusal: null, warning: null };
const open = vi.fn();

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
  open.mockReset();
  open.mockResolvedValue(true);
});

describe('[PRP-103] openPersonalChat', () => {
  it('opens the chat once the server allows it, and records nothing', async () => {
    vi.mocked(apiFetch).mockResolvedValue({ data: { allowed: true } });
    await expect(openPersonalChat('c1', URL, open)).resolves.toEqual(OPENED);
    expect(open).toHaveBeenCalledExactlyOnceWith(URL);
    expect(vi.mocked(apiFetch).mock.calls).toEqual([
      ['/api/contacts/c1/personal-chat'],
    ]);
  });

  it('warns while WhatsApp is limiting messages to them, and opens once confirmed', async () => {
    vi.mocked(apiFetch).mockResolvedValue({
      data: { allowed: true, warning: 'WhatsApp is limiting messages' },
    });
    await expect(openPersonalChat('c1', URL, open)).resolves.toEqual({
      refusal: null,
      warning: 'WhatsApp is limiting messages',
    });
    expect(open).not.toHaveBeenCalled();

    await expect(openPersonalChat('c1', URL, open, true)).resolves.toEqual(
      OPENED
    );
    expect(open).toHaveBeenCalledExactlyOnceWith(URL);
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it('opens the chat when the limit could not be checked', async () => {
    const failures = [
      new Error('Network request failed'),
      new ApiError(408, 'The server did not respond'),
      new ApiError(429, 'Too many requests'),
      new ApiError(500, 'Internal error'),
    ];
    for (const failure of failures) {
      vi.mocked(apiFetch).mockRejectedValue(failure);
      await expect(openPersonalChat('c1', URL, open)).resolves.toEqual(OPENED);
    }
    expect(open).toHaveBeenCalledTimes(failures.length);
  });

  it('opens no chat when the server refuses it', async () => {
    vi.mocked(apiFetch).mockRejectedValue(
      new ApiError(404, 'Contact not found')
    );
    await expect(openPersonalChat('c1', URL, open)).resolves.toEqual({
      refusal: 'Contact not found',
      warning: null,
    });
    expect(open).not.toHaveBeenCalled();
  });

  it('says so when WhatsApp itself would not open', async () => {
    vi.mocked(apiFetch).mockResolvedValue({ data: { allowed: true } });
    open.mockRejectedValue(new Error('no handler'));
    await expect(openPersonalChat('c1', URL, open)).resolves.toEqual({
      refusal: expect.stringMatching(/could not be opened/),
      warning: null,
    });
  });
});
