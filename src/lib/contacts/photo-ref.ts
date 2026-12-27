export const CONTACT_PHOTO_BUCKET = 'contact-photos';

export const CONTACT_PHOTO_QUERY = 'contact-photo';

export const CONTACT_PHOTO_URL_TTL_SECONDS = 60 * 60;

export const CONTACT_PHOTO_STALE_MS = 50 * 60 * 1000;

export const CONTACT_PHOTO_URL_BATCH = 100;

export const CONTACT_PHOTO_MAX_BYTES = 4 * 1024 * 1024;

export const CONTACT_PHOTO_TOO_LARGE =
  'That photo is over 4 MB. Choose a smaller one.';

export interface ContactPhotoRef {
  id: string;
  avatar_url?: string | null;
}

export function hasContactPhoto(
  contact: ContactPhotoRef | null | undefined
): contact is ContactPhotoRef & { avatar_url: string } {
  return !!contact?.avatar_url?.startsWith(`${CONTACT_PHOTO_BUCKET}/`);
}

export function contactPhotoQueryKey(
  contact: ContactPhotoRef
): [string, string, string | null] {
  return [CONTACT_PHOTO_QUERY, contact.id, contact.avatar_url ?? null];
}

export function contactPhotoObjectKey(
  accountId: string,
  value: string | null | undefined
): string | null {
  const prefix = `${CONTACT_PHOTO_BUCKET}/`;
  if (!value?.startsWith(prefix)) return null;
  const key = value.slice(prefix.length);
  if (!key.startsWith(`${accountId}/`) || key.includes('..')) return null;
  return key;
}
