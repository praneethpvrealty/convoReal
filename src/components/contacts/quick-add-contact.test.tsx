// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render as baseRender,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';

const existingRow = {
  id: 'c-old',
  name: 'Vijay',
  phone: '+919900277111',
  email: null,
  name_tag: null,
  classification: 'Buyer',
};

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) => ({
      select: () => ({
        maybeSingle: async () => ({
          data: table === 'showcase_settings' ? null : existingRow,
        }),
        eq: () => ({
          maybeSingle: async () => ({ data: existingRow }),
        }),
      }),
    }),
  }),
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { QuickAddContact } from '@/components/contacts/quick-add-contact';
import { SearchableContactSelect } from '@/components/ui/searchable-contact-select';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function render(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return baseRender(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>
  );
}

function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function addContact() {
  const button = screen.getByRole('button', { name: 'Add contact' });
  await waitFor(() =>
    expect((button as HTMLButtonElement).disabled).toBe(false)
  );
  fireEvent.click(button);
}

describe('[CTM-023] QuickAddContact', () => {
  it('[CTM-023] opens and closes the new contact section from its heading', () => {
    render(<QuickAddContact query="Vijay" onCreated={vi.fn()} />);
    const heading = screen.getByRole('button', { name: /as a new contact/ });
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(heading);
    const close = screen.getByRole('button', { name: 'Close new contact' });
    expect(close.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(close);
    expect(screen.queryByLabelText('New contact name')).toBeNull();
  });

  it('creates the contact through POST /api/contacts and hands it back', async () => {
    const fetchMock = stubFetch(201, { id: 'c-new' });
    const onCreated = vi.fn();
    render(<QuickAddContact query="Vikram" onCreated={onCreated} />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Add “Vikram” as a new contact' })
    );
    expect(
      (screen.getByLabelText('New contact name') as HTMLInputElement).value
    ).toBe('Vikram');
    fireEvent.change(screen.getByLabelText('New contact phone'), {
      target: { value: '99002 77111' },
    });
    await addContact();

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('/api/contacts');
    expect(JSON.parse(String(init.body))).toMatchObject({
      name: 'Vikram',
      phone: '+919900277111',
      classification: 'Buyer',
    });
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'c-new', phone: '+919900277111' })
    );
  });

  it('refuses a missing number without calling the server', async () => {
    const fetchMock = stubFetch(201, { id: 'c-new' });
    render(<QuickAddContact query="Vikram" onCreated={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /as a new contact/ }));
    await addContact();
    expect(screen.getByRole('alert').textContent).toBe(
      'Add a phone number or an email'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('selects the saved contact when the number already exists', async () => {
    stubFetch(409, {
      error: 'Vijay is already saved with this number.',
      code: 'DUPLICATE_PHONE',
      data: { id: 'c-old' },
    });
    const onCreated = vi.fn();
    render(<QuickAddContact query="9900277111" onCreated={onCreated} />);
    fireEvent.click(screen.getByRole('button', { name: /as a new contact/ }));
    fireEvent.change(screen.getByLabelText('New contact name'), {
      target: { value: 'Vijay again' },
    });
    await addContact();
    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'c-old', name: 'Vijay' })
      )
    );
  });

  it('selects a contact added from the contact dropdown', async () => {
    stubFetch(201, { id: 'c-new' });
    const onChange = vi.fn();
    render(
      <SearchableContactSelect contacts={[]} value={null} onChange={onChange} />
    );
    fireEvent.click(screen.getByRole('button', { name: /Select contact/ }));
    fireEvent.change(
      await screen.findByPlaceholderText('Search contacts by name or phone...'),
      { target: { value: 'Vikram' } }
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Add “Vikram” as a new contact' })
    );
    fireEvent.change(screen.getByLabelText('New contact phone'), {
      target: { value: '9900277111' },
    });
    await addContact();
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('c-new'));
  });

  it('requires an email when the picker is choosing email recipients', async () => {
    const fetchMock = stubFetch(201, { id: 'c-new' });
    render(<QuickAddContact withEmail query="Vikram" onCreated={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /as a new contact/ }));
    fireEvent.change(screen.getByLabelText('New contact phone'), {
      target: { value: '9900277111' },
    });
    await addContact();
    expect(screen.getByRole('alert').textContent).toBe(
      'Enter an email address'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
