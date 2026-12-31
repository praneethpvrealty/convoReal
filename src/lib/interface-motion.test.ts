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

describe('[MOT-002] a voice note draws a waveform that fills as it plays', () => {
  it('draws the bars from one shared rule on both surfaces', () => {
    const webNote = web('components/inbox/voice-note.tsx');
    const mobileNote = mobile('components/audio-bubble.tsx');
    expect(webNote).toContain("from '@/lib/conversations/voice-waveform'");
    expect(mobileNote).toContain(
      "from '@shared/lib/conversations/voice-waveform'"
    );
    for (const source of [webNote, mobileNote]) {
      expect(source).toContain('voiceWaveform(');
      expect(source).toContain('playedBars(');
      expect(source).toContain('voiceProgress(');
    }
  });

  it('plays inbox audio through the voice note on web, not bare browser controls', () => {
    const bubble = web('components/inbox/message-bubble.tsx');
    expect(bubble).toContain('<VoiceNote src={message.media_url} />');
    expect(bubble).not.toContain('<audio');
    const note = web('components/inbox/voice-note.tsx');
    expect(note).toContain('role="slider"');
    expect(note).toContain('motion-reduce:transition-none');
  });

  it('seeks and changes speed by the same rule on both surfaces', () => {
    const webNote = web('components/inbox/voice-note.tsx');
    const mobileNote = mobile('components/audio-bubble.tsx');
    for (const source of [webNote, mobileNote]) {
      expect(source).toContain('nextVoiceSpeed(speed)');
      expect(source).toContain('voiceSeekTarget(seconds, ');
      expect(source).toContain('VOICE_SEEK_STEP_SECONDS');
    }
    expect(mobileNote).toContain('player.setPlaybackRate(next)');
    expect(mobileNote).toContain('void player.seekTo(');
    expect(mobileNote).toContain('accessibilityRole="adjustable"');
    expect(mobileNote).toContain(
      '<View pointerEvents="none" style={styles.wave}>'
    );
  });
});

describe('[MOT-003] an upload shows how far it has got and finishes on a tick', () => {
  it('counts photo and document uploads on the web property form', () => {
    const section = web('components/inventory/property-form/media-section.tsx');
    expect(section).toContain('setImageProgress({ done: i + 1, total })');
    expect(section).toContain('setDocumentProgress({ done: i + 1, total })');
    expect(section).toContain('imageSettled.flash()');
    expect(section).toContain('documentSettled.flash()');
    expect(section).toContain("'animate-pop-in motion-reduce:animate-none'");
    expect(section).toContain('imageSettled.settled &&');
  });

  it('draws the walkthrough upload as a bar on both surfaces', () => {
    const card = web('components/inventory/listing-video-card.tsx');
    expect(card).toContain('fraction={(uploadProgress ?? 0) / 100}');
    expect(card).toContain('uploadSettled.flash()');
    const editor = mobile('components/property-video-editor.tsx');
    expect(editor).toContain('fraction={(uploadProgress ?? 0) / 100}');
    expect(editor).toContain("busy === 'upload' ? (");
  });

  it('fills a bar per photo on mobile, pops each new photo in and ends on a tick', () => {
    const editor = mobile('components/property-photo-editor.tsx');
    expect(editor).toContain('fraction={progress.done / progress.total}');
    expect(editor).toContain('setFresh((prev) => new Set(prev).add(path))');
    expect(editor).toContain(
      '<PhotoTile key={`${img}-${i}`} fresh={fresh.has(img)}>'
    );
    expect(editor).toContain('name="checkmark-circle"');
    expect(mobile('components/motion.tsx')).toContain(
      'export function ProgressFill('
    );
  });

  it('ends a mobile upload on a tick that clears itself, and none when it failed', () => {
    const photos = mobile('components/property-photo-editor.tsx');
    expect(photos).toContain('added.reset();');
    expect(photos).toContain('added.flash();');
    expect(photos).toContain(') : added.settled ? (');
    const documents = mobile('components/property-documents.tsx');
    expect(documents).toContain('added.reset();');
    expect(documents).toMatch(
      /haptic\.success\(\);\n\s+added\.flash\(\);\n\s+\} catch/
    );
    expect(documents).toContain("{added.settled ? 'Added' : 'Add file'}");
  });

  it('defines the pop-in on the shared spring', () => {
    expect(web('app/globals.css')).toContain(
      '--animate-pop-in: pop-in 0.5s var(--ease-spring) both;'
    );
  });
});

