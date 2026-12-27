import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
const deviceContactPhotoUri = vi.hoisted(() => vi.fn());
const picker = vi.hoisted(() => ({
  requestCameraPermissionsAsync: vi.fn(),
  requestMediaLibraryPermissionsAsync: vi.fn(),
  launchCameraAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn(),
}));
let bytes: Uint8Array;

vi.mock('./api', () => ({
  apiFetch,
  ApiError: class extends Error {
    constructor(
      readonly status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('./device-contacts', () => ({ deviceContactPhotoUri }));
vi.mock('expo-image-picker', () => picker);
vi.mock('expo-file-system', () => ({
  File: class {
    async bytes() {
      return bytes;
    }
  },
}));

import {
  importDeviceContactPhoto,
  loadContactPhotoUrl,
  pickContactPhoto,
  uploadContactPhoto,
} from './contact-photo';

beforeEach(() => {
  vi.resetAllMocks();
  bytes = new Uint8Array([1, 2, 3]);
  apiFetch.mockResolvedValue({ data: { avatar_url: 'contact-photos/a/1' } });
});

describe('[CTM-027] contact photos on mobile', () => {
  it('sends the picture itself, not a form', async () => {
    await uploadContactPhoto('c1', 'file:///me.jpg');
    const [path, init] = apiFetch.mock.calls[0];
    expect(path).toBe('/api/contacts/c1/photo');
    expect(init).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
    });
    expect(init.body).toBe(bytes);
  });

  it('refuses an oversized or empty picture before sending it', async () => {
    bytes = new Uint8Array(4 * 1024 * 1024 + 1);
    await expect(uploadContactPhoto('c1', 'file:///big.jpg')).rejects.toThrow(
      'over 4 MB'
    );
    bytes = new Uint8Array();
    await expect(uploadContactPhoto('c1', 'file:///x.jpg')).rejects.toThrow();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('brings a phone book photo along without replacing one already there', async () => {
    deviceContactPhotoUri.mockResolvedValue('content://contacts/7/photo');
    expect(await importDeviceContactPhoto('c1', '7')).toBe(true);
    expect(apiFetch.mock.calls[0][0]).toBe(
      '/api/contacts/c1/photo?keepExisting=1'
    );
  });

  it('never fails the import over a photo', async () => {
    deviceContactPhotoUri.mockResolvedValueOnce(null);
    expect(await importDeviceContactPhoto('c1', '7')).toBe(false);
    expect(apiFetch).not.toHaveBeenCalled();
    deviceContactPhotoUri.mockRejectedValueOnce(new Error('no module'));
    expect(await importDeviceContactPhoto('c1', '7')).toBe(false);
    deviceContactPhotoUri.mockResolvedValueOnce('file:///a.jpg');
    apiFetch.mockRejectedValueOnce(new Error('offline'));
    expect(await importDeviceContactPhoto('c1', '7')).toBe(false);
  });

  it('asks for the links of a whole list in one request', async () => {
    apiFetch.mockResolvedValue({ data: { c1: 'https://signed/1' } });
    expect(
      await Promise.all([loadContactPhotoUrl('c1'), loadContactPhotoUrl('c2')])
    ).toEqual(['https://signed/1', null]);
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it('explains a refused permission and stays quiet on cancel', async () => {
    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false });
    expect(await pickContactPhoto('camera')).toMatchObject({
      status: 'problem',
    });
    picker.requestMediaLibraryPermissionsAsync.mockResolvedValue({
      granted: true,
    });
    picker.launchImageLibraryAsync.mockResolvedValueOnce({ canceled: true });
    expect(await pickContactPhoto('library')).toEqual({ status: 'cancelled' });
    picker.launchImageLibraryAsync.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///me.jpg' }],
    });
    expect(await pickContactPhoto('library')).toEqual({
      status: 'picked',
      uri: 'file:///me.jpg',
    });
  });
});
