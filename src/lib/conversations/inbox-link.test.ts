import { describe, expect, it } from 'vitest';
import { linkedConversationId } from './inbox-link';

describe('linkedConversationId', () => {
  it.each([
    ['c=a', 'a'],
    ['conversation=b', 'b'],
    ['c=a&conversation=b', 'a'],
    ['c=&conversation=b', 'b'],
    ['filter=pending', null],
  ])('[UIX-012] reads %s', (query, expected) => {
    expect(linkedConversationId(new URLSearchParams(query))).toBe(expected);
  });
});
