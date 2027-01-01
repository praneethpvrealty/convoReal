// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

import MarketplaceTab from './marketplace-tab';

const saved = {
  id: 'item-1',
  source_type: 'flow',
  source_id: 'flow-1',
  name: 'Welcome',
  description: null,
  icon: null,
  trigger_type: 'keyword',
  published: true,
  price_cents: 49900,
  currency: 'INR',
  created_at: '2026-12-27T00:00:00Z',
};

let catalog: Array<Record<string, unknown>>;
let writes: Array<{ url: string; body: Record<string, unknown> }>;

beforeEach(() => {
  catalog = [];
  writes = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method) {
      writes.push({ url, body: JSON.parse(String(init.body)) });
      catalog = [
        {
          ...saved,
          node_count: 4,
          stats: { provisioned: 3, purchased: 0, enabled: 1 },
        },
      ];
      return Response.json({ item: saved });
    }
    return Response.json({
      items: catalog,
      templateSources: [
        {
          source_type: 'template',
          source_id: 'welcome_menu',
          name: 'Welcome',
          description: '',
          node_count: 4,
        },
      ],
    });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function submitWithPrice(price: string) {
  render(<MarketplaceTab />);
  fireEvent.click(await screen.findByText('Publish first item'));
  fireEvent.click(await screen.findByText('Existing flow'));
  fireEvent.change(
    screen.getByPlaceholderText('00000000-0000-0000-0000-000000000000'),
    { target: { value: 'flow-1' } }
  );
  const field = screen.getByRole('spinbutton');
  fireEvent.change(field, { target: { value: price } });
  fireEvent.submit(field.closest('form')!);
}

describe('[MKT-002] admin marketplace screen', () => {
  it('shows the new item with its price and copies after publishing', async () => {
    await submitWithPrice('49900');

    expect(await screen.findByText('499.00 INR')).toBeTruthy();
    expect(screen.getByText('1 / 4')).toBeTruthy();
    expect(writes).toEqual([
      expect.objectContaining({
        body: expect.objectContaining({ price_cents: 49900, published: true }),
      }),
    ]);
    expect(toasts.success).toHaveBeenCalledWith(
      'Item published to all accounts.'
    );
  });

  it('keeps showing the list after refreshing an item', async () => {
    catalog = [
      {
        ...saved,
        node_count: 4,
        stats: { provisioned: 3, purchased: 0, enabled: 1 },
      },
    ];
    vi.stubGlobal('confirm', () => true);
    render(<MarketplaceTab />);
    fireEvent.click(await screen.findByText('Refresh'));

    await waitFor(() =>
      expect(toasts.success).toHaveBeenCalledWith('Snapshot refreshed.')
    );
    expect(screen.getByText('1 / 4')).toBeTruthy();
  });

  it('asks for a price again when the field is left blank', async () => {
    await submitWithPrice('');

    await waitFor(() => expect(toasts.error).toHaveBeenCalled());
    expect(writes).toEqual([]);
  });

  it('[BIL-014] says GST comes on top of the price typed', async () => {
    render(<MarketplaceTab />);
    fireEvent.click(await screen.findByText('Publish first item'));
    fireEvent.click(await screen.findByText('Existing flow'));
    expect(
      screen.getByText('Before GST. 18% is added to a price in INR.')
    ).toBeTruthy();
  });

  it('[MKT-005] offers no price for a built-in template', async () => {
    render(<MarketplaceTab />);
    fireEvent.click(await screen.findByText('Publish first item'));
    fireEvent.change(await screen.findByDisplayValue('Select a template'), {
      target: { value: 'welcome_menu' },
    });
    const field = screen.getByRole('spinbutton') as HTMLInputElement;

    expect(field.disabled).toBe(true);
    expect(field.value).toBe('0');
    fireEvent.submit(field.closest('form')!);
    await waitFor(() =>
      expect(writes).toEqual([
        expect.objectContaining({
          body: expect.objectContaining({
            source_type: 'template',
            price_cents: 0,
          }),
        }),
      ])
    );
  });

  it('does not make an item free when the price prompt is cleared', async () => {
    catalog = [
      {
        ...saved,
        node_count: 4,
        stats: { provisioned: 3, purchased: 0, enabled: 1 },
      },
    ];
    vi.stubGlobal('prompt', () => '');
    render(<MarketplaceTab />);
    fireEvent.click(await screen.findByText('Price', { selector: 'button' }));

    await waitFor(() => expect(toasts.error).toHaveBeenCalled());
    expect(writes).toEqual([]);
  });
});
