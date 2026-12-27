// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const compress = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast }));
vi.mock('@/components/inventory/property-form/client-image', () => ({
  compressImageOnClient: compress,
}));

import { ContactPhotoControl } from './contact-photo-control';

const PHOTO = 'contact-photos/acc/1.jpg';
let reply: { status: number; body: unknown };
const calls: { url: string; init?: RequestInit }[] = [];

function show(avatar_url: string | null, canEdit = true) {
  const onChange = vi.fn();
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <ContactPhotoControl
        contact={{ id: 'c1', name: 'Asha Rao', avatar_url }}
        canEdit={canEdit}
        onChange={onChange}
      />
    </QueryClientProvider>
  );
  return { ...view, onChange };
}

const choose = () =>
  fireEvent.change(screen.getByLabelText('Contact photo file'), {
    target: { files: [new File(['x'], 'me.png', { type: 'image/png' })] },
  });

beforeEach(() => {
  calls.length = 0;
  reply = { status: 200, body: { data: { avatar_url: PHOTO } } };
  compress.mockResolvedValue(new Blob(['small'], { type: 'image/jpeg' }));
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return url === '/api/contacts/photos'
      ? Response.json({ data: { c1: 'https://signed.test/1' } })
      : Response.json(reply.body, { status: reply.status });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('[CTM-027] contact photo on web', () => {
  it('shows the initials and asks for nothing when there is no photo', () => {
    const { container } = show(null);
    expect(screen.getByText('AR')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('shows the signed photo and falls back to the initials when it fails', async () => {
    const { container } = show(PHOTO);
    await waitFor(() => expect(container.querySelector('img')).toBeTruthy());
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('https://signed.test/1');
    fireEvent.error(img);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('AR')).toBeTruthy();
  });

  it('gives a read-only member no control', () => {
    show(null, false);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByLabelText('Contact photo file')).toBeNull();
  });

  it('uploads the chosen photo and reports the saved one', async () => {
    const { onChange } = show(null);
    choose();
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(PHOTO));
    expect(calls[0].url).toBe('/api/contacts/c1/photo');
    expect(calls[0].init?.method).toBe('POST');
    expect(toast.success).toHaveBeenCalledWith('Photo saved');
  });

  it("shows the server's reason when a photo is refused", async () => {
    reply = { status: 413, body: { error: 'That photo is too big.' } };
    const { onChange } = show(null);
    choose();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('That photo is too big.')
    );
    expect(onChange).not.toHaveBeenCalled();
  });
});
