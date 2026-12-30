import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const web = (path: string) =>
  readFileSync(join(process.cwd(), 'src', path), 'utf8');
const mobile = (path: string) =>
  readFileSync(join(process.cwd(), 'mobile', path), 'utf8');

describe('[MOT-001] a selection slides to its new place on both surfaces', () => {
  it('defines one spring easing for web and uses it only with a reduced-motion fallback', () => {
    expect(web('app/globals.css')).toContain('--ease-spring: linear(');
    for (const file of [
      'components/ui/tabs.tsx',
      'components/ui/sliding-indicator.tsx',
    ]) {
      const source = web(file);
      expect(source, file).toContain('ease-spring');
      expect(source, file).toContain('motion-reduce:transition-none');
    }
  });

  it('moves one pill under the web tabs instead of recolouring each tab', () => {
    const tabs = web('components/ui/tabs.tsx');
    expect(tabs).toContain('<TabsPrimitive.Indicator');
    expect(tabs).toContain('translate-x-(--active-tab-left)');
    expect(tabs).not.toContain('data-active:bg-background');
  });

  it('slides the Deals view switch and the team week strip on web', () => {
    const deals = web('app/(dashboard)/deals/deals-content.tsx');
    expect(deals).toContain('<SlidingIndicator');
    expect(deals).toContain('data-sliding-active={view === item.id}');
    const team = web('components/calendar/team-view.tsx');
    expect(team).toContain('<SlidingIndicator');
    expect(team).toContain('data-sliding-active={isSelected}');
  });

  it('slides the Deals view switch and lands the selected day on mobile', () => {
    const control = mobile('components/segmented-control.tsx');
    expect(control).toContain('withSpring(active.x, SLIDE)');
    expect(control).toContain('accessibilityRole="tab"');
    expect(control).toContain('accessibilityState={{ selected }}');
    const deals = mobile('app/(app)/deals.tsx');
    expect(deals).toContain('<SegmentedControl');
    expect(deals).toContain('options={DEALS_VIEWS}');
    const calendar = mobile('app/(app)/(tabs)/calendar.tsx');
    expect(calendar).toContain(
      '{isSelected ? (\n                        <PopIn'
    );
  });
});
