import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Split so Tailwind does not generate the very rule this forbids.
const VARIANT = ['group', 'has-'].join('-');

it('[PRP-102] no component styles itself by what its group contains, which makes the browser restyle the whole page on every change', () => {
  const offenders = (
    readdirSync('src', { recursive: true, encoding: 'utf8' }) as string[]
  )
    .filter((file) => /\.(tsx?|css)$/.test(file))
    .filter((file) =>
      readFileSync(join('src', file), 'utf8').includes(VARIANT)
    );
  expect(offenders).toEqual([]);
});
