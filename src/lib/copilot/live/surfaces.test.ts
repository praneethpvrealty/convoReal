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
