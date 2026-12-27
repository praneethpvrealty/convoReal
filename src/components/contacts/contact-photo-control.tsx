'use client';

import { useRef, useState } from 'react';
import { Camera, ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { ContactPhoto } from '@/components/contacts/contact-photo';
import { compressImageOnClient } from '@/components/inventory/property-form/client-image';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  hasContactPhoto,
  type ContactPhotoRef,
} from '@/lib/contacts/photo-ref';
import { getInitials } from '@/lib/format/text';

interface ContactPhotoControlProps {
  contact: ContactPhotoRef & { name?: string | null };
  canEdit: boolean;
  onChange: (avatarUrl: string | null) => void;
}

async function savePhoto(
  contactId: string,
  init: RequestInit
): Promise<string | null> {
  const res = await fetch(`/api/contacts/${contactId}/photo`, init);
  const body = (await res.json().catch(() => null)) as {
    data?: { avatar_url: string | null };
    error?: string;
  } | null;
  if (!res.ok || !body?.data) {
    throw new Error(body?.error || 'Could not save the photo. Try again.');
  }
  return body.data.avatar_url;
}

export function ContactPhotoControl({
  contact,
  canEdit,
  onChange,
}: ContactPhotoControlProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const hasPhoto = hasContactPhoto(contact);

  async function run(work: () => Promise<string | null>, done: string) {
    setSaving(true);
    try {
      onChange(await work());
      toast.success(done);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not save the photo.'
      );
    } finally {
      setSaving(false);
    }
  }

  const upload = (file: File) =>
    run(async () => {
      const photo = await compressImageOnClient(file).catch(() => {
        throw new Error(
          'That file could not be read as a photo. Use a JPG or PNG.'
        );
      });
      return savePhoto(contact.id, {
        method: 'POST',
        headers: { 'Content-Type': photo.type },
        body: photo,
      });
    }, 'Photo saved');

  const remove = () =>
    run(() => savePhoto(contact.id, { method: 'DELETE' }), 'Photo removed');

  const avatar = (
    <Avatar className="size-12 border border-slate-700 bg-slate-800">
      <AvatarFallback className="bg-primary/10 text-primary text-sm font-medium">
        {getInitials(contact.name)}
      </AvatarFallback>
      <ContactPhoto contact={contact} />
    </Avatar>
  );

  if (!canEdit) return avatar;

  return (
    <div className="relative shrink-0">
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={saving}
          aria-label={hasPhoto ? 'Change contact photo' : 'Add contact photo'}
          title={hasPhoto ? 'Change photo' : 'Add photo'}
          className="focus-visible:ring-primary relative block cursor-pointer rounded-full outline-none focus-visible:ring-2 disabled:opacity-60"
        >
          {avatar}
          <span className="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-slate-300">
            {saving ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Camera className="size-3" />
            )}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-44">
          <DropdownMenuItem onClick={() => inputRef.current?.click()}>
            <ImagePlus className="size-4" />
            {hasPhoto ? 'Change photo' : 'Add photo'}
          </DropdownMenuItem>
          {hasPhoto && (
            <DropdownMenuItem variant="destructive" onClick={remove}>
              <Trash2 className="size-4" />
              Remove photo
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label="Contact photo file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file);
        }}
      />
    </div>
  );
}
