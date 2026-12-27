'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { createBatchLoader } from '@/lib/batch-loader';
import {
  CONTACT_PHOTO_STALE_MS,
  CONTACT_PHOTO_URL_BATCH,
  contactPhotoQueryKey,
  hasContactPhoto,
  type ContactPhotoRef,
} from '@/lib/contacts/photo-ref';
import { cn } from '@/lib/utils';

const loadContactPhotoUrl = createBatchLoader<string>(
  async (ids) => {
    const res = await fetch('/api/contacts/photos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) throw new Error('Could not load contact photos');
    const { data } = (await res.json()) as { data: Record<string, string> };
    return new Map(Object.entries(data));
  },
  { maxBatch: CONTACT_PHOTO_URL_BATCH }
);

interface ContactPhotoProps {
  contact: ContactPhotoRef | null | undefined;
  className?: string;
}

/**
 * The contact's photo, laid over whatever initials its parent already
 * draws, so a contact without one, a photo still loading and a photo that
 * failed all show the initials. The parent must be `relative`.
 */
export function ContactPhoto({ contact, className }: ContactPhotoProps) {
  if (!hasContactPhoto(contact)) return null;
  return <LoadedContactPhoto contact={contact} className={className} />;
}

function LoadedContactPhoto({
  contact,
  className,
}: {
  contact: ContactPhotoRef;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const { data: url } = useQuery({
    queryKey: contactPhotoQueryKey(contact),
    queryFn: () => loadContactPhotoUrl(contact.id),
    staleTime: CONTACT_PHOTO_STALE_MS,
    retry: 1,
  });
  if (!url || url === failedUrl) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(url)}
      className={cn(
        'absolute inset-0 size-full rounded-full object-cover',
        className
      )}
    />
  );
}
