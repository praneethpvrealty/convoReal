import { describe, expect, it } from 'vitest';
import { commandHintArea, commandHints } from './command-hints';
import { recognizeCommand } from './commands';

const AREAS = ['/inventory', '/contacts', '/calendar', '/dashboard'];

describe('Helper "Try saying" hints [CPL-017]', () => {
  it('[CPL-017] picks examples for the screen the member is on, on web and mobile routes', () => {
    expect(commandHintArea('/inventory/123')).toBe('inventory');
    expect(commandHintArea('/(app)/(tabs)/inventory')).toBe('inventory');
    expect(commandHintArea('/contacts')).toBe('contacts');
    expect(commandHintArea('/(app)/contact/abc')).toBe('contacts');
    expect(commandHintArea('/(app)/(tabs)/calendar')).toBe('calendar');
    expect(commandHintArea('/today')).toBe('calendar');
    expect(commandHintArea('/inbox')).toBe('general');
  });

  it('[CPL-017] offers only English examples the Helper acts on', () => {
    for (const path of AREAS) {
      for (const hint of commandHints(path, 'en').hints) {
        expect(recognizeCommand(hint), hint).not.toBeNull();
      }
    }
  });

  it('[CPL-017] shows Hindi examples and copy to a Hindi member, English otherwise', () => {
    const hindi = commandHints('/calendar', 'hi');
    expect(hindi.heading).toBe('ऐसे बोलकर देखें');
    expect(hindi.hints).toHaveLength(3);
    expect(hindi.hints.every((hint) => /[\u0900-\u097F]/.test(hint))).toBe(
      true
    );
    expect(commandHints('/calendar', 'ml').heading).toBe('Try saying');
    expect(commandHints('/calendar', null).hints).toEqual(
      commandHints('/calendar', 'en').hints
    );
  });

  it.each([
    ['kn', 'ಹೀಗೆ ಹೇಳಿ ನೋಡಿ', /[\u0C80-\u0CFF]/],
    ['te', 'ఇలా చెప్పి చూడండి', /[\u0C00-\u0C7F]/],
    ['ta', 'இப்படிச் சொல்லிப் பாருங்கள்', /[\u0B80-\u0BFF]/],
  ] as const)(
    '[CPL-017] shows %s examples and copy to a member using that language',
    (language, heading, script) => {
      for (const path of AREAS) {
        const copy = commandHints(path, language);
        expect(copy.heading).toBe(heading);
        expect(script.test(copy.note)).toBe(true);
        expect(copy.hints).toHaveLength(3);
        expect(copy.hints.every((hint) => script.test(hint))).toBe(true);
      }
    }
  );
});
