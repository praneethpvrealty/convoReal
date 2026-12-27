import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Image } from 'react-native';

import { loadContactPhotoUrl } from '@/lib/contact-photo';
import {
  CONTACT_PHOTO_STALE_MS,
  CONTACT_PHOTO_URL_TTL_SECONDS,
  contactPhotoQueryKey,
  hasContactPhoto,
  type ContactPhotoRef,
} from '@shared/lib/contacts/photo-ref';

/**
 * The contact's photo, laid over the initials its parent already draws,
 * so a contact without one, a photo still loading and a photo that failed
 * all show the initials.
 */
export function ContactPhoto({
  contact,
  size,
}: {
  contact: ContactPhotoRef | null | undefined;
  size: number;
}) {
  if (!hasContactPhoto(contact)) return null;
  return <LoadedContactPhoto contact={contact} size={size} />;
}

function LoadedContactPhoto({
  contact,
  size,
}: {
  contact: ContactPhotoRef;
  size: number;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const { data: url } = useQuery({
    queryKey: contactPhotoQueryKey(contact),
    queryFn: () => loadContactPhotoUrl(contact.id),
    staleTime: CONTACT_PHOTO_STALE_MS,
    gcTime: CONTACT_PHOTO_URL_TTL_SECONDS * 1000,
    retry: 1,
  });
  if (!url || url === failedUrl) return null;
  return (
    <Image
      source={{ uri: url }}
      accessible={false}
      onError={() => setFailedUrl(url)}
      style={{
        position: 'absolute',
        width: size,
        height: size,
        borderRadius: size / 2,
      }}
    />
  );
}
