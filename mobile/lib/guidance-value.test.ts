import { installFormDataPatch } from 'expo/src/winter/FormData';
import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';
import { afterEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
const files = vi.hoisted(() => new Map<string, Uint8Array>());

vi.mock('./api', () => ({
  ApiError: class ApiError extends Error {},
  apiFetch,
}));

vi.mock('expo-file-system', () => ({
  File: class {
    constructor(readonly uri: string) {}
    get name() {
      return this.uri.split('/').pop();
    }
    get type() {
      return null;
    }
    async bytes() {
      const bytes = files.get(this.uri);
      if (!bytes) throw new Error(`No such file: ${this.uri}`);
      return bytes;
    }
  },
}));

import {
  draftFromSchedule,
  formatRupees,
  rateHeadline,
  rateLocation,
  readSchedule,
  scheduleFromDraft,
  scheduleRejection,
} from './guidance-value';

describe('scheduleRejection', () => {
  it('accepts PDFs and photos under 4 MB', () => {
    expect(scheduleRejection('application/pdf', 1000)).toBeNull();
    expect(scheduleRejection('image/jpeg', null)).toBeNull();
  });

  it('refuses other types and large files', () => {
    expect(scheduleRejection('image/heic', 10)).toMatch(/PDF/);
    expect(scheduleRejection('application/pdf', 5 * 1024 * 1024)).toMatch(
      /4 MB/
    );
  });
});

describe('readSchedule', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    apiFetch.mockReset();
    files.clear();
  });

  it('[GVL-001] uploads the picked file in a form expo/fetch can serialise', async () => {
    class ReactNativeFormData {
      _parts: [string, unknown][] = [];
    }
    installFormDataPatch(ReactNativeFormData as unknown as typeof FormData);
    vi.stubGlobal('FormData', ReactNativeFormData);

    const uri = 'file:///cache/DocumentPicker/7d1f0c52';
    const content = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
    files.set(uri, content);
    const result = { schedule: {}, matches: [] };
    apiFetch.mockResolvedValue({ data: result });

    await expect(
      readSchedule(
        { uri, name: 'sale-deed.pdf', mimeType: 'application/pdf', size: 6 },
        { building_rate_per_sqft: 1800 }
      )
    ).resolves.toBe(result);

    const [path, init] = apiFetch.mock.calls[0];
    expect(path).toBe('/api/guidance-value/lookup');
    expect(init.method).toBe('POST');

    const { body, boundary } = await convertFormDataAsync(init.body);
    vi.unstubAllGlobals();
    const received = (await new Response(body as Uint8Array<ArrayBuffer>, {
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    }).formData()) as unknown as { get(name: string): unknown };

    const file = received.get('file') as File;
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe('sale-deed.pdf');
    expect(file.type).toBe('application/pdf');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(content);
    expect(JSON.parse(String(received.get('options')))).toEqual({
      building_rate_per_sqft: 1800,
    });
  });
});

describe('draft round trip', () => {
  it('[GVL-003] keeps floors only while no built-up area is typed', () => {
    const base = {
      locality: 'Koramangala 6th Block',
      road: '18th Main',
      kind: 'house' as const,
      floors: [
        { label: 'Ground', area: { value: 1916, unit: 'sqft' as const } },
      ],
    };
    const draft = draftFromSchedule(base);
    expect(draft.locality).toBe('Koramangala 6th Block');
    expect(scheduleFromDraft(draft, base).floors).toEqual(base.floors);

    const withArea = { ...draft, land_value: '2400', built_value: '4319' };
    const schedule = scheduleFromDraft(withArea, base);
    expect(schedule.land_area).toEqual({ value: '2400', unit: 'sqft' });
    expect(schedule.floors).toBeUndefined();
  });
});

describe('presentation', () => {
  it('formats rupees and rate lines', () => {
    expect(formatRupees(1234567.4)).toBe('₹12,34,567');
    expect(
      rateHeadline({
        rate: 210000,
        unit: 'sqm',
        property_class: 'residential_site',
      })
    ).toBe('₹2,10,000 / sq.m · Residential site');
    expect(
      rateHeadline({
        rate: 1533000,
        unit: 'acre',
        property_class: 'agricultural',
        land_class: 'plantation',
      })
    ).toBe('₹15,33,000 / acre · Agricultural · Plantation');
    expect(
      rateLocation({
        road: '18th Main',
        locality: 'Koramangala 6th Block',
        village: null,
        hobli: null,
        taluk: null,
      })
    ).toBe('18th Main, Koramangala 6th Block');
  });
});
