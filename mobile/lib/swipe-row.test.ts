import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  SWIPE_ROW_ACTIVE_OFFSET_X,
  SWIPE_ROW_FAIL_OFFSET_Y,
  swipeRowOffset,
  swipeRowRestingOffset,
} from './swipe-row';

const ACTION = 112;

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function sources(dir: string): string[] {
  return readdirSync(new URL(`../${dir}`, import.meta.url), {
    withFileTypes: true,
  }).flatMap((entry) =>
    entry.isDirectory()
      ? sources(`${dir}/${entry.name}`)
      : /\.tsx?$/.test(entry.name)
        ? [`${dir}/${entry.name}`]
        : []
  );
}

describe('[INB-072] a scroll that drifts sideways stays a scroll', () => {
  it('gives a vertical drag back to the list before a sideways drift can move the row', () => {
    expect(SWIPE_ROW_FAIL_OFFSET_Y).toBeLessThan(SWIPE_ROW_ACTIVE_OFFSET_X);
  });

  it('wires both thresholds into the row pan', () => {
    const row = read('components/swipe-row.tsx');
    expect(row).toContain(
      '.activeOffsetX([-SWIPE_ROW_ACTIVE_OFFSET_X, SWIPE_ROW_ACTIVE_OFFSET_X])'
    );
    expect(row).toContain(
      '.failOffsetY([-SWIPE_ROW_FAIL_OFFSET_Y, SWIPE_ROW_FAIL_OFFSET_Y])'
    );
  });

  it('keeps gesture-handler’s own swipeable out of every screen', () => {
    const offenders = [...sources('app'), ...sources('components')].filter(
      (file) => read(file).includes('ReanimatedSwipeable')
    );
    expect(offenders).toEqual([]);
  });

  it('puts the inbox rows on the swipe row', () => {
    expect(read('app/(app)/(tabs)/index.tsx')).toContain('<SwipeRow');
  });
});

describe('[INB-072] swipeRowOffset', () => {
  it('follows a leftward pull from rest', () => {
    expect(swipeRowOffset(0, -40, ACTION)).toBe(-40);
  });

  it('never moves right of its resting place', () => {
    expect(swipeRowOffset(0, 60, ACTION)).toBe(0);
    expect(swipeRowOffset(-ACTION, 400, ACTION)).toBe(0);
  });

  it('stops once the action is fully uncovered', () => {
    expect(swipeRowOffset(0, -900, ACTION)).toBe(-ACTION);
    expect(swipeRowOffset(-ACTION, -30, ACTION)).toBe(-ACTION);
  });

  it('follows a rightward pull from open', () => {
    expect(swipeRowOffset(-ACTION, 50, ACTION)).toBe(-ACTION + 50);
  });
});

describe('[INB-072] swipeRowRestingOffset', () => {
  it('closes a row released before half-way', () => {
    expect(swipeRowRestingOffset(-ACTION / 2 + 1, 0, ACTION)).toBe(0);
    expect(swipeRowRestingOffset(-8, 0, ACTION)).toBe(0);
  });

  it('opens a row released past half-way', () => {
    expect(swipeRowRestingOffset(-ACTION / 2 - 1, 0, ACTION)).toBe(-ACTION);
  });

  it('opens on a quick leftward flick that barely travelled', () => {
    expect(swipeRowRestingOffset(-20, -1200, ACTION)).toBe(-ACTION);
  });

  it('closes on a quick rightward flick from fully open', () => {
    expect(swipeRowRestingOffset(-ACTION, 1500, ACTION)).toBe(0);
  });

  it('stays closed when released at rest', () => {
    expect(swipeRowRestingOffset(0, 0, ACTION)).toBe(0);
  });
});
