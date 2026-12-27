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
const open = vi.fn();

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
  open.mockReset();
  open.mockResolvedValue(true);
});

describe('[PRP-103] openPersonalChat', () => {
  it('opens the chat once the server allows it, and records nothing', async () => {
    vi.mocked(apiFetch).mockResolvedValue({ data: { allowed: true } });
    await expect(openPersonalChat('c1', URL, open)).resolves.toBeNull();
    expect(open).toHaveBeenCalledExactlyOnceWith(URL);
    expect(vi.mocked(apiFetch).mock.calls).toEqual([
      ['/api/contacts/c1/personal-chat'],
    ]);
  });

  it('opens no chat while WhatsApp is limiting messages to them', async () => {
    vi.mocked(apiFetch).mockRejectedValue(
      new ApiError(409, 'WhatsApp is limiting marketing messages to them')
    );
    await expect(openPersonalChat('c1', URL, open)).resolves.toBe(
      'WhatsApp is limiting marketing messages to them'
    );
    expect(open).not.toHaveBeenCalled();
  });

  it('opens no chat when the limit could not be checked', async () => {
    for (const failure of [
      new Error('Network request failed'),
      new ApiError(408, 'The server did not respond'),
      new ApiError(500, 'Internal error'),
    ]) {
      vi.mocked(apiFetch).mockRejectedValue(failure);
      await expect(openPersonalChat('c1', URL, open)).resolves.toMatch(
        /the chat was not opened/
      );
    }
    expect(open).not.toHaveBeenCalled();
  });

  it('says so when WhatsApp itself would not open', async () => {
    vi.mocked(apiFetch).mockResolvedValue({ data: { allowed: true } });
    open.mockRejectedValue(new Error('no handler'));
    await expect(openPersonalChat('c1', URL, open)).resolves.toMatch(
      /could not be opened/
    );
  });
});
