// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ShowcaseShortlist } from './showcase-shortlist';
import { useShowcaseShortlist } from '@/hooks/useShowcaseShortlist';
import { readShortlistIds } from '@/lib/showcase/shortlist';
import type { Property } from '@/types';

const properties = [
  { id: 'one', title: 'First home' },
  { id: 'two', title: 'Second home' },
] as Property[];
function Harness({ accountId = 'account' }: { accountId?: string }) {
  const shortlist = useShowcaseShortlist(accountId, properties);
  return (
    <>
      {properties.map((p) => (
        <button
          key={p.id}
          aria-pressed={shortlist.ids.includes(p.id)}
          onClick={() => shortlist.toggle(p.id)}
        >
          {p.title}
        </button>
      ))}
      <ShowcaseShortlist
        properties={shortlist.selected}
        accountId={accountId}
        name=""
        phone=""
        email=""
        onRemove={shortlist.toggle}
        onClear={shortlist.clear}
      />
    </>
  );
}
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('persists selections per showcase and removes stale stored properties', () => {
  localStorage.setItem(
    'showcase_shortlist:account',
    JSON.stringify(['one', 'gone', 'one'])
  );
  const view = render(<Harness />);
  expect(
    screen
      .getByRole('button', { name: 'First home' })
      .getAttribute('aria-pressed')
  ).toBe('true');
  view.rerender(<Harness accountId="other" />);
  expect(screen.queryByText('1 shortlisted')).toBeNull();
  view.rerender(<Harness />);
  expect(screen.getByText('1 shortlisted')).toBeTruthy();
  expect(readShortlistIds('{broken', ['one'])).toEqual([]);
});

it('[PRP-004] clears every selected property from the shortlist bar and storage', () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'First home' }));
  fireEvent.click(screen.getByRole('button', { name: 'Second home' }));
  fireEvent.click(
    screen.getByRole('button', {
      name: 'Clear all 2 shortlisted properties',
    })
  );
  expect(screen.queryByText('2 shortlisted')).toBeNull();
  expect(localStorage.getItem('showcase_shortlist:account')).toBe('[]');
  expect(
    screen
      .getByRole('button', { name: 'First home' })
      .getAttribute('aria-pressed')
  ).toBe('false');
  expect(
    screen
      .getByRole('button', { name: 'Second home' })
      .getAttribute('aria-pressed')
  ).toBe('false');
});

it('[PRP-004] clears every selected property from the shortlist review', () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'First home' }));
  fireEvent.click(screen.getByRole('button', { name: 'Second home' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Enquire about selected' })
  );
  fireEvent.click(
    screen.getByRole('button', {
      name: 'Clear all 2 shortlisted properties',
    })
  );
  expect(screen.queryByText('Your shortlist')).toBeNull();
  expect(localStorage.getItem('showcase_shortlist:account')).toBe('[]');
});

it('sends a single request for the selection and clears only after success', async () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'First home' }));
  fireEvent.click(screen.getByRole('button', { name: 'Second home' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Enquire about selected' })
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Your name' }), {
    target: { value: 'Buyer' },
  });
  fireEvent.change(screen.getByLabelText('Mobile number'), {
    target: { value: '9900277111' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Send enquiry for 2 properties' })
  );
  await screen.findByText('Enquiry sent');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(
    JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string)
  ).toMatchObject({
    propertyIds: ['one', 'two'],
    name: 'Buyer',
    accountId: 'account',
  });
  expect(localStorage.getItem('showcase_shortlist:account')).toBe('[]');
});

it('retains the selection on failure and lets visitors remove properties before retry', async () => {
  vi.mocked(fetch).mockResolvedValue({
    ok: false,
    json: async () => ({ error: 'Please try again' }),
  } as Response);
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'First home' }));
  fireEvent.click(screen.getByRole('button', { name: 'Second home' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Enquire about selected' })
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Remove Second home from shortlist' })
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Your name' }), {
    target: { value: 'Buyer' },
  });
  fireEvent.change(screen.getByLabelText('Mobile number'), {
    target: { value: '9900277111' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Send enquiry for 1 property' })
  );
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe('Please try again')
  );
  expect(localStorage.getItem('showcase_shortlist:account')).toBe('["one"]');
  expect(
    screen.getByRole('textbox', { name: 'Your name' }).getAttribute('value')
  ).not.toBe('');
});

it('keeps shortlisting usable when browser storage is blocked', () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('Blocked', 'SecurityError');
  });
  render(<Harness accountId="blocked-storage" />);
  fireEvent.click(screen.getByRole('button', { name: 'First home' }));
  fireEvent.click(screen.getByRole('button', { name: 'Second home' }));
  expect(screen.getByText('2 shortlisted')).toBeTruthy();
});

it('[PRP-059] offers to send the shortlist to the agency on WhatsApp with every listing code', () => {
  const onWhatsApp = vi.fn();
  render(
    <ShowcaseShortlist
      properties={
        [
          { id: 'one', title: 'First home', property_code: 'CR-1' },
          { id: 'two', title: 'Second home', property_code: 'CR-2' },
        ] as Property[]
      }
      accountId="account"
      name=""
      phone=""
      email=""
      onRemove={() => {}}
      onClear={() => {}}
      whatsappPhone="+91 98450 12345"
      onWhatsApp={onWhatsApp}
    />
  );
  const link = screen.getByRole('link', {
    name: /send on whatsapp/i,
  }) as HTMLAnchorElement;
  expect(link.href).toMatch(/^https:\/\/wa\.me\/919845012345\?text=/);
  const text = decodeURIComponent(link.href);
  expect(text).toContain('CR-1');
  expect(text).toContain('CR-2');
  const stop = (event: Event) => event.preventDefault();
  document.addEventListener('click', stop);
  fireEvent.click(link);
  document.removeEventListener('click', stop);
  expect(onWhatsApp).toHaveBeenCalledWith(['one', 'two']);
});

it('[PRP-059] hides the WhatsApp option when the showcase has no number', () => {
  render(
    <ShowcaseShortlist
      properties={[{ id: 'one', title: 'First home' }] as Property[]}
      accountId="account"
      name=""
      phone=""
      email=""
      onRemove={() => {}}
      onClear={() => {}}
    />
  );
  expect(screen.queryByRole('link', { name: /send on whatsapp/i })).toBeNull();
});

it('[PRP-059] empties a sent shortlist through onSent, not the tracked clear', async () => {
  const onClear = vi.fn();
  const onSent = vi.fn();
  render(
    <ShowcaseShortlist
      properties={[{ id: 'one', title: 'First home' }] as Property[]}
      accountId="account"
      name="Asha"
      phone="9845012345"
      email=""
      onRemove={() => {}}
      onClear={onClear}
      onSent={onSent}
    />
  );
  fireEvent.click(
    screen.getByRole('button', { name: /enquire about selected/i })
  );
  fireEvent.click(
    screen.getByRole('button', { name: /send enquiry for 1 property/i })
  );
  await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
  expect(onClear).not.toHaveBeenCalled();
});
