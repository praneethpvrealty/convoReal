// ============================================================
// A broadcast the Helper prepared, handed to the New Broadcast
// composer. Held in memory for the one navigation that opens the
// composer: nothing is stored and nothing is sent from here.
//
// Dependency-free on purpose: the mobile composer imports it through
// `@shared/`.
// ============================================================

export interface BroadcastPrefill {
  name: string;
  message: string;
  contactIds: string[];
}

export const BROADCAST_PREFILL_MAX_CONTACTS = 500;
const MESSAGE_MAX = 700;
const NAME_MAX = 80;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readBroadcastPrefill(raw: unknown): BroadcastPrefill | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const message =
    typeof value.message === 'string'
      ? value.message.replace(/\s+/g, ' ').trim().slice(0, MESSAGE_MAX)
      : '';
  const contactIds = Array.isArray(value.contactIds)
    ? [
        ...new Set(
          value.contactIds.filter(
            (id): id is string => typeof id === 'string' && UUID.test(id)
          )
        ),
      ].slice(0, BROADCAST_PREFILL_MAX_CONTACTS)
    : [];
  if (!message || !contactIds.length) return null;
  const name =
    typeof value.name === 'string'
      ? value.name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
      : '';
  return { name, message, contactIds };
}

let pending: BroadcastPrefill | null = null;
const listeners = new Set<() => void>();

function announce(): void {
  for (const listener of [...listeners]) listener();
}

/** Returns false when the offer was unusable and nothing was kept. */
export function offerBroadcastPrefill(raw: unknown): boolean {
  const prefill = readBroadcastPrefill(raw);
  if (!prefill) return false;
  pending = prefill;
  announce();
  return true;
}

export function pendingBroadcastPrefill(): BroadcastPrefill | null {
  return pending;
}

export function clearBroadcastPrefill(taken: BroadcastPrefill): void {
  if (pending !== taken) return;
  pending = null;
  announce();
}

export function watchBroadcastPrefill(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
