import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const source = readFileSync(
  new URL('../components/aurora-background.tsx', import.meta.url),
  'utf8'
);

describe('aurora background', () => {
  it('[UIX-058] fills screens wider than the bundled image', () => {
    const image = source.slice(source.indexOf('<Image'));
    expect(image).toMatch(/width: '100%'/);
    expect(image).toMatch(/height: '100%'/);
  });
});
