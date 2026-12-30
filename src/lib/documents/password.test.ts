import { expect, it } from 'vitest';

import { newDocumentPassword } from './password';

it('[DOC-006] suggests a random six-digit password', () => {
  const passwords = Array.from({ length: 2_000 }, newDocumentPassword);
  for (const password of passwords) expect(password).toMatch(/^[1-9]\d{5}$/);
  expect(new Set(passwords).size).toBeGreaterThan(1_980);
});
