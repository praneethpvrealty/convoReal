import { describe, expect, it } from 'vitest';
import {
  launcherTarget,
  liveOpenRecord,
  LIVE_BUSY_MESSAGE,
  LIVE_FAILED_MESSAGE,
  streamLiveTurn,
} from './client';
import { showLiveOpenRecord, shownLiveOpenRecord } from './open-record';
import { encodeLiveEvent, type LiveEvent } from './protocol';
import { audioLevel, createVoiceActivity } from './voice-activity';

const request = {
  message: 'Find buyers',
  pathname: '/contacts',
  history: [],
  platform: 'web' as const,
  viaVoice: true,
};

function chunked(parts: string[]) {
  const encoder = new TextEncoder();
  let index = 0;
  return {
    getReader: () => ({
      read: async () =>
        index < parts.length
          ? { done: false, value: encoder.encode(parts[index++]) }
          : { done: true },
    }),
  };
}

describe('Helper Live client', () => {
  it('[CPL-020] delivers streamed events in order and stops at done', async () => {
    const events: LiveEvent[] = [];
    const wire =
      encodeLiveEvent({ type: 'task', title: 'Find buyers' }) +
      encodeLiveEvent({ type: 'done' }) +
      encodeLiveEvent({ type: 'status', text: 'late' });
    let sent = '';
    await streamLiveTurn(
      async (body) => {
        sent = body;
        return {
          ok: true,
          status: 200,
          body: chunked([wire.slice(0, 9), wire.slice(9)]),
          text: async () => '',
        };
      },
      request,
      (event) => events.push(event)
    );
    expect(events.map((event) => event.type)).toEqual(['task', 'done']);
    expect(JSON.parse(sent)).toMatchObject({
      message: 'Find buyers',
      commands: true,
      cards: ['command', 'note'],
      viaVoice: true,
    });
  });

  it('[CPL-020] reads a whole body when the platform cannot stream', async () => {
    const events: LiveEvent[] = [];
    await streamLiveTurn(
      async () => ({
        ok: true,
        status: 200,
        body: null,
        text: async () =>
          encodeLiveEvent({ type: 'task', title: 'A' }) +
          encodeLiveEvent({ type: 'done' }),
      }),
      request,
      (event) => events.push(event)
    );
    expect(events.map((event) => event.type)).toEqual(['task', 'done']);
  });

  it('[CPL-020] always ends a turn, on a rate limit, a failure or a cut-off stream', async () => {
    const run = async (status: number, text = '') => {
      const events: LiveEvent[] = [];
      await streamLiveTurn(
        async () => ({
          ok: status === 200,
          status,
          body: null,
          text: async () => text,
        }),
        request,
        (event) => events.push(event)
      );
      return events;
    };
    expect(await run(429)).toEqual([
      { type: 'error', message: LIVE_BUSY_MESSAGE },
      { type: 'done' },
    ]);
    expect(await run(500)).toEqual([
      { type: 'error', message: LIVE_FAILED_MESSAGE },
      { type: 'done' },
    ]);
    expect(
      (await run(200, encodeLiveEvent({ type: 'task', title: 'A' }))).at(-1)
    ).toEqual({ type: 'done' });
  });
});

describe('what the Helper button opens', () => {
  it('[CPL-039] a plain tap starts Helper Live', () => {
    expect(launcherTarget({ liveEnabled: true })).toBe('live');
  });

  it('[CPL-039] opens the Helper where Live is off or a tour points at the button', () => {
    expect(launcherTarget({ liveEnabled: false })).toBe('helper');
    expect(launcherTarget({ liveEnabled: true, tourOnLauncher: true })).toBe(
      'helper'
    );
  });
});

describe('the record open on screen', () => {
  it('[CPL-036] a page shows its open record and clears only its own', () => {
    const listing = { entity: 'properties', id: 'p1' };
    const contact = { entity: 'contacts', id: 'c1' };
    expect(shownLiveOpenRecord()).toBeNull();
    const hideListing = showLiveOpenRecord(listing);
    expect(shownLiveOpenRecord()).toEqual(listing);
    const hideContact = showLiveOpenRecord(contact);
    hideListing();
    expect(shownLiveOpenRecord()).toEqual(contact);
    hideContact();
    expect(shownLiveOpenRecord()).toBeNull();
  });

  const id = '99999999-9999-4999-8999-999999999999';

  it('[CPL-036] reads the listing or contact from the screen the member is on', () => {
    expect(liveOpenRecord(`/property/${id}`)).toEqual({
      entity: 'properties',
      id,
    });
    expect(liveOpenRecord(`/contact/${id}`)).toEqual({
      entity: 'contacts',
      id,
    });
    for (const path of [`/broadcasts/${id}`, `/broadcast/${id}`]) {
      expect(liveOpenRecord(path)).toEqual({ entity: 'broadcasts', id });
    }
    expect(liveOpenRecord('/inventory', `?page=0&propertyId=${id}`)).toEqual({
      entity: 'properties',
      id,
    });
    expect(liveOpenRecord('/contacts', `contactId=${id}`)).toEqual({
      entity: 'contacts',
      id,
    });
  });

  it('[CPL-036] reads nothing from a list, another page or a value that is not a record id', () => {
    expect(liveOpenRecord('/inventory')).toBeNull();
    expect(liveOpenRecord('/inventory', '?search=btm')).toBeNull();
    expect(liveOpenRecord('/inventory', '?propertyId=PROP-3011')).toBeNull();
    expect(liveOpenRecord(`/deal/${id}`)).toBeNull();
    expect(liveOpenRecord(`/property/${id}/edit`)).toBeNull();
    expect(liveOpenRecord('/dashboard', `?propertyId=${id}`)).toBeNull();
  });
});

describe('Helper Live voice activity', () => {
  it('[CPL-022] starts on sustained speech and ends after a pause', () => {
    const activity = createVoiceActivity();
    expect(activity.push(0.2, 0)).toBe('none');
    expect(activity.push(0.2, 100)).toBe('none');
    expect(activity.push(0.2, 200)).toBe('speech-start');
    expect(activity.push(0.0, 400)).toBe('none');
    expect(activity.push(0.3, 900)).toBe('none');
    expect(activity.push(0.0, 1000)).toBe('none');
    expect(activity.push(0.0, 3100)).toBe('none');
    expect(activity.push(0.0, 3200)).toBe('speech-end');
    expect(activity.speaking()).toBe(false);
  });

  it('[CPL-022] ignores a short click and caps a very long utterance', () => {
    const activity = createVoiceActivity();
    expect(activity.push(0.5, 0)).toBe('none');
    expect(activity.push(0.0, 50)).toBe('none');
    expect(activity.push(0.5, 1000)).toBe('none');
    expect(activity.push(0.5, 1200)).toBe('speech-start');
    expect(activity.push(0.5, 21_100)).toBe('speech-end');
  });

  it('[CPL-022] measures level from unsigned byte samples', () => {
    expect(audioLevel([128, 128, 128])).toBe(0);
    expect(audioLevel([255, 1])).toBeCloseTo(0.992, 2);
  });
});
