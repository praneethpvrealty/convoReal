import { describe, expect, it } from 'vitest';
import {
  collectDraftPhotos,
  DRAFT_PHOTO_PROGRESS_EVERY,
  draftPhotoProgress,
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

  it('stops waiting for a stuck upload at the cap', async () => {
    const stuck = deferred<string>();
    queueDraftPhoto('stuck', {
      upload: () => stuck.promise,
      append: async () => undefined,
      onError: async () => undefined,
    });
    await draftPhotosSettled('stuck', 5);
    expect(pendingDraftPhotos('stuck')).toBe(1);
    stuck.resolve('late');
    await draftPhotosSettled('stuck');
    expect(pendingDraftPhotos('stuck')).toBe(0);
  });

  it('collects only the photos queued by the work it wraps', async () => {
    const mine = deferred<string>();
    const other = deferred<string>();
    const appended: string[] = [];
    const job = (upload: () => Promise<string>) => ({
      upload,
      append: async (url: string) => {
        appended.push(url);
      },
      onError: async () => undefined,
    });

    queueDraftPhoto(
      'collect-other',
      job(() => other.promise)
    );
    let photos = Promise.resolve();
    const result = await collectDraftPhotos(
      async () => {
        queueDraftPhoto(
          'collect-mine',
          job(() => mine.promise)
        );
        return 'done';
      },
      (queued) => {
        photos = queued;
      }
    );
    expect(result).toBe('done');

    mine.resolve('mine');
    await photos;
    expect(appended).toEqual(['mine']);
    expect(pendingDraftPhotos('collect-other')).toBe(1);

    other.resolve('other');
    await draftPhotosSettled('collect-other');
  });

  it('hands over the photos queued by work that then throws', async () => {
    const appended: string[] = [];
    let photos: Promise<void> | undefined;
    await expect(
      collectDraftPhotos(
        async () => {
          queueDraftPhoto('collect-throws', {
            upload: async () => 'kept',
            append: async (url) => {
              appended.push(url);
            },
            onError: async () => undefined,
          });
          throw new Error('later message failed');
        },
        (queued) => {
          photos = queued;
        }
      )
    ).rejects.toThrow('later message failed');
    await photos;
    expect(appended).toEqual(['kept']);
  });

  it('runs the settle hook before the photo stops counting as pending', async () => {
    const seen: number[] = [];
    queueDraftPhoto('settle-hook', {
      upload: async () => 'a',
      append: async () => undefined,
      onError: async () => undefined,
      onSettled: async () => {
        seen.push(pendingDraftPhotos('settle-hook'));
        throw new Error('marker delete failed');
      },
    });
    await draftPhotosSettled('settle-hook');
    expect(seen).toEqual([1]);
    expect(pendingDraftPhotos('settle-hook')).toBe(0);
  });
});

describe('[INB-060] a long photo batch reports its progress', () => {
  it('reports every tenth photo while more are still uploading, and never the last one', async () => {
    const uploads = Array.from({ length: 12 }, () => deferred<string>());
    const notes: (string | null)[] = [];
    for (const upload of uploads) {
      queueDraftPhoto('progress', {
        upload: () => upload.promise,
        append: async () => {
          const progress = draftPhotoProgress('progress');
          notes.push(progress && `${progress.attached}/${progress.total}`);
        },
        onError: async () => undefined,
      });
    }
    uploads.forEach((upload, index) => upload.resolve(`p${index}`));
    await draftPhotosSettled('progress');

    expect(notes.filter(Boolean)).toEqual([`${DRAFT_PHOTO_PROGRESS_EVERY}/12`]);
    expect(notes).toHaveLength(12);
  });

  it('stays quiet for a batch that ends on a tenth photo, and outside a batch', async () => {
    const notes: unknown[] = [];
    for (let i = 0; i < DRAFT_PHOTO_PROGRESS_EVERY; i++) {
      queueDraftPhoto('progress-exact', {
        upload: async () => 'p',
        append: async () => {
          notes.push(draftPhotoProgress('progress-exact'));
        },
        onError: async () => undefined,
      });
    }
    await draftPhotosSettled('progress-exact');
    expect(notes.every((note) => note === null)).toBe(true);
    expect(draftPhotoProgress('nothing-queued')).toBeNull();
  });

  it('counts each batch from its own first photo, whatever the draft already holds', async () => {
    const runBatch = async (size: number) => {
      const uploads = Array.from({ length: size }, () => deferred<string>());
      const notes: string[] = [];
      for (const upload of uploads) {
        queueDraftPhoto('progress-batches', {
          upload: () => upload.promise,
          append: async () => {
            const progress = draftPhotoProgress('progress-batches');
            if (progress) notes.push(`${progress.attached}/${progress.total}`);
          },
          onError: async () => undefined,
        });
      }
      uploads.forEach((upload, index) => upload.resolve(`p${index}`));
      await draftPhotosSettled('progress-batches');
      return notes;
    };

    expect(await runBatch(9)).toEqual([]);
    expect(await runBatch(2)).toEqual([]);
    expect(await runBatch(12)).toEqual([`${DRAFT_PHOTO_PROGRESS_EVERY}/12`]);
  });
});
