import { describe, expect, it } from 'vitest';

import { sessionIdOf } from './session-teardown';

const token = (payload: string) =>
  `header.${Buffer.from(payload).toString('base64url')}.signature`;

describe('[ACC-026] naming the session a token belongs to', () => {
  it.each(['', 'a', 'ab', 'abc', 'Zoë ✓ 😀', '???>>>~~~'])(
    'reads it whatever else the token holds (%j)',
    (name) => {
      const id = '0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0';

      expect(sessionIdOf(token(JSON.stringify({ name, session_id: id })))).toBe(
        id
      );
      expect(sessionIdOf(token(JSON.stringify({ session_id: id, name })))).toBe(
        id
      );
    }
  );

  it.each([
    ['nothing', undefined],
    ['an empty string', ''],
    ['one part', 'token'],
    ['a payload that is not JSON', token('payload')],
    ['a payload that is null', token('null')],
    ['no session id', token('{"sub":"user-1"}')],
    ['a session id that is not text', token('{"session_id":7}')],
  ])('has no name for %s', (_name, value) => {
    expect(sessionIdOf(value)).toBeNull();
  });
});
