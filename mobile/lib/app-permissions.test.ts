import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { android } = JSON.parse(
  readFileSync(join(root, 'app.json'), 'utf8')
).expo;

describe('Android location permission', () => {
  it('asks for approximate location and blocks the precise one libraries add', () => {
    expect(android.permissions).toContain(
      'android.permission.ACCESS_COARSE_LOCATION'
    );
    expect(android.permissions).not.toContain(
      'android.permission.ACCESS_FINE_LOCATION'
    );
    expect(android.blockedPermissions).toContain(
      'android.permission.ACCESS_FINE_LOCATION'
    );
  });
});
