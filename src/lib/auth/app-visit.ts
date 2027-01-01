import { readStored, writeStored } from '@/lib/safe-storage';

export const APP_VISIT_SOURCE = 'mobile_app';

const STORAGE_KEY = 'convoreal.app_visit_at';
const REMEMBER_MS = 24 * 60 * 60 * 1000;

export function isAppVisit(): boolean {
  if (typeof window === 'undefined') return false;
  const source = new URLSearchParams(window.location.search).get('utm_source');
  if (source === APP_VISIT_SOURCE) {
    writeStored(STORAGE_KEY, String(Date.now()));
    return true;
  }
  const openedAt = Number(readStored(STORAGE_KEY));
  return openedAt > 0 && Date.now() - openedAt < REMEMBER_MS;
}
