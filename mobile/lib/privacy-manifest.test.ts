import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const { expo } = JSON.parse(read('app.json'));
const manifest = expo.ios.privacyManifests;

const TYPE = 'NSPrivacyCollectedDataType';
const API = 'NSPrivacyAccessedAPICategory';

type Collected = Record<string, unknown>;
type AccessedApi = {
  NSPrivacyAccessedAPIType: string;
  NSPrivacyAccessedAPITypeReasons: string[];
};

describe('the iOS privacy manifest', () => {
  it('declares what the app collects, in the names Apple accepts', () => {
    const collected: Collected[] = manifest.NSPrivacyCollectedDataTypes;
    const purposes = Object.fromEntries(
      collected.map((entry) => [
        String(entry[TYPE]).replace(TYPE, ''),
        (entry[`${TYPE}Purposes`] as string[]).map((purpose) =>
          purpose.replace(`${TYPE}Purpose`, '')
        ),
      ])
    );

    expect(purposes).toEqual({
      Name: ['AppFunctionality'],
      EmailAddress: ['AppFunctionality'],
      PhoneNumber: ['AppFunctionality'],
      PhysicalAddress: ['AppFunctionality'],
      OtherFinancialInfo: ['AppFunctionality'],
      PreciseLocation: ['AppFunctionality'],
      Contacts: ['AppFunctionality'],
      EmailsOrTextMessages: ['AppFunctionality', 'Analytics'],
      PhotosorVideos: ['AppFunctionality'],
      AudioData: ['AppFunctionality'],
      CustomerSupport: ['AppFunctionality'],
      OtherUserContent: ['AppFunctionality', 'Analytics'],
      SearchHistory: ['AppFunctionality', 'Analytics'],
      UserID: ['AppFunctionality', 'Analytics'],
      DeviceID: ['AppFunctionality'],
      ProductInteraction: ['Analytics'],
      CrashData: ['AppFunctionality'],
      PerformanceData: ['AppFunctionality'],
      OtherDiagnosticData: ['AppFunctionality'],
    });
    expect(collected).toHaveLength(Object.keys(purposes).length);
  });

  it('links every type to the user and tracks nobody', () => {
    expect(manifest.NSPrivacyTracking).toBe(false);
    expect(manifest.NSPrivacyTrackingDomains).toEqual([]);
    for (const entry of manifest.NSPrivacyCollectedDataTypes as Collected[]) {
      expect(Object.keys(entry).sort()).toEqual([
        TYPE,
        `${TYPE}Linked`,
        `${TYPE}Purposes`,
        `${TYPE}Tracking`,
      ]);
      expect(entry[`${TYPE}Linked`]).toBe(true);
      expect(entry[`${TYPE}Tracking`]).toBe(false);
    }
  });

  it('gives a reason for the app group and for the APIs Sentry uses', () => {
    const reasons = Object.fromEntries(
      (manifest.NSPrivacyAccessedAPITypes as AccessedApi[]).map((api) => [
        api.NSPrivacyAccessedAPIType.replace(API, ''),
        api.NSPrivacyAccessedAPITypeReasons,
      ])
    );

    expect(reasons).toEqual({
      UserDefaults: ['CA92.1', '1C8F.1'],
      SystemBootTime: ['35F9.1'],
      FileTimestamp: ['C617.1'],
    });
  });

  it('gives the widget its own manifest for the app group it reads', () => {
    expect(read('targets/widgets/index.swift')).toContain(
      'UserDefaults(suiteName: appGroup)'
    );
    const widget = read('targets/widgets/PrivacyInfo.xcprivacy');
    expect(widget).toContain(`<string>${API}UserDefaults</string>`);
    expect(widget.match(/<string>[\dA-F]{4}\.\d<\/string>/g)).toEqual([
      '<string>1C8F.1</string>',
    ]);
  });

  it('does not cut installed builds off from updates', () => {
    const { fileHookTransform } = createRequire(import.meta.url)(
      '../fingerprint.config.js'
    );
    const hashed = (config: object) =>
      fileHookTransform(
        { type: 'contents', id: 'expoConfig' },
        JSON.stringify(config)
      );
    const { privacyManifests, ...ios } = expo.ios;

    expect(privacyManifests).toBeDefined();
    expect(hashed(expo)).toBe(hashed({ ...expo, ios }));
  });
});
