import { describe, expect, it } from 'vitest';
import {
  DRAFT_PREVIEW_MAX_WAIT_MS,
  DRAFT_PREVIEW_POLL_MS,
  DRAFT_PREVIEW_QUIET_MS,
  waitForDraftToSettle,
} from './draft-preview-settle';

const SAVED_AT = '2026-12-04T04:00:00.000Z';

function harness(options: {
  sessions?: ({ updated_at: string } | null)[];
  busy?: (boolean | Error)[];
}) {
  let clock = 0;
  const sleeps: number[] = [];
  let reads = 0;
  let checks = 0;
  const sessions = options.sessions ?? [];
  const busy = options.busy ?? [];
  return {
    sleeps,
    reads: () => reads,
    checks: () => checks,
    run: () =>
      waitForDraftToSettle({
        savedAt: SAVED_AT,
        readSession: async () => {
          const next =
            reads < sessions.length
              ? sessions[reads]
              : { updated_at: SAVED_AT };
          reads++;
          return next;
        },
        isConversationBusy: async () => {
          const next = checks < busy.length ? busy[checks] : false;
          checks++;
          if (next instanceof Error) throw next;
          return next;
        },
        sleep: async (ms) => {
          sleeps.push(ms);
          clock += ms;
        },
        now: () => clock,
      }),
  };
}

describe('[INB-057] one draft card after everything sent has been processed', () => {
  it('sends after the quiet period when nothing else is in flight', async () => {
    const h = harness({});
    await expect(h.run()).resolves.toEqual({ updated_at: SAVED_AT });
    expect(h.sleeps).toEqual([DRAFT_PREVIEW_QUIET_MS, DRAFT_PREVIEW_POLL_MS]);
  });

  it('holds the card while a later message is still being processed', async () => {
    const h = harness({ busy: [true, true, true, false, false] });
    await expect(h.run()).resolves.toEqual({ updated_at: SAVED_AT });
    expect(h.checks()).toBe(5);
  });

  it('yields to the message in flight once it saves the draft', async () => {
    const h = harness({
      sessions: [
        { updated_at: SAVED_AT },
        { updated_at: SAVED_AT },
        { updated_at: '2026-12-04T04:00:20.000Z' },
      ],
      busy: [true, true],
    });
    await expect(h.run()).resolves.toBeNull();
  });

  it('yields when a newer write landed during the quiet period', async () => {
    const h = harness({
      sessions: [{ updated_at: '2026-12-04T04:00:03.000Z' }],
    });
    await expect(h.run()).resolves.toBeNull();
    expect(h.checks()).toBe(0);
  });

  it('sends nothing once the draft is confirmed or cancelled', async () => {
    const h = harness({
      sessions: [{ updated_at: SAVED_AT }, null],
      busy: [true],
    });
    await expect(h.run()).resolves.toBeNull();
  });

  it('restarts the quiet count when the conversation turns busy again', async () => {
    const h = harness({ busy: [false, true, false, false] });
    await expect(h.run()).resolves.toEqual({ updated_at: SAVED_AT });
    expect(h.checks()).toBe(4);
  });

  it('stops waiting at the cap so a stuck conversation still gets its card', async () => {
    const h = harness({ busy: Array<boolean>(1000).fill(true) });
    await expect(h.run()).resolves.toEqual({ updated_at: SAVED_AT });
    const waited = h.sleeps.reduce((sum, ms) => sum + ms, 0);
    expect(waited).toBeGreaterThanOrEqual(DRAFT_PREVIEW_MAX_WAIT_MS);
    expect(waited).toBeLessThan(
      DRAFT_PREVIEW_MAX_WAIT_MS + DRAFT_PREVIEW_QUIET_MS + DRAFT_PREVIEW_POLL_MS
    );
  });

  it('treats a failed busy check as quiet rather than holding the card', async () => {
    const h = harness({ busy: [new Error('db down'), new Error('db down')] });
    await expect(h.run()).resolves.toEqual({ updated_at: SAVED_AT });
  });
});
