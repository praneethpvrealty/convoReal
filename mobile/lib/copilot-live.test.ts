import { describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({ apiFetch: vi.fn() }));

import { tabBarTop } from './copilot-fab';
import {
  LIVE_WAVE_HEIGHT,
  LIVE_WAVE_PANEL_HEIGHT,
  liveAppHref,
  liveDockBottom,
  liveResultMaxHeight,
  liveTuckedBottom,
  meteringLevel,
  scrollMark,
} from './copilot-live';

describe('mobile Helper Live', () => {
  it('[CPL-020] opens the native screen for a record or a searched list', () => {
    expect(liveAppHref('/contacts?contactId=c1')).toBe('/(app)/contact/c1');
    expect(liveAppHref('/contacts?search=Meridian+Park')).toBe(
      '/(app)/(tabs)/contacts?search=Meridian%20Park'
    );
    expect(liveAppHref('/pipelines?dealId=d1')).toBe('/(app)/deal/d1');
    expect(liveAppHref('/broadcasts/b1')).toBe('/(app)/broadcast/b1');
    expect(liveAppHref('/inventory?propertyId=p1')).toBe('/(app)/property/p1');
  });

  it('[CPL-020] falls back to the list screen, and to nothing for a page the app lacks', () => {
    expect(liveAppHref('/contacts?tab=requirements')).toBe(
      '/(app)/(tabs)/contacts'
    );
    expect(liveAppHref('/broadcasts')).toBe('/(app)/broadcasts');
    expect(liveAppHref('/settings?tab=team')).toBeNull();
    expect(liveAppHref(undefined)).toBeNull();
  });

  it('[CPL-052] opens the draft invoice on its deal', () => {
    expect(liveAppHref('/deals/d1?tab=invoices&invoice=i1')).toBe(
      '/(app)/deal/d1?tab=invoices&invoice=i1'
    );
  });

  it('[CPL-026] carries the filter of a capped list to the native screen', () => {
    expect(liveAppHref('/contacts?search=Meridian&classification=Buyer')).toBe(
      '/(app)/(tabs)/contacts?search=Meridian&classification=Buyer'
    );
    expect(liveAppHref('/inventory?search=3+BHK+Whitefield')).toBe(
      '/(app)/(tabs)/properties?search=3%20BHK%20Whitefield'
    );
  });

  it('[CPL-026] keeps the reset on a list link with no filter', () => {
    expect(liveAppHref('/contacts?list=all')).toBe(
      '/(app)/(tabs)/contacts?list=all'
    );
    expect(liveAppHref('/inventory?list=all')).toBe(
      '/(app)/(tabs)/properties?list=all'
    );
  });

  it('[CPL-027] opens a chat with the draft waiting', () => {
    expect(liveAppHref('/inbox?c=v1&draft=See%20you%20Sunday')).toBe(
      '/(app)/conversation/v1?draftText=See%20you%20Sunday'
    );
  });

  it('[CPL-038] sits above the tab bar on a tab screen and at the screen edge elsewhere', () => {
    for (const tab of ['/', '/contacts', '/properties', '/calendar', '/more']) {
      expect(liveDockBottom(tab, 0)).toBe(tabBarTop(0) + 12);
      expect(liveDockBottom(tab, 34)).toBe(tabBarTop(34) + 12);
    }
    expect(liveDockBottom('/property/p1', 34)).toBe(50);
    expect(liveDockBottom('/deals', 0)).toBe(16);
  });

  it('[CPL-048] [INB-074] shrinks to a button above a composer on a screen opened from it', () => {
    expect(liveTuckedBottom('/conversation/v1', 34)).toBe(188);
    expect(liveTuckedBottom('/property/p1', 34)).toBe(138);
    expect(liveTuckedBottom('/contacts', 34)).toBe(
      liveDockBottom('/contacts', 34)
    );
  });

  it('[CPL-038] keeps a result card clear of the bar wherever the bar sits', () => {
    const top = 62;
    const edge = liveDockBottom('/property/p1', 34);
    const tabs = liveDockBottom('/properties', 34);
    const dock = LIVE_WAVE_PANEL_HEIGHT + 96;
    expect(liveResultMaxHeight(844, top, edge)).toBeCloseTo(844 * 0.68);
    expect(liveResultMaxHeight(844, top, tabs)).toBe(518);
    expect(top + liveResultMaxHeight(844, top, tabs) + dock + tabs).toBe(844);
    expect(liveResultMaxHeight(1200, top, edge)).toBeCloseTo(816);
    expect(liveResultMaxHeight(480, top, tabs)).toBe(200);
  });

  it('[CPL-038] opens a listening panel only as tall as its handle and wave', () => {
    expect(LIVE_WAVE_HEIGHT).toBe(28);
    expect(LIVE_WAVE_PANEL_HEIGHT).toBe(48);
  });

  it('[CPL-022] turns a decibel reading into a 0 to 1 level', () => {
    expect(meteringLevel(0)).toBe(1);
    expect(meteringLevel(-20)).toBeCloseTo(0.1, 5);
    expect(meteringLevel(-160)).toBeLessThan(0.001);
    expect(meteringLevel(undefined)).toBe(0);
  });

  it('[CPL-038] marks how far a long text has scrolled, and nothing when it fits', () => {
    expect(scrollMark(96, 96, 0)).toBeNull();
    expect(scrollMark(0, 300, 0)).toBeNull();
    expect(scrollMark(100, 200, 0)).toEqual({ height: 50, top: 0 });
    expect(scrollMark(100, 200, 50)).toEqual({ height: 50, top: 25 });
    expect(scrollMark(100, 200, 900)).toEqual({ height: 50, top: 50 });
    expect(scrollMark(100, 2000, 0)?.height).toBe(18);
  });
});
