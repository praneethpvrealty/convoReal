// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  askGreetingCompose,
  GREETING_COMPOSE_BUSY,
  GREETING_COMPOSING,
} from '@/lib/greetings/live-compose';
import GreetingsContent from './greetings-content';

const nav = vi.hoisted(() => ({ search: '', replace: vi.fn() }));
const access = vi.hoisted(() => ({ can: true }));
const toast = vi.hoisted(() => ({
  info: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/useCan', () => ({ useCan: () => access.can }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ accountId: 'acct-1', user: { id: 'u1' } }),
}));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/hooks/useBroadcastSending', () => ({
  useAudienceCount: () => ({ count: 0, loading: false }),
}));

const generated = vi.fn();

function ask(greeting: string, id: string) {
  nav.search = `tab=greetings&greeting=${greeting}&copilotAction=${id}`;
  return `/broadcasts?${nav.search}`;
}

function view(client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <GreetingsContent />
    </QueryClientProvider>
  );
}

function open() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const page = render(view(client));
  return { again: () => page.rerender(view(client)) };
}

const occasion = () =>
  screen.findByLabelText<HTMLSelectElement>('Occasion').then((el) => el.value);

beforeEach(() => {
  vi.clearAllMocks();
  access.can = true;
  nav.search = 'tab=greetings';
  generated.mockReturnValue({
    text: 'Wishing you a joyous 2027.',
    imagePath: 'greetings/acct-1/card.jpg',
    imageUrl: 'https://project.supabase.co/card.jpg',
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const data =
        url === '/api/greetings/generate'
          ? generated(JSON.parse(String(init?.body)))
          : [];
      return new Response(JSON.stringify({ data }), { status: 200 });
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a greeting asked for in Helper Live', () => {
  it('[CPL-054] composes once by itself and shows the message and card', async () => {
    askGreetingCompose(ask('diwali', 'live-1'));
    const { again } = open();
    await screen.findByDisplayValue('Wishing you a joyous 2027.');
    expect(await occasion()).toBe('diwali');
    expect(screen.getByAltText('Greeting card')).toBeTruthy();
    again();
    expect(generated).toHaveBeenCalledTimes(1);
    expect(generated).toHaveBeenCalledWith(
      expect.objectContaining({ occasion: 'Diwali', generateImage: true })
    );
  });

  it('[CPL-054] a link with the same address opens the composer and spends nothing', async () => {
    ask('diwali', 'live-2');
    open();
    expect(await occasion()).toBe('diwali');
    expect(generated).not.toHaveBeenCalled();
  });

  it('[CPL-054] a composer already open and empty moves to the occasion asked for before composing', async () => {
    const { again } = open();
    fireEvent.click(
      await screen.findByRole('button', { name: 'New Greeting' })
    );
    fireEvent.change(await screen.findByLabelText('Occasion'), {
      target: { value: 'diwali' },
    });
    askGreetingCompose(ask('christmas', 'live-8'));
    again();
    await screen.findByDisplayValue('Wishing you a joyous 2027.');
    expect(await occasion()).toBe('christmas');
    expect(generated).toHaveBeenCalledTimes(1);
    expect(generated).toHaveBeenCalledWith(
      expect.objectContaining({ occasion: 'Christmas' })
    );
  });

  it('[CPL-054] keeps the greeting being worked on when another is asked for', async () => {
    askGreetingCompose(ask('diwali', 'live-3'));
    const { again } = open();
    await screen.findByDisplayValue('Wishing you a joyous 2027.');
    askGreetingCompose(ask('christmas', 'live-4'));
    again();
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(GREETING_COMPOSE_BUSY)
    );
    expect(await occasion()).toBe('diwali');
    expect(generated).toHaveBeenCalledTimes(1);
  });

  it('[CPL-054] a composer closed while composing does not keep that greeting for the next one', async () => {
    let finish: ((response: Response) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url === '/api/greetings/generate'
          ? new Promise<Response>((resolve) => {
              finish = resolve;
            })
          : Promise.resolve(new Response(JSON.stringify({ data: [] })))
      )
    );
    askGreetingCompose(ask('diwali', 'live-7'));
    open();
    await screen.findByText(GREETING_COMPOSING);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    finish?.(
      new Response(JSON.stringify({ data: { ...generated(), text: 'Late' } }))
    );
    await waitFor(() => expect(screen.queryByLabelText('Occasion')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'New Greeting' }));
    await occasion();
    expect(screen.queryByDisplayValue('Late')).toBeNull();
  });

  it('[CPL-054] clears the ask from the address when the composer closes', async () => {
    ask('new', 'live-5');
    open();
    await occasion();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(nav.replace).toHaveBeenCalledWith('/broadcasts?tab=greetings', {
        scroll: false,
      })
    );
  });

  it('[CPL-054] opens nothing for a view-only member', async () => {
    access.can = false;
    askGreetingCompose(ask('diwali', 'live-6'));
    open();
    await screen.findByText('No greetings yet');
    expect(screen.queryByLabelText('Occasion')).toBeNull();
    expect(generated).not.toHaveBeenCalled();
  });
});
