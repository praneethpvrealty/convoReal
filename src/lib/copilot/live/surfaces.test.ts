import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

const live = {
  web: read('src/components/copilot/copilot-live.tsx'),
  mobile: read('mobile/components/copilot-live.tsx'),
};
const composer = {
  web: read('src/app/(dashboard)/broadcasts/new/page.tsx'),
  mobile: read('mobile/app/(app)/broadcast-new.tsx'),
};

describe('Helper Live on web and mobile', () => {
  it('[CPL-052] both apps create the draft from the card and open it on its deal', () => {
    for (const surface of ['web', 'mobile'] as const) {
      expect(live[surface]).toContain('result.invoice');
      expect(live[surface]).toContain('LIVE_INVOICE_CREATE');
    }
    expect(live.web).toContain('LIVE_INVOICE_PATH');
    expect(live.mobile).toContain('createLiveInvoice(result.invoice)');
    expect(read('src/app/(dashboard)/deals/[id]/page.tsx')).toContain(
      "search?.get('invoice')"
    );
    expect(read('mobile/app/(app)/deal/[id].tsx')).toContain(
      'openInvoiceId={openInvoiceId}'
    );
  });

  it('[CPL-039] the Helper button starts Live on both apps, and both bars lead to the full Helper', () => {
    const web = read('src/components/copilot/copilot-widget.tsx');
    const mobile = read('mobile/components/copilot-widget.tsx');
    expect(web).toContain(
      "launcherTarget({ liveEnabled: COPILOT_LIVE_ENABLED }) === 'live'"
    );
    expect(mobile).toContain(
      "import { launcherTarget } from '@shared/lib/copilot/live/client';"
    );
    expect(mobile).toContain('liveEnabled: liveEnabled === true,');
    expect(mobile).toContain('tourOnLauncher: tourOnButton,');
    expect(mobile).toContain("queryKey: ['copilot', 'live-enabled']");
    expect(mobile).toMatch(
      /onOpenHelper=\{\(\) => \{\s+setLive\(false\);\s+setOpen\(true\);/
    );
    for (const surface of ['web', 'mobile'] as const) {
      expect(live[surface]).toContain('Guides and chat');
      expect(live[surface]).toContain('Type instead');
    }
    expect(live.web).toMatch(/stopLive\(\);\s+openPanel\(\);/);
    expect(live.mobile).toContain('onOpenHelper();');
    expect(read('mobile/components/copilot-sheet.tsx')).toContain(
      'testID="copilot-live-start"'
    );
    expect(read('src/components/copilot/copilot-panel.tsx')).toContain(
      'data-tour="copilot-live"'
    );
  });

  it('[CPL-038] both bars show the voice while the mic is open and open up when touched', () => {
    for (const surface of ['web', 'mobile'] as const) {
      expect(live[surface]).toContain(
        "if (next === 'listening') setExpanded(true);"
      );
      expect(live[surface]).toContain("if (phase === 'idle' && !typing)");
      expect(live[surface]).toContain('levelRef={levelRef}');
      expect(live[surface]).toContain('Show less');
    }
    expect(live.mobile).toContain('{micOpen ? <LiveMicPulse /> : null}');
    expect(live.mobile).toContain('height={LIVE_WAVE_PANEL_HEIGHT}');
    expect(live.mobile).toContain('height={LIVE_WAVE_HEIGHT}');
    expect(live.mobile).toContain('height: LIVE_WAVE_PANEL_HEIGHT,');
    expect(live.web).toMatch(/count=\{60\}\s+className="h-7"/);
    const box = read('mobile/components/live-text-box.tsx');
    expect(box).toContain('multiline');
    expect(box).toContain('onFocus={onTouch}');
    expect(box).toContain('autoFocus={!value}');
    for (const wave of [
      'src/components/copilot/live-voice-wave.tsx',
      'mobile/components/live-voice-wave.tsx',
    ]) {
      expect(read(wave)).toContain(
        'nextVoiceBar(levelRef.current, tick, still)'
      );
    }
    expect(read('mobile/components/live-voice-wave.tsx')).toContain(
      'useReducedMotion()'
    );
  });

  it('[CPL-037] Share on both apps sends the listings with their links', () => {
    for (const surface of ['web', 'mobile'] as const) {
      expect(live[surface]).toContain('liveShareListingIds(result)');
      expect(live[surface]).toContain('liveResultToShareText(result, links)');
      expect(live[surface]).toContain('setError(liveShareNothing(links))');
    }
    expect(live.web).toContain('setError(liveShareFailure(response.status))');
    expect(live.mobile).toContain(
      'setError(made.error ?? LIVE_SHARE_LINKS_FAILED)'
    );
    expect(live.web).toContain("fetch('/api/copilot/live/share-links'");
    expect(read('mobile/lib/copilot-live-transport.ts')).toContain(
      "apiFetch<unknown>('/api/copilot/live/share-links'"
    );
  });

  it('[CPL-040] both apps ask who a list is for, open that person’s chat and record it', () => {
    for (const surface of ['web', 'mobile'] as const) {
      expect(live[surface]).toContain('setShareFor(entry)');
      expect(live[surface]).toContain('liveShareChatUrl(links, message)');
      expect(live[surface]).toContain('setCaption(liveShareReady(links))');
      expect(live[surface]).toContain('setError(LIVE_SHARE_NOT_RECORDED)');
    }
    expect(live.web).toContain('<LiveShareTo');
    expect(live.mobile).toContain('<ContactPickerSheet');
    expect(live.mobile).toContain('onSkip={() => void shareResult()}');
    expect(live.mobile).toContain('recentWhenEmpty');
    expect(read('mobile/lib/copilot-live-transport.ts')).toContain(
      '/share-listings`'
    );
  });

  it('[CPL-036] both apps tell Live which listing or contact is open, and the route checks it', () => {
    expect(live.web).toContain(
      "shownLiveOpenRecord() ??\n        liveOpenRecord(pathnameRef.current ?? '', window.location.search)"
    );
    expect(
      read('src/app/(dashboard)/inventory/inventory-content.tsx')
    ).toContain(
      "showLiveOpenRecord({ entity: 'properties', id: viewedPropertyId })"
    );
    expect(read('src/app/(dashboard)/contacts/contacts-content.tsx')).toContain(
      "showLiveOpenRecord({ entity: 'contacts', id: viewedContactId })"
    );
    expect(live.mobile).toContain('liveOpenRecord(pathnameRef.current)');
    for (const surface of ['web', 'mobile'] as const) {
      expect(live[surface]).toContain('...(open ? { open } : {})');
    }
    expect(read('src/app/api/copilot/live/route.ts')).toContain(
      '...(onScreen ? { open: onScreen } : {})'
    );
  });

  it.each(['web', 'mobile'] as const)(
    '[CPL-034] %s opens the app’s own Share screen for a share result and keeps a way back to it',
    (surface) => {
      expect(live[surface]).toContain('event.result.share');
      expect(live[surface]).toContain(
        'setCaption(`Opening ${liveShareScreen(share)}`)'
      );
      expect(live[surface]).toContain('Open {liveShareScreen(result.share)}');
      if (surface === 'web') {
        expect(live.web).toContain("aside ? 'z-40' : 'z-[70]'");
      }
      expect(live[surface]).not.toContain('/api/properties');
    }
  );

  it.each(['web', 'mobile'] as const)(
    '[CPL-054] %s starts composing only for the greeting just asked for, never from a saved result',
    (surface) => {
      expect(live[surface]).toMatch(
        /if \(share\.compose\) askGreetingCompose\(share\.navigateTo\);\s+router\.push/
      );
      expect(live[surface].match(/askGreetingCompose\(/g)).toHaveLength(1);
      const screen = read(
        surface === 'web'
          ? 'src/app/(dashboard)/broadcasts/greetings-content.tsx'
          : 'mobile/app/(app)/greetings.tsx'
      );
      expect(screen).toContain('!takeGreetingCompose(ask)');
      expect(screen).toContain('if (hasDraft || generateMutation.isPending)');
      expect(screen).toContain('{GREETING_COMPOSING}');
    }
  );

  it('[CPL-034] both Share screens open with the picked people already chosen', () => {
    const inventory = read(
      'src/app/(dashboard)/inventory/inventory-content.tsx'
    );
    expect(inventory).toContain(
      "readShareContactIds(\n    searchParams?.get('shareContactIds')\n  )"
    );
    expect(inventory).toContain(
      'preSelectedContactIds={sharePickedContactIds}'
    );
    expect(inventory).toContain("params.delete('shareContactIds');");
    const dialog = read('src/components/inventory/property-share-dialog.tsx');
    expect(dialog).toContain('setSelectedContactIds(preSelected);');
    const property = read('mobile/app/(app)/property/[id].tsx');
    expect(property).toContain('readShareContactIds(shareContacts)');
    expect(property).toContain('setShareTo(picked ?? [])');
    expect(
      read('src/app/(dashboard)/inventory/inventory-content.tsx')
    ).toContain('sharePickedContactIds.length === 1');
    expect(property).toContain("title: 'Could not load the people picked'");
    expect(read('mobile/lib/copilot.ts')).toContain(
      "readShareContactIds(params.get('shareContactIds'))"
    );
  });

  it('[CPL-030] a tapped choice reaches the agent whether or not a model key is set', () => {
    const route = read('src/app/api/copilot/live/route.ts');
    expect(route).toMatch(
      /const agentReady =\s+!!picked \|\|\s+isLiveDelegated\(parsed\.message, entities\) \|\|\s+\(await hasGeminiKey\(\)\);/
    );
  });

  it.each(['web', 'mobile'] as const)(
    '[CPL-029] %s opens the prepared broadcast in the composer and sends nothing itself',
    (surface) => {
      expect(live[surface]).toContain(
        'offerBroadcastPrefill(result.broadcast)'
      );
      expect(live[surface]).toContain('Review and send');
      expect(live[surface]).not.toContain('/api/broadcasts');
      expect(composer[surface]).toContain('pendingBroadcastPrefill');
      expect(composer[surface]).toContain('clearBroadcastPrefill(offered)');
      expect(composer[surface]).toContain('setMessage(offered.message)');
      expect(composer[surface]).toContain('Nothing has been sent.');
    }
  );

  it.each(['web', 'mobile'] as const)(
    '[CPL-043] %s lists everyone with a tick, and the ticks decide who gets it',
    (surface) => {
      const group = read(
        surface === 'web'
          ? 'src/components/copilot/live-people-group.tsx'
          : 'mobile/components/live-people-group.tsx'
      );
      expect(live[surface]).toContain('<LivePeopleGroup');
      expect(live[surface]).toContain('tickLivePerson(kept, id)');
      expect(live[surface]).toContain('tickLiveGroup(kept, groupIndex, on)');
      expect(group).toContain('LIVE_GROUP_SHOWN');
      expect(group).toContain('checkbox');
      expect(group).toContain("'Untick all' : 'Tick all'");
      expect(group).toContain('Show all {group.items.length}');
      expect(group).toContain('{item.subtitle}');
    }
  );

  it.each(['web', 'mobile'] as const)(
    '[CPL-044] %s goes through the people a broadcast did not reach one chat at a time',
    (surface) => {
      const step = read(
        surface === 'web'
          ? 'src/components/copilot/live-follow-up.tsx'
          : 'mobile/components/live-follow-up.tsx'
      );
      expect(live[surface]).toContain('<LiveFollowUp');
      expect(live[surface]).toContain(
        '{chosen ? LIVE_FOLLOW_UP_START : LIVE_FOLLOW_UP_NOBODY}'
      );
      expect(live[surface]).toContain('markLivePersonSent(kept, contactId)');
      expect(step).toContain('startLiveFollowUp(result)');
      expect(step).toContain('{words.secondary}');
      expect(step).toContain("nextLiveFollowUp(run, 'skipped')");
      expect(step).toContain('onSent(person.id)');
      expect(step).toContain('Open again');
      expect(step.indexOf('{person.warning}')).toBeGreaterThan(0);
      expect(step.indexOf('{person.warning}')).toBeLessThan(
        step.indexOf('{words.primary}') > 0
          ? step.indexOf('{words.primary}')
          : step.indexOf('words.primary :')
      );
    }
  );

  it.each(['web', 'mobile'] as const)(
    '[CPL-045] %s records a send only after the chat was opened and the member says it went',
    (surface) => {
      const step = read(
        surface === 'web'
          ? 'src/components/copilot/live-follow-up.tsx'
          : 'mobile/components/live-follow-up.tsx'
      );
      const record =
        surface === 'web' ? "call('PATCH'," : 'recordLiveFollowUp(followUp,';
      const body = (name: string) =>
        step.slice(
          step.indexOf(`const ${name} = `),
          step.indexOf('\n  };', step.indexOf(`const ${name} = `))
        );
      expect(step.split(record)).toHaveLength(2);
      const [before, opened] = body('onPrimary').split('if (run.opened) {');
      expect(before).not.toContain(record);
      expect(opened.slice(0, opened.indexOf(record))).not.toContain('}');
      for (const quiet of ['openChat', 'onSecondary']) {
        expect(body(quiet)).not.toContain(record);
        expect(body(quiet)).not.toContain('onSent(');
      }
      expect(body('openChat')).toMatch(
        surface === 'web'
          ? /typeof reason === 'string' \? reason/
          : /err\.message/
      );
    }
  );

  it('[CPL-044] both broadcast screens show who was messaged personally and never retry them', () => {
    const web = read('src/app/(dashboard)/broadcasts/[id]/page.tsx');
    const mobile = read('mobile/app/(app)/broadcast/[id].tsx');
    for (const page of [web, mobile]) {
      expect(page).toContain('PERSONAL_FOLLOW_UP_LABEL');
      expect(page).toContain('personal_sent_at');
      expect(page).toContain('hasRetryableRecipients(');
    }
    expect(mobile).toContain(".is('personal_sent_at', null)");
  });

  it.each(['web', 'mobile'] as const)(
    '[CPL-048] %s keeps the card while it works, asks before sharing people, and shrinks on another screen',
    (surface) => {
      const source = live[surface];
      const turn = source.slice(
        source.indexOf('const runTurn = '),
        source.indexOf('const history = historyRef')
      );
      expect(turn).not.toContain('setShown(null)');
      expect(source).toMatch(
        /if \(liveSharePeopleWarning\(result\)\)[\s\S]{0,60}setWarnedFor\(entry\)/
      );
      expect(source).toContain('{LIVE_SHARE_CANCEL}');
      expect(source).toContain('queueMicrotask(() => setTucked(true))');
      expect(source).toContain('Show Helper Live');
    }
  );

  it('[CPL-050] both broadcast screens say how it went and show a failure in full', () => {
    const web = read('src/app/(dashboard)/broadcasts/[id]/page.tsx');
    const mobile = read('mobile/app/(app)/broadcast/[id].tsx');
    for (const page of [web, mobile]) {
      expect(page).toContain('BROADCAST_FINISHED_TITLE');
      expect(page).toContain('broadcastFinishedSummary(');
    }
    expect(web).not.toContain('max-w-xs truncate');
    const error = mobile.indexOf('{item.error_message}');
    expect(mobile.slice(error - 200, error)).not.toContain('numberOfLines');
  });

  it('[CPL-029] both composers send the picked people as a contacts audience', () => {
    expect(composer.web).toContain(
      "setAudience({ type: 'contacts', contactIds: offered.contactIds })"
    );
    expect(composer.web).toContain('contactIds: audience.contactIds,');
    expect(composer.mobile).toContain("setAudienceType('contacts')");
    expect(composer.mobile).toContain('buildPickedAudience(pickedIds ?? []');
  });

  it.each(['web', 'mobile'] as const)(
    '[CPL-030] %s runs the task again about the tapped choice',
    (surface) => {
      expect(live[surface]).toMatch(
        /runTurn\(result\.pick\.task, false, (?:item\.ref|choice)\)/
      );
      expect(live[surface]).toContain('...(picked ? { picked } : {})');
    }
  );

  it.each(['web', 'mobile'] as const)(
    '[CPL-031] %s shows and reads a written answer in the Live card',
    (surface) => {
      expect(live[surface]).toContain('{result.text}');
      expect(live[surface]).toContain(
        'event.result.text ?? liveResultToText(event.result)'
      );
      expect(live[surface]).toMatch(
        /event\.result\.text \|\|\s+event\.result\.summary \|\|\s+event\.result\.title/
      );
    }
  );

  it.each(['web', 'mobile'] as const)(
    '[CPL-033] %s says what it is doing while the words are written down',
    (surface) => {
      expect(live[surface]).toContain(
        "setCaption('Writing down what you said')"
      );
    }
  );
});
