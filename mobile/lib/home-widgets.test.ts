import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  addWidget,
  availableWidgets,
  DEFAULT_WIDGETS,
  isWidgetId,
  moveWidget,
  normalizeWidgetIds,
  OS_WIDGET_NAMES,
  removeWidget,
  WIDGET_DEEP_LINKS,
  WIDGET_DEFS,
  WIDGET_IDS,
  widgetIdForOsName,
  type WidgetId,
} from './home-widgets';

describe('registry', () => {
  it('has a definition for every widget id', () => {
    for (const id of WIDGET_IDS) {
      expect(WIDGET_DEFS[id].id).toBe(id);
      expect(WIDGET_DEFS[id].label).toBeTruthy();
      expect(WIDGET_DEFS[id].description).toBeTruthy();
    }
  });

  it('defaults are valid ids', () => {
    for (const id of DEFAULT_WIDGETS) expect(isWidgetId(id)).toBe(true);
  });
});

describe('normalizeWidgetIds', () => {
  it('falls back to defaults when nothing usable was stored', () => {
    expect(normalizeWidgetIds(undefined)).toEqual(DEFAULT_WIDGETS);
    expect(normalizeWidgetIds(null)).toEqual(DEFAULT_WIDGETS);
    expect(normalizeWidgetIds('inbox')).toEqual(DEFAULT_WIDGETS);
    expect(normalizeWidgetIds({ ids: ['inbox'] })).toEqual(DEFAULT_WIDGETS);
  });

  it('keeps an intentionally emptied list empty', () => {
    expect(normalizeWidgetIds([])).toEqual([]);
  });

  it('drops unknown ids and non-strings, preserving order', () => {
    expect(normalizeWidgetIds(['deals', 'bogus', 42, 'inbox'])).toEqual([
      'deals',
      'inbox',
    ]);
  });

  it('dedupes repeated ids', () => {
    expect(normalizeWidgetIds(['inbox', 'inbox', 'calendar'])).toEqual([
      'inbox',
      'calendar',
    ]);
  });
});

describe('addWidget / removeWidget', () => {
  it('appends a new widget at the end', () => {
    expect(addWidget(['inbox'], 'deals')).toEqual(['inbox', 'deals']);
  });

  it('is a no-op for an already-added widget', () => {
    const list: WidgetId[] = ['inbox', 'deals'];
    expect(addWidget(list, 'deals')).toBe(list);
  });

  it('removes only the given widget', () => {
    expect(removeWidget(['inbox', 'deals', 'calendar'], 'deals')).toEqual([
      'inbox',
      'calendar',
    ]);
  });
});

describe('moveWidget', () => {
  const list: WidgetId[] = ['inbox', 'calendar', 'deals'];

  it('swaps with the neighbour in the given direction', () => {
    expect(moveWidget(list, 'calendar', 'up')).toEqual([
      'calendar',
      'inbox',
      'deals',
    ]);
    expect(moveWidget(list, 'calendar', 'down')).toEqual([
      'inbox',
      'deals',
      'calendar',
    ]);
  });

  it('clamps at the edges', () => {
    expect(moveWidget(list, 'inbox', 'up')).toBe(list);
    expect(moveWidget(list, 'deals', 'down')).toBe(list);
  });

  it('ignores ids not in the list', () => {
    expect(moveWidget(list, 'broadcasts', 'up')).toBe(list);
  });

  it('does not mutate the input', () => {
    moveWidget(list, 'calendar', 'up');
    expect(list).toEqual(['inbox', 'calendar', 'deals']);
  });
});

describe('OS widget mappings', () => {
  it('maps every widget id to a unique provider name and back', () => {
    const names = WIDGET_IDS.map((id) => OS_WIDGET_NAMES[id]);
    expect(new Set(names).size).toBe(WIDGET_IDS.length);
    for (const id of WIDGET_IDS) {
      expect(widgetIdForOsName(OS_WIDGET_NAMES[id])).toBe(id);
    }
  });

  it('returns null for an unknown provider name', () => {
    expect(widgetIdForOsName('NotAWidget')).toBeNull();
  });

  it('has a rooted deep-link path for every widget id', () => {
    for (const id of WIDGET_IDS) {
      expect(WIDGET_DEEP_LINKS[id].startsWith('/')).toBe(true);
    }
  });
});

describe('[PLS-018] native widget declarations match the registry', () => {
  const read = (path: string) =>
    readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

  it('declares an Android provider for every widget, with the same copy', () => {
    const plugins = JSON.parse(read('app.json')).expo.plugins as unknown[];
    const plugin = plugins.find(
      (entry) =>
        Array.isArray(entry) && entry[0] === 'react-native-android-widget'
    ) as [
      string,
      { widgets: { name: string; label: string; description: string }[] },
    ];
    expect(
      plugin[1].widgets.map(({ name, label, description }) => ({
        name,
        label,
        description,
      }))
    ).toEqual(
      WIDGET_IDS.map((id) => ({
        name: OS_WIDGET_NAMES[id],
        label: WIDGET_DEFS[id].label,
        description: WIDGET_DEFS[id].description,
      }))
    );
  });

  it('declares an iOS widget for every id, with the same link and copy', () => {
    const swift = read('targets/widgets/index.swift');
    const bundle = swift.slice(swift.indexOf('struct ConvoRealWidgetBundle'));
    for (const id of WIDGET_IDS) {
      expect(swift).toContain(`id: "${id}", placeholderValue:`);
      expect(swift).toContain(
        `deepLink: "convoreal://${WIDGET_DEEP_LINKS[id]}"`
      );
      expect(swift).toContain(`.description("${WIDGET_DEFS[id].description}")`);
      expect(bundle).toContain(`${OS_WIDGET_NAMES[id]}Widget()`);
    }
  });
});

describe('availableWidgets', () => {
  it('returns the registry order minus chosen widgets', () => {
    expect(availableWidgets(['calendar', 'inbox'])).toEqual([
      'contacts',
      'properties',
      'deals',
      'broadcasts',
      'pulse',
    ]);
  });

  it('is empty when everything is chosen', () => {
    expect(availableWidgets([...WIDGET_IDS])).toEqual([]);
  });
});
