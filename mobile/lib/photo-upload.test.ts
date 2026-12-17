import { describe, expect, it } from 'vitest';

import {
  restorePhoto,
  UPLOAD_OFFLINE_MESSAGE,
  uploadEach,
  uploadFailureMessage,
  uploadProgressLabel,
  withNetworkRetry,
} from './photo-upload';

const ANDROID_DNS_FAILURE =
  'fetch failed: java.net.UnknownHostException: Unable to resolve host "example.supabase.co": No address associated with hostname';

describe('[UIX-011] uploadEach', () => {
  it('keeps uploading past a failure and reports what failed', async () => {
    const progress: string[] = [];
    const landed: string[] = [];
    const result = await uploadEach(
      ['a', 'b', 'c'],
      async (item) => {
        if (item === 'b') throw new Error('network');
        return `path/${item}`;
      },
      (done, total) => progress.push(`${done}/${total}`),
      (path) => landed.push(path)
    );
    expect(progress).toEqual(['1/3', '2/3', '3/3']);
    expect(landed).toEqual(['path/a', 'path/c']);
    expect(result).toEqual({
      uploaded: ['path/a', 'path/c'],
      failed: ['b'],
      lastError: 'network',
    });
  });
});

describe('[UIX-011] uploadProgressLabel', () => {
  it('counts a batch and stays short for one photo', () => {
    expect(uploadProgressLabel(3, 8)).toBe('Uploading 3 of 8');
    expect(uploadProgressLabel(1, 1)).toBe('Uploading…');
  });
});

describe('[UIX-011] restorePhoto', () => {
  it('puts an undone removal back where it was', () => {
    expect(restorePhoto(['a', 'c'], 'b', 1)).toEqual(['a', 'b', 'c']);
    expect(restorePhoto(['a'], 'z', 5)).toEqual(['a', 'z']);
    expect(restorePhoto(['a', 'b'], 'b', 0)).toEqual(['a', 'b']);
  });
});

describe('[UIX-011] withNetworkRetry', () => {
  it('retries a request that never reached the server, then succeeds', async () => {
    const waits: number[] = [];
    let calls = 0;
    const result = await withNetworkRetry(
      async () => {
        calls++;
        if (calls < 3) throw new Error(ANDROID_DNS_FAILURE);
        return 'path/a';
      },
      async (ms) => {
        waits.push(ms);
      }
    );
    expect(result).toBe('path/a');
    expect(waits).toEqual([1000, 3000]);
  });

  it('gives up after the last retry', async () => {
    let calls = 0;
    await expect(
      withNetworkRetry(
        async () => {
          calls++;
          throw new TypeError('Network request failed');
        },
        async () => {}
      )
    ).rejects.toThrow('Network request failed');
    expect(calls).toBe(3);
  });

  it('does not retry an error the server returned', async () => {
    let calls = 0;
    await expect(
      withNetworkRetry(
        async () => {
          calls++;
          throw new Error('The object exceeded the maximum allowed size');
        },
        async () => {}
      )
    ).rejects.toThrow('maximum allowed size');
    expect(calls).toBe(1);
  });
});

describe('[UIX-011] uploadFailureMessage', () => {
  it('explains a dropped connection instead of the raw exception', () => {
    expect(uploadFailureMessage(ANDROID_DNS_FAILURE)).toBe(
      UPLOAD_OFFLINE_MESSAGE
    );
  });

  it('keeps a server error and falls back when there is none', () => {
    expect(uploadFailureMessage('Payload too large')).toBe('Payload too large');
    expect(uploadFailureMessage(null)).toBe('Please try again.');
  });
});
