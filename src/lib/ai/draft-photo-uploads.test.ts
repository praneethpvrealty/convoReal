import { describe, expect, it } from 'vitest';
import {
  allDraftPhotosSettled,
  DRAFT_PHOTO_MAX_PARALLEL,
  draftPhotosSettled,
  pendingDraftPhotos,
  queueDraftPhoto,
} from './draft-photo-uploads';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('[INB-059] album photos upload in parallel and attach in order', () => {
  it('starts uploads together but appends them in the order they arrived', async () => {
    const uploads = [
      deferred<string>(),
      deferred<string>(),
      deferred<string>(),
    ];
    const started: number[] = [];
    const appended: string[] = [];
    uploads.forEach((upload, index) =>
      queueDraftPhoto('order', {
        upload: () => {
          started.push(index);
          return upload.promise;
        },
        append: async (url) => {
          appended.push(url);
        },
        onError: async () => undefined,
      })
    );
    await tick();
    expect(started).toEqual([0, 1, 2]);
    expect(pendingDraftPhotos('order')).toBe(3);

    uploads[2].resolve('c');
    uploads[1].resolve('b');
    await tick();
    expect(appended).toEqual([]);

    uploads[0].resolve('a');
    await draftPhotosSettled('order');
    expect(appended).toEqual(['a', 'b', 'c']);
    expect(pendingDraftPhotos('order')).toBe(0);
  });

  it('never runs more uploads at once than the cap', async () => {
    const total = DRAFT_PHOTO_MAX_PARALLEL * 2 + 1;
    const uploads = Array.from({ length: total }, () => deferred<number>());
    let inFlight = 0;
    let peak = 0;
    uploads.forEach((upload) =>
      queueDraftPhoto('cap', {
        upload: async () => {
          inFlight++;
          peak = Math.max(peak, inFlight);
          try {
            return await upload.promise;
          } finally {
            inFlight--;
          }
        },
        append: async () => undefined,
        onError: async () => undefined,
      })
    );
    await tick();
    expect(inFlight).toBe(DRAFT_PHOTO_MAX_PARALLEL);
    uploads.forEach((upload, index) => upload.resolve(index));
    await draftPhotosSettled('cap');
    expect(peak).toBe(DRAFT_PHOTO_MAX_PARALLEL);
    expect(inFlight).toBe(0);
  });

  it('reports a failed photo and still attaches the ones after it', async () => {
    const appended: string[] = [];
    const failed: unknown[] = [];
    const job = (result: () => Promise<string>) =>
      queueDraftPhoto('fail', {
        upload: result,
        append: async (url) => {
          appended.push(url);
        },
        onError: async (err) => {
          failed.push(err);
        },
      });
    job(async () => 'a');
    job(async () => {
      throw new Error('download failed');
    });
    job(async () => 'c');
    await draftPhotosSettled('fail');
    expect(appended).toEqual(['a', 'c']);
    expect(failed).toHaveLength(1);
    expect(pendingDraftPhotos('fail')).toBe(0);
  });

  it('survives a failure report that itself throws', async () => {
    const appended: string[] = [];
    queueDraftPhoto('report', {
      upload: async () => 'a',
      append: async () => {
        throw new Error('append failed');
      },
      onError: async () => {
        throw new Error('send failed');
      },
    });
    queueDraftPhoto('report', {
      upload: async () => 'b',
      append: async (url) => {
        appended.push(url);
      },
      onError: async () => undefined,
    });
    await draftPhotosSettled('report');
    expect(appended).toEqual(['b']);
  });

  it('settles at once for a draft with nothing in flight and waits for late arrivals', async () => {
    await draftPhotosSettled('idle');
    const first = deferred<string>();
    const appended: string[] = [];
    const job = (upload: () => Promise<string>) =>
      queueDraftPhoto('late', {
        upload,
        append: async (url) => {
          appended.push(url);
        },
        onError: async () => undefined,
      });
    job(() => first.promise);
    const settled = draftPhotosSettled('late');
    job(async () => 'b');
    first.resolve('a');
    await settled;
    expect(appended).toEqual(['a', 'b']);
  });

  it('waits for every draft at once for a caller with no queue to return to', async () => {
    const appended: string[] = [];
    const first = deferred<string>();
    for (const [session, upload] of [
      ['all-a', () => first.promise],
      ['all-b', async () => 'b'],
    ] as const) {
      queueDraftPhoto(session, {
        upload,
        append: async (url) => {
          appended.push(url);
        },
        onError: async () => undefined,
      });
    }
    const settled = allDraftPhotosSettled();
    first.resolve('a');
    await settled;
    expect(appended.sort()).toEqual(['a', 'b']);
  });
});
