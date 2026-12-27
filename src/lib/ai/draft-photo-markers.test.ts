import { describe, expect, it } from 'vitest';
import {
  DRAFT_PHOTO_MARKER_MAX_WAIT_MS,
  DRAFT_PHOTO_MARKER_POLL_MS,
  waitForDraftPhotoMarkers,
} from './draft-photo-markers';

function clock() {
  let at = 0;
  return {
    now: () => at,
    sleep: async (ms: number) => {
      at += ms;
    },
  };
}

describe('[INB-059] photos uploading on another instance hold the draft', () => {
  it('returns at once when nothing is uploading', async () => {
    const time = clock();
    const waited = await waitForDraftPhotoMarkers({
      countUploading: async () => 0,
      ...time,
    });
    expect(waited).toBe('clear');
    expect(time.now()).toBe(0);
  });

  it('polls until the last marker is cleared', async () => {
    const time = clock();
    const counts = [3, 1, 0];
    const waited = await waitForDraftPhotoMarkers({
      countUploading: async () => counts.shift() ?? 0,
      ...time,
    });
    expect(waited).toBe('waited');
    expect(time.now()).toBe(2 * DRAFT_PHOTO_MARKER_POLL_MS);
  });

  it('stops waiting at the cap so a lost marker cannot hold a draft for good', async () => {
    const time = clock();
    const waited = await waitForDraftPhotoMarkers({
      countUploading: async () => 1,
      ...time,
    });
    expect(waited).toBe('timedOut');
    expect(time.now()).toBe(DRAFT_PHOTO_MARKER_MAX_WAIT_MS);
  });

  it('honours a deadline the caller already spent part of', async () => {
    const time = clock();
    const waited = await waitForDraftPhotoMarkers({
      countUploading: async () => 1,
      deadline: 3 * DRAFT_PHOTO_MARKER_POLL_MS,
      ...time,
    });
    expect(waited).toBe('timedOut');
    expect(time.now()).toBe(3 * DRAFT_PHOTO_MARKER_POLL_MS);
  });
});
