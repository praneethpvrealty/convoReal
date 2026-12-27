import { installFormDataPatch } from 'expo/src/winter/FormData';
import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
const files = vi.hoisted(() => new Map<string, Uint8Array>());

vi.mock('./api', () => ({
  ApiError: class ApiError extends Error {},
  apiFetch,
}));
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(readonly uri: string) {}
    async bytes() {
      const bytes = files.get(this.uri);
      if (!bytes) throw new Error(`No file at ${this.uri}`);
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

describe('[GVL-023] uploading a schedule from the phone', () => {
  const uri = 'file:///cache/DocumentPicker/7f0c';
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0x0a]);

  beforeEach(() => {
    class PhoneFormData {
      _parts: [string, unknown][] = [];
    }
    vi.stubGlobal(
      'FormData',
      installFormDataPatch(PhoneFormData as unknown as typeof FormData)
    );
    files.clear();
    files.set(uri, pdf);
    apiFetch.mockReset();
    apiFetch.mockResolvedValue({ data: { schedule: {}, matches: [] } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function receivedByRoute(form: FormData) {
    const { body, boundary } = await convertFormDataAsync(form);
    return new Response(body as Uint8Array<ArrayBuffer>, {
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    }).formData();
  }

  it('reaches the route as the picked file and its options', async () => {
    await readSchedule(
      { uri, name: 'Sale deed', mimeType: 'application/pdf', size: 8 },
      { building_rate_per_sqft: 1500 }
    );

    const [path, init] = apiFetch.mock.calls[0];
    expect(path).toBe('/api/guidance-value/lookup');
    expect(init.method).toBe('POST');

    const form = await receivedByRoute(init.body);
    const [file] = form.getAll('file') as unknown as File[];
    expect(file).toBeInstanceOf(File);
    expect(file.type).toBe('application/pdf');
    expect(decodeURIComponent(file.name)).toBe('Sale deed');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(pdf);
    expect(JSON.parse(form.getAll('options')[0] as string)).toEqual({
      building_rate_per_sqft: 1500,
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
