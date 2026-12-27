import { describe, expect, it } from 'vitest';
import {
  readShareContactIds,
  SHARE_PREFILL_MAX_CONTACTS,
} from './share-prefill';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('share prefill', () => {
  it('[CPL-034] reads record ids only, once each, and no more than the limit', () => {
    expect(readShareContactIds(`${A},${B},${A}`)).toEqual([A, B]);
    expect(readShareContactIds([`${A}, ${B}`])).toEqual([A, B]);
    expect(readShareContactIds(`${A},../../x,<script>,`)).toEqual([A]);
    expect(readShareContactIds(null)).toEqual([]);
    expect(readShareContactIds(42)).toEqual([]);
    const many = Array.from(
      { length: 40 },
      (_, index) =>
        `${String(index).padStart(8, '0')}-1111-4111-8111-111111111111`
    ).join(',');
    expect(readShareContactIds(many)).toHaveLength(SHARE_PREFILL_MAX_CONTACTS);
  });
});
