import { createBatchLoader } from '@shared/lib/batch-loader';
import {
  CONTACT_PHOTO_MAX_BYTES,
  CONTACT_PHOTO_TOO_LARGE,
  CONTACT_PHOTO_URL_BATCH,
} from '@shared/lib/contacts/photo-ref';

import { ApiError, apiFetch } from './api';
import { deviceContactPhotoUri } from './device-contacts';

const UPLOAD_TIMEOUT_MS = 60_000;

export type ContactPhotoSource = 'camera' | 'library';

interface SavedPhoto {
  data: { avatar_url: string | null };
}

export const loadContactPhotoUrl = createBatchLoader<string>(
  async (ids) => {
    const { data } = await apiFetch<{ data: Record<string, string> }>(
      '/api/contacts/photos',
      { method: 'POST', body: JSON.stringify({ ids }) }
    );
    return new Map(Object.entries(data));
  },
  { maxBatch: CONTACT_PHOTO_URL_BATCH }
);

/** Send a photo on this phone to the contact. The route resizes it, so
 *  the picked file goes up as it is. */
export async function uploadContactPhoto(
  contactId: string,
  uri: string,
  options: { keepExisting?: boolean; signal?: AbortSignal } = {}
): Promise<void> {
  const { File } = await import('expo-file-system');
  const bytes = await new File(uri).bytes();
  if (bytes.byteLength === 0) {
    throw new ApiError(400, 'Could not read that photo. Pick it again.');
  }
  if (bytes.byteLength > CONTACT_PHOTO_MAX_BYTES) {
    throw new ApiError(413, CONTACT_PHOTO_TOO_LARGE);
  }
  await apiFetch<SavedPhoto>(
    `/api/contacts/${contactId}/photo${options.keepExisting ? '?keepExisting=1' : ''}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: bytes,
      signal: options.signal,
      timeoutMs: UPLOAD_TIMEOUT_MS,
    }
  );
}

export async function removeContactPhoto(contactId: string): Promise<void> {
  await apiFetch<SavedPhoto>(`/api/contacts/${contactId}/photo`, {
    method: 'DELETE',
  });
}

/** Copy the phone book's photo for an imported entry onto the contact,
 *  unless it already has one. The contact is saved by the time this runs,
 *  so a photo that cannot be read or sent is skipped, never an error. */
export async function importDeviceContactPhoto(
  contactId: string,
  deviceContactKey: string,
  signal?: AbortSignal
): Promise<boolean> {
  try {
    const uri = await deviceContactPhotoUri(deviceContactKey);
    if (!uri) return false;
    await uploadContactPhoto(contactId, uri, { keepExisting: true, signal });
    return true;
  } catch {
    return false;
  }
}

export type PickedContactPhoto =
  | { status: 'picked'; uri: string }
  | { status: 'cancelled' }
  | { status: 'problem'; message: string };

/** Loaded lazily so an installed build without the picker is told to
 *  update instead of failing when the screen opens. */
export async function pickContactPhoto(
  source: ContactPhotoSource
): Promise<PickedContactPhoto> {
  let ImagePicker: typeof import('expo-image-picker');
  try {
    ImagePicker = await import('expo-image-picker');
  } catch {
    return {
      status: 'problem',
      message:
        'Contact photos need the latest ConvoReal build. Install the newest version, then try again.',
    };
  }
  const permission =
    source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    return {
      status: 'problem',
      message:
        source === 'camera'
          ? 'Camera access is needed to take a photo. Allow it in system settings.'
          : 'Photo access is needed to choose a photo. Allow it in system settings.',
    };
  }
  const options = {
    allowsEditing: true,
    aspect: [1, 1] as [number, number],
    quality: 0.5,
  };
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync({
          ...options,
          mediaTypes: ['images'],
        });
  const uri = result.canceled ? null : result.assets?.[0]?.uri;
  return uri ? { status: 'picked', uri } : { status: 'cancelled' };
}
