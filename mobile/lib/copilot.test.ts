import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('./api', () => ({ apiFetch }));

import {
  appHrefForWebRoute,
  executeCopilotAction,
  transcribeCopilotAudio,
  undoCopilotCommand,
} from './copilot';

const action = {
  id: '33333333-3333-4333-8333-333333333333',
  type: 'complete_event' as const,
  entity: {
    kind: 'event' as const,
    id: '11111111-1111-4111-8111-111111111111',
    label: 'JP Nagar visit',
  },
  title: 'Complete event?',
  description: 'Changes the status.',
  confirmLabel: 'Mark completed',
};

beforeEach(() => apiFetch.mockReset());

describe('mobile Copilot actions', () => {
  it('maps a confirmed property handoff to the native share screen', () => {
    expect(
      appHrefForWebRoute(
        '/inventory?sharePropertyId=22222222-2222-4222-8222-222222222222&copilotAction=33333333-3333-4333-8333-333333333333'
      )
    ).toBe(
      '/(app)/property/22222222-2222-4222-8222-222222222222?share=33333333-3333-4333-8333-333333333333'
    );
  });

  it('[CPL-054] opens the native Greetings screen on the occasion asked for', () => {
    expect(
      appHrefForWebRoute(
        '/broadcasts?tab=greetings&greeting=new_year&copilotAction=live-abc'
      )
    ).toBe('/(app)/greetings?greeting=new_year&ask=live-abc');
    expect(appHrefForWebRoute('/broadcasts?tab=greetings')).toBe(
      '/(app)/greetings'
    );
  });

  it('[CPL-034] carries the people picked for a share to the native share sheet', () => {
    expect(
      appHrefForWebRoute(
        '/inventory?sharePropertyId=22222222-2222-4222-8222-222222222222&shareContactIds=55555555-5555-4555-8555-555555555555%2C66666666-6666-4666-8666-666666666666&copilotAction=live-abc'
      )
    ).toBe(
      '/(app)/property/22222222-2222-4222-8222-222222222222?share=live-abc&shareContacts=55555555-5555-4555-8555-555555555555,66666666-6666-4666-8666-666666666666'
    );
    expect(
      appHrefForWebRoute(
        '/inventory?sharePropertyId=22222222-2222-4222-8222-222222222222&shareContactIds=not-an-id&copilotAction=live-abc'
      )
    ).toBe(
      '/(app)/property/22222222-2222-4222-8222-222222222222?share=live-abc'
    );
  });

  it('[CPL-004] maps a WhatsApp thread link to the native conversation screen', () => {
    expect(
      appHrefForWebRoute('/inbox?c=44444444-4444-4444-8444-444444444444')
    ).toBe('/(app)/conversation/44444444-4444-4444-8444-444444444444');
    expect(appHrefForWebRoute('/inbox')).toBe('/(app)/(tabs)');
  });

  it('[CPL-004] maps a listing link and its audience picker to native screens', () => {
    expect(
      appHrefForWebRoute(
        '/inventory?propertyId=22222222-2222-4222-8222-222222222222'
      )
    ).toBe('/(app)/property/22222222-2222-4222-8222-222222222222');
    expect(
      appHrefForWebRoute(
        '/inventory?sharePropertyId=22222222-2222-4222-8222-222222222222&shareAudience=1'
      )
    ).toBe('/(app)/property/22222222-2222-4222-8222-222222222222?audience=1');
  });

  it('[CPL-003] maps a contact-card link and a contacts search to native screens', () => {
    expect(
      appHrefForWebRoute(
        '/contacts?contactId=11111111-1111-4111-8111-111111111111'
      )
    ).toBe('/(app)/contact/11111111-1111-4111-8111-111111111111');
    expect(
      appHrefForWebRoute(
        '/contacts?search=residential%20in%20JP%20Nagar%20under%202%20cr&budget_max=20000000'
      )
    ).toBe(
      '/(app)/(tabs)/contacts?search=residential%20in%20JP%20Nagar%20under%202%20cr&budgetMax=20000000'
    );
  });

  it('maps audience sharing to the native listing-audience picker', () => {
    expect(
      appHrefForWebRoute(
        '/inventory?sharePropertyId=22222222-2222-4222-8222-222222222222&shareAudience=1'
      )
    ).toBe('/(app)/property/22222222-2222-4222-8222-222222222222?audience=1');
  });

  it('executes completion through the shared authenticated API', async () => {
    const result = {
      actionId: action.id,
      type: 'complete_event' as const,
      entityId: action.entity.id,
      status: 'completed' as const,
      outcome: 'applied' as const,
      replayed: false,
      executedAt: '2026-09-02T09:00:00Z',
    };
    apiFetch.mockResolvedValue({ data: result });

    await expect(executeCopilotAction(action)).resolves.toEqual(result);
    expect(apiFetch).toHaveBeenCalledWith('/api/copilot/actions', {
      method: 'POST',
      body: JSON.stringify({
        actionId: action.id,
        type: action.type,
        entityId: action.entity.id,
        platform: 'mobile',
      }),
    });
  });

  it('[CPL-012] transcribes a voice instruction with its quality verdict', async () => {
    const voice = {
      transcript: 'Site visit with Ramesh tomorrow at 5 pm',
      heard: 'రేపు సాయంత్రం 5 గంటలకు రమేష్ తో సైట్ విజిట్',
      language: 'te',
      languageName: 'Telugu',
      clarity: 'clear',
      autoSend: true,
      reviewNote: null,
    };
    apiFetch.mockResolvedValue({ data: voice });

    await expect(
      transcribeCopilotAudio({ base64: 'AAAA', mimeType: 'audio/mp4' })
    ).resolves.toEqual(voice);
    expect(apiFetch).toHaveBeenCalledWith('/api/copilot/transcribe', {
      method: 'POST',
      body: JSON.stringify({
        audio: { base64: 'AAAA', mimeType: 'audio/mp4' },
        platform: 'mobile',
      }),
    });
  });
});

describe('mobile Helper record updates', () => {
  it('[CPL-013] undoes a record update through the shared undo route', async () => {
    apiFetch.mockResolvedValue({
      data: { status: 'undone', navigateTo: '/contacts?contactId=c-1' },
    });
    const result = await undoCopilotCommand({
      id: '33333333-3333-4333-8333-333333333333',
      type: 'update_contact',
    });
    expect(apiFetch).toHaveBeenCalledWith('/api/copilot/actions/undo', {
      method: 'POST',
      body: JSON.stringify({
        actionId: '33333333-3333-4333-8333-333333333333',
        type: 'update_contact',
        platform: 'mobile',
      }),
    });
    expect(result.status).toBe('undone');
  });

  it('[CPL-013] opens an updated record natively', () => {
    expect(appHrefForWebRoute('/contacts?contactId=c-1')).toBe(
      '/(app)/contact/c-1'
    );
    expect(appHrefForWebRoute('/inventory?propertyId=p-1')).toBe(
      '/(app)/property/p-1'
    );
  });
});
