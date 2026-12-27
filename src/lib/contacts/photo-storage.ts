import { randomUUID } from 'node:crypto';

import sharp from 'sharp';

import {
  CONTACT_PHOTO_BUCKET,
  CONTACT_PHOTO_URL_TTL_SECONDS,
  contactPhotoObjectKey,
} from '@/lib/contacts/photo-ref';
import { supabaseAdmin } from '@/lib/supabase/admin';

const PHOTO_EDGE_PX = 320;
const JPEG_QUALITY = 80;
const STORAGE_BATCH = 1000;
const MAX_LIST_PAGES = 100;

const bucket = () => supabaseAdmin().storage.from(CONTACT_PHOTO_BUCKET);

export async function renderContactPhoto(
  source: Buffer
): Promise<Buffer | null> {
  try {
    return await sharp(source)
      .rotate()
      .resize(PHOTO_EDGE_PX, PHOTO_EDGE_PX, { fit: 'cover' })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
      .toBuffer();
  } catch {
    return null;
  }
}

export async function storeContactPhoto(
  accountId: string,
  contactId: string,
  photo: Buffer
): Promise<string> {
  const key = `${accountId}/${contactId}-${randomUUID()}.jpg`;
  const { error } = await bucket().upload(key, photo, {
    contentType: 'image/jpeg',
    cacheControl: '3600',
  });
  if (error) throw new Error(`Contact photo upload failed: ${error.message}`);
  return `${CONTACT_PHOTO_BUCKET}/${key}`;
}

export async function removeContactPhotos(
  accountId: string,
  values: readonly (string | null | undefined)[]
): Promise<void> {
  const keys = values
    .map((value) => contactPhotoObjectKey(accountId, value))
    .filter((key): key is string => key !== null);
  for (let i = 0; i < keys.length; i += STORAGE_BATCH) {
    const batch = keys.slice(i, i + STORAGE_BATCH);
    try {
      const { error } = await bucket().remove(batch);
      if (error) throw error;
    } catch (err) {
      console.error(
        `[contact-photos] ${batch.length} photo(s) not removed for account ${accountId}:`,
        err
      );
    }
  }
}

export async function removeAccountContactPhotos(
  accountId: string
): Promise<void> {
  try {
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const { data, error } = await bucket().list(accountId, {
        limit: STORAGE_BATCH,
      });
      if (error) throw error;
      if (!data?.length) return;
      const { error: removeError } = await bucket().remove(
        data.map((object) => `${accountId}/${object.name}`)
      );
      if (removeError) throw removeError;
    }
  } catch (err) {
    console.error(
      `[contact-photos] photos not removed for deleted account ${accountId}:`,
      err
    );
  }
}

export async function signContactPhotos(
  accountId: string,
  contacts: readonly { id: string; avatar_url: string | null }[]
): Promise<Record<string, string>> {
  const idByKey = new Map<string, string>();
  for (const contact of contacts) {
    const key = contactPhotoObjectKey(accountId, contact.avatar_url);
    if (key) idByKey.set(key, contact.id);
  }
  if (idByKey.size === 0) return {};

  const { data, error } = await bucket().createSignedUrls(
    [...idByKey.keys()],
    CONTACT_PHOTO_URL_TTL_SECONDS
  );
  if (error) throw new Error(`Contact photo signing failed: ${error.message}`);

  const urls: Record<string, string> = {};
  for (const signed of data ?? []) {
    const id = signed.path ? idByKey.get(signed.path) : undefined;
    if (id && signed.signedUrl) urls[id] = signed.signedUrl;
  }
  return urls;
}
