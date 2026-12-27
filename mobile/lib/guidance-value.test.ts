import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installFormDataPatch } from '../node_modules/expo/src/winter/FormData';
import { convertFormDataAsync } from '../node_modules/expo/src/winter/fetch/convertFormData';

const apiFetch = vi.hoisted(() => vi.fn());
const fileBytes = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({
  ApiError: class ApiError extends Error {
    constructor(
      readonly status: number,
      message: string
    ) {
      super(message);
    }
  },
  apiFetch,
}));
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(readonly uri: string) {}
    bytes = () => fileBytes(this.uri);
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

describe('[GVL-023] sending a schedule from the phone', () => {
  const picked = {
    uri: 'file:///cache/deed.pdf',
    name: 'sale deed.pdf',
    mimeType: 'application/pdf',
    size: 5,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    fileBytes.mockResolvedValue(new Uint8Array([37, 80, 68, 70, 0]));
    apiFetch.mockResolvedValue({ data: { matches: [] } });
    class DeviceFormData {
      _parts: [string, unknown][] = [];
    }
    vi.stubGlobal(
      'FormData',
      installFormDataPatch(DeviceFormData as unknown as typeof FormData)
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it('builds a form the Expo network layer can encode and the route can read', async () => {
    await readSchedule(picked, { building_rate_per_sqft: 1800 });
    const [path, init] = apiFetch.mock.calls[0];
    expect(path).toBe('/api/guidance-value/lookup');
    const { body, boundary } = await convertFormDataAsync(init.body);
    vi.unstubAllGlobals();

    const form = (await new Response(body as BodyInit, {
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    }).formData()) as unknown as { get(name: string): unknown };
    const file = form.get('file') as File;
    expect(file).toBeInstanceOf(File);
    expect(file.type).toBe('application/pdf');
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([
      37, 80, 68, 70, 0,
    ]);
    expect(JSON.parse(form.get('options') as string)).toEqual({
      building_rate_per_sqft: 1800,
    });
  });

  it('refuses an unreadable or oversized file before sending it', async () => {
    fileBytes.mockResolvedValueOnce(new Uint8Array());
    await expect(readSchedule(picked)).rejects.toThrow('Pick it again');
    fileBytes.mockResolvedValueOnce(new Uint8Array(4 * 1024 * 1024 + 1));
    await expect(readSchedule({ ...picked, size: null })).rejects.toThrow(
      '4 MB'
    );
    expect(apiFetch).not.toHaveBeenCalled();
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
