'use client';

import { useCallback, useSyncExternalStore } from 'react';
import {
  PULSE_LISTINGS_HIDDEN_STORAGE_KEY,
  parsePulseListingsHidden,
  serializePulseListingsHidden,
} from '@/lib/pulse/viewed-listings';
import { readStored, writeStored } from '@/lib/safe-storage';

const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === PULSE_LISTINGS_HIDDEN_STORAGE_KEY) {
      onChange();
    }
  };
  listeners.add(onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

let unstoredHidden: boolean | null = null;

function getSnapshot(): boolean {
  const stored = readStored(PULSE_LISTINGS_HIDDEN_STORAGE_KEY);
  if (stored === null && unstoredHidden !== null) return unstoredHidden;
  return parsePulseListingsHidden(stored);
}

function getServerSnapshot(): boolean {
  return false;
}

export function usePulseListingsHidden(): [boolean, (next: boolean) => void] {
  const hidden = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot
  );

  const setHidden = useCallback((next: boolean) => {
    unstoredHidden = writeStored(
      PULSE_LISTINGS_HIDDEN_STORAGE_KEY,
      serializePulseListingsHidden(next)
    )
      ? null
      : next;
    listeners.forEach((listener) => listener());
  }, []);

  return [hidden, setHidden];
}
