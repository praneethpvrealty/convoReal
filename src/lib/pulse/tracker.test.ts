// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShowcaseTracker } from './tracker';
import {
  isInternalView,
  markInternalView,
  memberLinkPath,
} from './internal-view';

const fetchMock = vi.fn(() => Promise.resolve(new Response(null)));

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('markInternalView', () => {
  it('[PRP-052] appends the internal marker to a showcase link', () => {
    expect(markInternalView('https://a.example.com/?property_id=P1')).toBe(
      'https://a.example.com/?property_id=P1&internal=1'
    );
    expect(markInternalView('https://a.example.com/')).toBe(
      'https://a.example.com/?internal=1'
    );
    expect(isInternalView('?property_id=P1&internal=1')).toBe(true);
    expect(isInternalView('?property_id=P1')).toBe(false);
  });
});

describe('memberLinkPath', () => {
  it('[INB-075] routes our own links through the member opener only', () => {
    const own = 'https://acme.convoreal.com/?property_id=P1&v=contact-1';
    expect(memberLinkPath(own, 'convoreal.com')).toBe(
      `/api/inbox/open-link?url=${encodeURIComponent(own)}`
    );
    for (const href of [
      'https://www.youtube.com/watch?v=abc',
      'https://notconvoreal.com/?v=1',
      'https://maps.app.goo.gl/x?g_st=aw',
      'https://help.app.convoreal.com/x',
      'https://convoreal.com:8443/x',
    ]) {
      expect(memberLinkPath(href, 'convoreal.com')).toBeNull();
    }
  });
});

describe('createShowcaseTracker', () => {
  it('beacons events for an ordinary visitor', () => {
    window.history.replaceState(null, '', '/?property_id=P1');
    const tracker = createShowcaseTracker('acc-1', null);
    tracker.track('open');
    tracker.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('[PLS-022] sends the forwarder token apart from the visitor ref', () => {
    const tracker = createShowcaseTracker('acc-1', null, null, null, 'tok');
    tracker.track('open');
    tracker.flush();
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { body: string },
    ];
    const body = JSON.parse(init.body);
    expect(body.via).toBe('tok');
    expect(body.ref).toBeUndefined();
  });

  it('[PRP-052] sends nothing for a member opening their own listing from the app', () => {
    window.history.replaceState(null, '', '/?property_id=P1&internal=1');
    const tracker = createShowcaseTracker('acc-1', null);
    tracker.track('open');
    tracker.track('view_property', 'P1');
    tracker.flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('[PRP-052] removes the marker from the address bar so a copied link tracks the buyer', () => {
    window.history.replaceState(null, '', '/?property_id=P1&internal=1');
    createShowcaseTracker('acc-1', null);
    expect(window.location.search).toBe('?property_id=P1');
  });

  it('[INB-075] removes the member token from the address bar', () => {
    window.history.replaceState(
      null,
      '',
      '/?property_id=P1&internal=1&member=tok'
    );
    createShowcaseTracker('acc-1', null);
    expect(window.location.search).toBe('?property_id=P1');
  });

  it('[PRP-052] removes the marker and stays silent when session storage is blocked', () => {
    window.history.replaceState(null, '', '/?property_id=P1&internal=1');
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('blocked');
      });
    const tracker = createShowcaseTracker('acc-1', null);
    setItem.mockRestore();
    tracker.track('open');
    tracker.flush();
    expect(window.location.search).toBe('?property_id=P1');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('[PRP-052] keeps the tab internal after the marker leaves the URL', () => {
    window.history.replaceState(null, '', '/?property_id=P1&internal=1');
    createShowcaseTracker('acc-1', null);
    window.history.replaceState(null, '', '/');
    const tracker = createShowcaseTracker('acc-1', null);
    tracker.track('open');
    tracker.flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
