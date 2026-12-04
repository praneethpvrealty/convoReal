import {
  quickAddContactPayload as sharedQuickAddContactPayload,
  type QuickAddInput as SharedQuickAddInput,
  type QuickAddPayload as SharedQuickAddPayload,
} from '@shared/lib/contacts/quick-add';
import type { Classification } from './types';

export type QuickAddInput = SharedQuickAddInput<Classification>;
export type QuickAddPayload = SharedQuickAddPayload<Classification>;

export const quickAddContactPayload =
  sharedQuickAddContactPayload<Classification>;

export type NoteWrite =
  | { kind: 'none' }
  | { kind: 'insert'; text: string }
  | { kind: 'update'; id: string; text: string }
  | { kind: 'delete'; id: string };

export function noteWrite(
  recent: { id: string; note_text: string | null } | null,
  draft: string
): NoteWrite {
  const text = draft.trim();
  if (!recent) return text ? { kind: 'insert', text } : { kind: 'none' };
  if (text === (recent.note_text ?? '').trim()) return { kind: 'none' };
  return text
    ? { kind: 'update', id: recent.id, text }
    : { kind: 'delete', id: recent.id };
}

export function referrerFields(
  original: { referrer?: string | null; referrer_contact_id?: string | null },
  draft: string
): { referrer: string | null; referrer_contact_id: string | null } {
  const referrer = draft.trim() || null;
  const unchanged = referrer === ((original.referrer ?? '').trim() || null);
  return {
    referrer,
    referrer_contact_id: unchanged
      ? (original.referrer_contact_id ?? null)
      : null,
  };
}
