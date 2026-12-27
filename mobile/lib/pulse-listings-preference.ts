import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

import {
  PULSE_LISTINGS_HIDDEN_STORAGE_KEY,
  parsePulseListingsHidden,
  serializePulseListingsHidden,
} from '@shared/lib/pulse/viewed-listings';

/**
 * Web parity: src/hooks/usePulseListingsHidden.ts. `null` until the stored
 * choice is read, so a hidden panel never loads or flashes its list.
 */
export function usePulseListingsHidden(): [
  boolean | null,
  (next: boolean) => void,
] {
  const [hidden, setHiddenState] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(PULSE_LISTINGS_HIDDEN_STORAGE_KEY)
      .then((stored) => parsePulseListingsHidden(stored))
      .catch(() => false)
      .then((stored) => {
        if (!cancelled) setHiddenState((current) => current ?? stored);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setHidden = useCallback((next: boolean) => {
    setHiddenState(next);
    AsyncStorage.setItem(
      PULSE_LISTINGS_HIDDEN_STORAGE_KEY,
      serializePulseListingsHidden(next)
    ).catch(() => {});
  }, []);

  return [hidden, setHidden];
}
