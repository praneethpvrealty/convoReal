import { describe, expect, it } from 'vitest';

import {
  documentTitleFromFileName,
  isUploadNetworkFailure,
  UPLOAD_CONNECTION_LOST,
  uploadFailureReason,
  uploadFailureSummary,
  withUploadRetry,
} from '@/lib/inventory/upload-batch';
import { cappedResultsNotice } from '@/lib/inventory/result-cap';

describe('[UIX-041] documentTitleFromFileName', () => {
  it('[UIX-041] drops the extension and keeps the rest of the name', () => {
    expect(documentTitleFromFileName('Sale Deed 2024.pdf')).toBe(
      'Sale Deed 2024'
    );
    expect(documentTitleFromFileName('e.khata.final.jpeg')).toBe(
      'e.khata.final'
    );
    expect(documentTitleFromFileName('C:\\scans\\EC.pdf')).toBe('EC');
  });

  it('[UIX-041] keeps a name with no extension or a leading dot', () => {
    expect(documentTitleFromFileName('README')).toBe('README');
    expect(documentTitleFromFileName('.env')).toBe('.env');
  });
});

describe('[UIX-030] uploadFailureSummary', () => {
  it('[UIX-030] says nothing when every file uploaded', () => {
    expect(uploadFailureSummary([], 'photo')).toBeNull();
  });

  it('[UIX-030] names one failed file and why', () => {
    expect(
      uploadFailureSummary(
        [{ name: 'a.jpg', reason: 'larger than 5MB' }],
        'photo'
      )
    ).toBe('Couldn\'t upload "a.jpg": larger than 5MB');
  });

  it('[UIX-030] lists several failed files, capped at three names', () => {
    const failed = ['a', 'b', 'c', 'd', 'e'].map((n) => ({
      name: `${n}.pdf`,
      reason: 'x',
    }));
    expect(uploadFailureSummary(failed.slice(0, 2), 'document')).toBe(
      'Couldn\'t upload 2 documents: "a.pdf", "b.pdf"'
    );
    expect(uploadFailureSummary(failed, 'document')).toBe(
      'Couldn\'t upload 5 documents: "a.pdf", "b.pdf", "c.pdf" and 2 more'
    );
  });
});

describe('[UIX-035] cappedResultsNotice', () => {
  it('[UIX-035] says how many of the total are shown when capped', () => {
    expect(cappedResultsNotice(100, 340)).toBe(
      'Showing the first 100 of 340 listings'
    );
  });

  it('[UIX-035] says nothing when everything fits or the total is unknown', () => {
    expect(cappedResultsNotice(40, 40)).toBeNull();
    expect(cappedResultsNotice(100, null)).toBeNull();
    expect(cappedResultsNotice(0, 12)).toBeNull();
  });
});

describe('[UIX-011] withUploadRetry', () => {
  it('retries a photo upload the connection dropped, then succeeds', async () => {
    const waits: number[] = [];
    let calls = 0;
    const result = await withUploadRetry(
      async () => {
        calls++;
        if (calls < 3) throw new TypeError('Failed to fetch');
        return 'ok';
      },
      async (ms) => {
        waits.push(ms);
      }
    );
    expect(result).toBe('ok');
    expect(waits).toEqual([1000, 3000]);
  });

  it('gives up after the last retry and never retries a server error', async () => {
    let dropped = 0;
    await expect(
      withUploadRetry(
        async () => {
          dropped++;
          throw new TypeError(
            'NetworkError when attempting to fetch resource.'
          );
        },
        async () => {}
      )
    ).rejects.toThrow('NetworkError');
    expect(dropped).toBe(3);

    let refused = 0;
    await expect(
      withUploadRetry(
        async () => {
          refused++;
          throw new Error('The object exceeded the maximum allowed size');
        },
        async () => {}
      )
    ).rejects.toThrow('maximum allowed size');
    expect(refused).toBe(1);
  });
});

describe('[UIX-011] uploadFailureReason', () => {
  it('explains a dropped connection and keeps a server error', () => {
    expect(isUploadNetworkFailure('Load failed')).toBe(true);
    expect(uploadFailureReason('Failed to fetch')).toBe(UPLOAD_CONNECTION_LOST);
    expect(uploadFailureReason('Payload too large')).toBe('Payload too large');
  });
});
