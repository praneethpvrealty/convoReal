// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AudienceConfig } from '@/hooks/useBroadcastSending';
import type { SendListPerson } from '@/lib/broadcasts/send-list';
import { Step2SelectAudience } from './step2-select-audience';

const directory: Record<string, SendListPerson> = {
  c1: person('c1', 'Asha'),
  c2: person('c2', 'Ravi', 'not_opted_in'),
  c3: person('c3', 'Meera'),
};

function person(
  id: string,
  name: string,
  skip: SendListPerson['skip'] = null
): SendListPerson {
  return { id, name, name_tag: null, phone: `+91 ${id}`, skip };
}

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) => {
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'order', 'eq', 'or', 'limit']) {
        builder[method] = () => builder;
      }
      builder.then = (resolve: (v: unknown) => unknown) =>
        resolve({
          data: table === 'contacts' ? [directory.c3] : [],
          error: null,
        });
      return builder;
    },
  }),
}));

const picked = ['c1', 'c2'];
let onEditList: ReturnType<typeof vi.fn<(ids: string[]) => void>>;

function Harness() {
  const [audience, setAudience] = useState<AudienceConfig | null>({
    type: 'contacts',
    contactIds: picked,
    excludeTagIds: ['t1'],
  });
  const [edited, setEdited] = useState<string[] | null>(null);
  return (
    <Step2SelectAudience
      audience={audience}
      pickedContactIds={picked}
      editedContactIds={edited}
      onUpdate={setAudience}
      onEditList={(ids) => {
        onEditList(ids);
        setEdited(ids);
        setAudience({ type: 'contacts', contactIds: ids });
      }}
      onNext={() => {}}
      onBack={() => {}}
    />
  );
}

function renderStep() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <Harness />
    </QueryClientProvider>
  );
}

const requests: { url: string; audience: AudienceConfig }[] = [];

beforeEach(() => {
  onEditList = vi.fn();
  requests.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: { body: string }) => {
      const { audience } = JSON.parse(init.body) as {
        audience: AudienceConfig;
      };
      requests.push({ url, audience });
      const people = (audience.contactIds ?? []).map((id) => directory[id]);
      return Response.json({
        data: url.endsWith('audience-list')
          ? { people, leftOut: 0 }
          : { count: people.length },
      });
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openList() {
  fireEvent.click(screen.getByRole('button', { name: /Edit send list/ }));
  await screen.findByRole('checkbox', { name: /Asha/ });
}

describe('SendListDialog', () => {
  it('[BRC-004] takes someone off, adds someone, and hands back the edited list', async () => {
    renderStep();
    await openList();
    expect(screen.getByText('Not opted in')).toBeTruthy();
    expect(
      screen.getByText('2 people on the list, 1 will get it')
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('checkbox', { name: /Asha/ }));
    fireEvent.change(screen.getByLabelText('Find or add people'), {
      target: { value: 'Meera' },
    });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Add Meera to the send list' })
    );
    await screen.findByRole('checkbox', { name: /Meera/ });
    expect(requests.at(-1)).toMatchObject({
      url: '/api/broadcasts/audience-list',
      audience: {
        type: 'contacts',
        contactIds: ['c3'],
        excludeTagIds: ['t1'],
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Use this list (2)' }));
    expect(onEditList).toHaveBeenCalledWith(['c3', 'c2']);

    const edited = await screen.findByRole('button', {
      name: /Your send list/,
    });
    const helper = screen.getByRole('button', { name: /Picked by the Helper/ });
    expect(edited.getAttribute('aria-pressed')).toBe('true');
    expect(helper.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(helper);
    expect(helper.getAttribute('aria-pressed')).toBe('true');
    expect(edited.getAttribute('aria-pressed')).toBe('false');
  });

  it('[BRC-004] asks before throwing edits away and keeps the audience as it was', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    window.confirm = confirm;
    renderStep();
    await openList();
    fireEvent.click(screen.getByRole('checkbox', { name: /Asha/ }));
    fireEvent.click(screen.getByRole('button', { name: /Close/ }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('checkbox', { name: /Asha/ })).toBeTruthy();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: /Close/ }));
    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: /Asha/ })).toBeNull()
    );
    expect(onEditList).not.toHaveBeenCalled();
  });

  it('[BRC-004] will not use an empty list', async () => {
    renderStep();
    await openList();
    fireEvent.click(screen.getByRole('checkbox', { name: /Asha/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Ravi/ }));
    const save = screen.getByRole('button', {
      name: 'Keep at least one person',
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });
});
