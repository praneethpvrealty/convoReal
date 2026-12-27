import { describe, expect, it } from 'vitest';
import {
  LIVE_RESULT_HISTORY,
  liveResultPosition,
  liveScreenGroups,
  rememberLiveResult,
  type LiveResultEntry,
} from './results';

const entry = (task: string): LiveResultEntry => ({
  task,
  result: { title: task, groups: [], notes: [] },
});

describe('Helper Live result history', () => {
  it('[CPL-024] keeps the newest result first and earlier ones behind it', () => {
    const list = rememberLiveResult([entry('first')], entry('second'));
    expect(list.map((item) => item.task)).toEqual(['second', 'first']);
  });

  it('[CPL-024] keeps a bounded number of results', () => {
    let list: LiveResultEntry[] = [];
    for (let index = 0; index < LIVE_RESULT_HISTORY + 3; index += 1) {
      list = rememberLiveResult(list, entry(`task ${index}`));
    }
    expect(list).toHaveLength(LIVE_RESULT_HISTORY);
    expect(list[0].task).toBe(`task ${LIVE_RESULT_HISTORY + 2}`);
  });

  it('[CPL-024] labels where a result sits in the history', () => {
    expect(liveResultPosition(0, 3)).toBe('1 of 3');
  });

  it('[CPL-027] describes the lists on screen by record, leaving out rows with none', () => {
    expect(
      liveScreenGroups({
        title: 'x',
        notes: [],
        groups: [
          {
            heading: 'Buyers',
            source: 'find_records contacts',
            total: 40,
            items: [
              { label: 'Asha', ref: { entity: 'contacts', id: 'c1' } },
              { label: 'No record' },
            ],
          },
          { items: [{ label: 'Plain' }] },
        ],
      })
    ).toEqual([
      {
        entity: 'contacts',
        ids: ['c1'],
        heading: 'Buyers',
        source: 'find_records contacts',
        total: 40,
      },
    ]);
  });
});
