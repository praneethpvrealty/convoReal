// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShowcaseTracker } from './tracker';
import {
  internalHistoryState,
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

  describe('[INB-075] a member opening a link that carries a share grant', () => {
    const GRANT = '/?property_id=P1&g=grant-1&internal=1&member=tok';
    const open = async (status: number | 'offline', remembered = true) => {
      fetchMock.mockImplementation(((_: string, init?: RequestInit) =>
        status === 'offline'
          ? Promise.reject(new Error('offline'))
          : Promise.resolve(
              init?.method === 'POST'
                ? new Response(null, { status })
                : Response.json({ data: { remembered } })
            )) as never);
      window.history.replaceState(null, '', GRANT);
      createShowcaseTracker('acc-1', null);
      expect(window.location.search).toBe(
        '?property_id=P1&g=grant-1&member=tok'
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      return window.location.search;
    };
    afterEach(() => vi.restoreAllMocks());

    it('swaps the member token for a session before dropping it', async () => {
      expect(await open(204)).toBe('?property_id=P1&g=grant-1');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/public/share-grant/grant-1/member',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ member: 'tok' }),
        })
      );
    });

    it.each([403, 404])('drops a token the server refuses (%s)', async (s) => {
      expect(await open(s)).toBe('?property_id=P1&g=grant-1');
    });

    it.each([
      ['cookies are blocked', 204, false],
      ['the server fails', 500, true],
      ['the limit is reached', 429, true],
      ['the network is down', 'offline', true],
    ] as const)(
      'keeps the token for the next load when %s',
      async (_, status, remembered) => {
        expect(await open(status, remembered)).toBe(
          '?property_id=P1&g=grant-1&member=tok'
        );
      }
    );

    it('does not swap or keep a token in a tab that is not internal', () => {
      window.history.replaceState(null, '', '/?g=grant-1&member=tok');
      createShowcaseTracker('acc-1', null);
      expect(window.location.search).toBe('?g=grant-1');
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('[INB-075] stays silent after a reload when storage is blocked', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    window.history.replaceState({ kept: 1 }, '', '/?internal=1&member=tok');
    createShowcaseTracker('acc-1', null);
    expect(window.location.search).toBe('');
    expect(window.history.state).toMatchObject({ kept: 1 });
    window.history.pushState(internalHistoryState(), '', '/?property_id=P2');
    const reloaded = createShowcaseTracker('acc-1', null);
    reloaded.track('open');
    reloaded.flush();
    vi.restoreAllMocks();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
