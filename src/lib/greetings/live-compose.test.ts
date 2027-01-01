import { describe, expect, it } from 'vitest';
import { askGreetingCompose, takeGreetingCompose } from './live-compose';

describe('the greeting Live hands to the composer', () => {
  it('[CPL-054] composes once, and only for the ask that was just made', () => {
    askGreetingCompose(
      '/broadcasts?tab=greetings&greeting=new_year&copilotAction=live-1'
    );
    expect(takeGreetingCompose('live-2')).toBe(false);
    expect(takeGreetingCompose('live-1')).toBe(true);
    expect(takeGreetingCompose('live-1')).toBe(false);
  });

  it('[CPL-054] an address alone never composes', () => {
    askGreetingCompose('/broadcasts?tab=greetings');
    expect(takeGreetingCompose('live-3')).toBe(false);
  });
});