describe('[MOT-004] a figure rolls to its new value instead of jumping', () => {
  it('passes dashboard figures as numbers so the card can roll them', () => {
    const dashboard = web('app/(dashboard)/dashboard/dashboard-content.tsx');
    expect(dashboard).toContain('value={metrics.activeConversations.current}');
    expect(dashboard).toContain('value={metrics.newContactsToday.current}');
    expect(dashboard).toContain('value={metrics.messagesSentToday.current}');
    expect(dashboard).toContain(
      'format={(amount) => formatCurrency(amount, currency)}'
    );
    expect(mobile('app/(app)/dashboard.tsx')).toContain('<AnimatedCounter');
  });

  it('keeps the last range on screen while the next one loads, so figures and bars move to it', () => {
    for (const path of [
      'app/(dashboard)/dashboard/team-analytics-content.tsx',
      'app/(dashboard)/contacts/sources-content.tsx',
    ]) {
      const source = web(path);
      expect(source).toContain('placeholderData: (prev) => prev,');
      expect(source).toContain('<AnimatedCounter');
      expect(source).toContain(".isPlaceholderData && 'opacity-60'");
    }
  });

  it('animates bars to new data and leaves reduced motion to the chart library', () => {
    const chart = web('components/tremor/bar-chart.tsx');
    expect(chart).toContain('isAnimationActive="auto"');
    expect(chart).toContain('animationDuration={450}');
  });
});

describe('[MOT-005] a stack of people opens into the full list on both surfaces', () => {
  it('folds Match Radar targets past the shared preview count into the stack', () => {
    const webRadar = web('app/(dashboard)/radar/radar-content.tsx');
    const mobileRadar = mobile('app/(app)/radar.tsx');
    for (const source of [webRadar, mobileRadar]) {
      expect(source).toContain('MATCH_TARGET_PREVIEW_COUNT');
      expect(source).toContain('stackSplit(');
      expect(source).toContain('<AvatarStack');
      expect(source).toContain('people={stackedTargets}');
      expect(source).toContain('label={`Show all ${displayTargets.length}`}');
      expect(source).toContain('Show fewer');
      expect(source).toContain('stackRevealDelay(');
    }
    expect(webRadar).not.toContain('TARGET_PREVIEW_COUNT = ');
    expect(mobileRadar).not.toContain('TARGET_PREVIEW_COUNT = ');
  });

  it('opens the list when a contact is added by hand', () => {
    expect(web('app/(dashboard)/radar/radar-content.tsx')).toContain(
      'if (contacts.length > (manualContacts[event.id] ?? []).length) {'
    );
    expect(mobile('app/(app)/radar.tsx')).toContain(
      'if (contacts.length > previous.length) setExpanded(evt.id, true);'
    );
  });

  it('draws both stacks from the shared arithmetic and names them by their label', () => {
    const webStack = web('components/ui/avatar-stack.tsx');
    const mobileStack = mobile('components/avatar-stack.tsx');
    for (const source of [webStack, mobileStack]) {
      expect(source).toContain('peopleStack(people, faces)');
      expect(source).toContain('personInitials(person.name)');
      expect(source).toContain('+{stack.extra}');
    }
    expect(webStack).toContain('aria-hidden="true"');
    expect(webStack).toContain('aria-expanded={false}');
    expect(mobileStack).toContain('accessibilityLabel={label}');
    expect(mobileStack).toContain('accessibilityState={{ expanded: false }}');
    expect(mobileStack).toContain(
      'importantForAccessibility="no-hide-descendants"'
    );
  });

  it('springs revealed rows in and stills them under reduced motion', () => {
    expect(web('app/(dashboard)/radar/radar-content.tsx')).toContain(
      "'animate-pop-in motion-reduce:animate-none'"
    );
    const motion = mobile('components/motion.tsx');
    expect(motion).toContain('export function RevealRow({');
    // Reanimated's springs follow the system reduced-motion setting unless
    // told otherwise, so the helper must not opt out of it.
    expect(motion).not.toContain('ReduceMotion.Never');
    expect(mobile('app/(app)/radar.tsx')).toContain('<RevealRow');
  });
});
