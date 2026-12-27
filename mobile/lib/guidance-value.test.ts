import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFormDataPatch } from 'expo/src/winter/FormData';
import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';

const readBytes = vi.hoisted(() => vi.fn());
const files = vi.hoisted(() => new Map<string, { size: number }>());

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 'token-1' } },
      }),
    },
  },
}));
vi.mock('./auth-store', () => ({ signOut: async () => {} }));
vi.mock('./env', () => ({ ENV: { apiBaseUrl: 'https://api.test' } }));
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(readonly uri: string) {}
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return files.get(this.uri)?.size ?? 0;
    }
    bytes = () => readBytes(this.uri);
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
  const uri = 'file:///cache/DocumentPicker/7f0c';
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
  const picked = {
    uri,
    name: 'sale deed.pdf',
    mimeType: 'application/pdf',
  };
  const fetchMock = vi.fn();

  beforeEach(() => {
    class DeviceFormData {
      _parts: [string, unknown][] = [];
    }
    vi.stubGlobal(
      'FormData',
      installFormDataPatch(DeviceFormData as unknown as typeof FormData)
    );
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () =>
      Response.json({ data: { matches: [] } })
    );
    readBytes.mockReset();
    readBytes.mockResolvedValue(pdf);
    files.clear();
    files.set(uri, { size: pdf.byteLength });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('builds a form the Expo network layer can encode and the route can read', async () => {
    await expect(
      readSchedule(picked, { building_rate_per_sqft: 1800 })
    ).resolves.toEqual({ matches: [] });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.test/api/guidance-value/lookup');
    const { body, boundary } = await convertFormDataAsync(init.body);
    vi.unstubAllGlobals();

    const form = (await new Response(body as BodyInit, {
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    }).formData()) as unknown as { get(name: string): unknown };
    const file = form.get('file') as File;
    expect(file).toBeInstanceOf(File);
    expect(decodeURIComponent(file.name)).toBe('sale deed.pdf');
    expect(file.type).toBe('application/pdf');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(pdf);
    expect(JSON.parse(form.get('options') as string)).toEqual({
      building_rate_per_sqft: 1800,
    });
  });

  it.each([
    ['missing', null, 'pick it again'],
    ['empty', 0, 'pick it again'],
    ['oversized', 4 * 1024 * 1024 + 1, 'over 4 MB'],
  ])(
    'refuses a file that is %s without reading or sending it',
    async (_label, size, message) => {
      files.clear();
      if (size !== null) files.set(uri, { size });
      await expect(readSchedule(picked)).rejects.toThrow(message);
      expect(readBytes).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );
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
