import type { LivePicked } from './protocol';

let shown: LivePicked | null = null;

/** A page calls this while one record's own view is open; the return clears it. */
export function showLiveOpenRecord(record: LivePicked): () => void {
  shown = record;
  return () => {
    if (shown === record) shown = null;
  };
}

export function shownLiveOpenRecord(): LivePicked | null {
  return shown;
}
