// @vitest-environment happy-dom
// @vitest-environment-options { "settings": { "disableIframePageLoading": true, "disableJavaScriptFileLoading": true, "disableCSSFileLoading": true } }

import { useEffect } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  cleanup,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import type { Property, ShowcaseSettings } from '@/types';

const fetchMock = vi.fn();
const probe = vi.hoisted(() => ({ signedOut: true }));

vi.mock('@/lib/pulse/tracker', () => ({
  createShowcaseTracker: () => ({ track: vi.fn(), flush: vi.fn() }),
}));
vi.mock('@/components/showcase/ask-property-chat', () => ({
  AskPropertyChat: () => null,
}));
vi.mock('@/components/showcase/showcase-lead-bot', () => ({
  ShowcaseLeadBot: () => null,
}));
vi.mock('@/components/showcase/similar-properties', () => ({
  SimilarProperties: () => null,
}));
vi.mock('@/components/showcase/add-to-inventory', () => ({
  AddToInventory: () => null,
  useShowcaseImportViewers: (
    _ids: string[],
    _signedOut: boolean,
    onSignedOut: () => void
  ) => {
    useEffect(() => {
      if (probe.signedOut) onSignedOut();
    }, [onSignedOut]);
    return { offersImport: false };
  },
}));

import { ShowcaseView } from './showcase-view';

function makeProperty(id: string, title: string, code: string): Property {
  return {
    id,
    account_id: 'acct-1',
    title,
    price: 95000000,
    location: 'JP Nagar, Bengaluru',
    sublocality: 'JP Nagar',
    city: 'Bengaluru',
    type: 'Residential Land/ Plot',
    status: 'Available',
    listing_type: 'Sale',
    is_published: true,
    features: [],
    images: [`property-images/acct-1/${id}.jpg`],
    property_code: code,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  } as unknown as Property;
}

const first = makeProperty('prop-1', 'Plot in JP Nagar 3rd Phase', 'PROP-1');
const second = makeProperty('prop-2', 'Plot in Jayanagar East', 'PROP-2');

function renderShowcase(
  props: Partial<React.ComponentProps<typeof ShowcaseView>> = {},
  gate = true
) {
  render(
    <ShowcaseView
      properties={[first, second]}
      settings={
        {
          id: 's1',
          account_id: 'acct-1',
          contact_phone: '+919900277111',
          visitor_gate_enabled: gate,
        } as unknown as ShowcaseSettings
      }
      accountId="acct-1"
      initialPropertyId={first.id}
      disableSavedState
      {...props}
    />
  );
}

function inquiries() {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).includes('/api/public/inquiry'))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
}

const gate = () => document.querySelector('[data-visitor-gate]');
const detail = () => document.querySelector('[data-showcase-detail-actions]');

beforeEach(() => {
  probe.signedOut = true;
  fetchMock.mockReset();
  fetchMock.mockImplementation(() =>
    Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ success: true, data: [], ratings: {} }),
    })
  );
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('[PRP-095] viewing gate on the public showcase', () => {
  it('asks an organic visitor for details on the first listing they open and files the lead before opening it', async () => {
    renderShowcase({ initialPropertyId: second.id });
    await waitFor(() => expect(gate()).not.toBeNull());
    expect(detail()).toBeNull();

    const form = within(gate() as HTMLElement);
    expect(
      form.getByRole('link', { name: /sign up to share listings/i })
    ).toBeTruthy();
    fireEvent.change(form.getByLabelText('Your name'), {
      target: { value: 'Asha Rao' },
    });
    fireEvent.change(form.getByLabelText('WhatsApp number'), {
      target: { value: '98450' },
    });
    fireEvent.click(form.getByRole('button', { name: /continue viewing/i }));
    expect(inquiries()).toHaveLength(0);

    fireEvent.change(form.getByLabelText('WhatsApp number'), {
      target: { value: '9845012345' },
    });
    fireEvent.click(form.getByRole('button', { name: /continue viewing/i }));
    await waitFor(() => expect(inquiries()).toHaveLength(1));
    expect(inquiries()[0]).toMatchObject({
      name: 'Asha Rao',
      phone: '9845012345',
      propertyId: second.id,
      accountId: 'acct-1',
    });
    expect(inquiries()[0].sessionKey).toBeTruthy();
    expect(inquiries()[0].message).toMatch(/search or a direct visit/i);
    await waitFor(() => expect(gate()).toBeNull());
    expect(detail()).not.toBeNull();
  });

  it('does not ask a visitor who came on a shared link during that visit, and asks when the same browser returns later without one', async () => {
    localStorage.setItem(
      'showcase_gate_views:acct-1',
      JSON.stringify([first.id])
    );
    renderShowcase({ initialPropertyId: second.id, shareId: 'share-1' });
    await waitFor(() => expect(detail()).not.toBeNull());
    expect(gate()).toBeNull();

    cleanup();
    renderShowcase({ initialPropertyId: second.id });
    await waitFor(() => expect(detail()).not.toBeNull());
    expect(gate()).toBeNull();

    for (const stale of [String(Date.now() - 31 * 60 * 1000), '1']) {
      cleanup();
      localStorage.setItem('showcase_shared_arrival:acct-1', stale);
      renderShowcase({ initialPropertyId: second.id });
      await waitFor(() => expect(gate()).not.toBeNull());
      expect(detail()).toBeNull();
      expect(localStorage.getItem('showcase_shared_arrival:acct-1')).toBe(
        stale
      );
    }

    cleanup();
    renderShowcase({ initialPropertyId: second.id, shareId: 'share-1' });
    await waitFor(() => expect(detail()).not.toBeNull());
    expect(gate()).toBeNull();
  });

  it('stays out of the way when the workspace has not turned it on, and for a visitor it already knows', async () => {
    localStorage.setItem(
      'showcase_gate_views:acct-1',
      JSON.stringify([first.id])
    );
    renderShowcase({ initialPropertyId: second.id }, false);
    await waitFor(() => expect(detail()).not.toBeNull());
    expect(gate()).toBeNull();

    cleanup();
    localStorage.setItem('visitor_name', 'Asha Rao');
    localStorage.setItem('visitor_phone', '9845012345');
    renderShowcase({ initialPropertyId: second.id });
    await waitFor(() => expect(detail()).not.toBeNull());
    expect(gate()).toBeNull();
  });

  it('waits for a confirmed signed-out answer, and keeps one workspace\u2019s shared arrivals out of another\u2019s', async () => {
    localStorage.setItem(
      'showcase_gate_views:acct-1',
      JSON.stringify([first.id])
    );
    probe.signedOut = false;
    renderShowcase({ initialPropertyId: second.id });
    await waitFor(() => expect(detail()).not.toBeNull());
    expect(gate()).toBeNull();

    cleanup();
    probe.signedOut = true;
    localStorage.clear();
    localStorage.setItem('showcase_shared_arrival:acct-2', String(Date.now()));
    renderShowcase({ initialPropertyId: first.id });
    await waitFor(() => expect(gate()).not.toBeNull());
    expect(detail()).toBeNull();

    cleanup();
    localStorage.setItem('showcase_shared_arrival:acct-1', String(Date.now()));
    renderShowcase({ initialPropertyId: first.id });
    await waitFor(() => expect(detail()).not.toBeNull());
    expect(gate()).toBeNull();
  });

  it('gates a listing whose agent the page inferred, and not one opened through an agent\u2019s own link', async () => {
    localStorage.setItem(
      'showcase_gate_views:acct-1',
      JSON.stringify([first.id])
    );
    renderShowcase({
      initialPropertyId: second.id,
      referrerContactId: 'agent-contact',
    });
    await waitFor(() => expect(gate()).not.toBeNull());

    cleanup();
    renderShowcase({
      initialPropertyId: second.id,
      referrerContactId: 'agent-contact',
      referredByLink: true,
    });
    await waitFor(() => expect(detail()).not.toBeNull());
    expect(gate()).toBeNull();
  });
});

describe('[PRP-095] share gate on the public showcase', () => {
  const shareMock = vi.fn(() => Promise.resolve());
  const shareGate = () => document.querySelector('[data-share-gate]');
  const tapShare = () =>
    fireEvent.click(
      screen.getByRole('button', { name: 'Share this property' })
    );

  beforeEach(() => {
    shareMock.mockClear();
    vi.stubGlobal('navigator', { ...navigator, share: shareMock });
  });

  it('asks an organic visitor who taps Share on a listing card to sign up as an agent, or to add their details before forwarding as a buyer', async () => {
    renderShowcase({ initialPropertyId: undefined });
    fireEvent.click((await screen.findAllByTitle('Share Listing'))[0]);
    await waitFor(() => expect(shareGate()).not.toBeNull());
    expect(shareMock).not.toHaveBeenCalled();

    const dialog = within(shareGate() as HTMLElement);
    expect(
      dialog
        .getByRole('link', { name: /sign up to share listings/i })
        .getAttribute('href')
    ).toMatch(/\/signup$/);
    fireEvent.click(dialog.getByRole('button', { name: /save and continue/i }));
    expect(inquiries()).toHaveLength(0);
    expect(shareMock).not.toHaveBeenCalled();

    fireEvent.change(dialog.getByLabelText('Your name'), {
      target: { value: 'Asha Rao' },
    });
    fireEvent.change(dialog.getByLabelText('WhatsApp number'), {
      target: { value: '9845012345' },
    });
    fireEvent.click(dialog.getByRole('button', { name: /save and continue/i }));
    await waitFor(() => expect(inquiries()).toHaveLength(1));
    expect(inquiries()[0]).toMatchObject({
      name: 'Asha Rao',
      propertyId: first.id,
    });
    expect(inquiries()[0].message).toMatch(/shared this listing/i);
    expect(shareMock).not.toHaveBeenCalled();

    fireEvent.click(
      await dialog.findByRole('button', {
        name: /share with family or a friend/i,
      })
    );
    await waitFor(() => expect(shareMock).toHaveBeenCalledTimes(1));
    expect(shareGate()).toBeNull();
  });

  it('still asks a known buyer, without a form, and shares straight away for a shared-link visitor or a workspace with the gate off', async () => {
    localStorage.setItem('visitor_name', 'Asha Rao');
    localStorage.setItem('visitor_phone', '9845012345');
    renderShowcase();
    await waitFor(() => expect(detail()).not.toBeNull());
    tapShare();
    await waitFor(() => expect(shareGate()).not.toBeNull());
    const dialog = within(shareGate() as HTMLElement);
    expect(dialog.queryByLabelText('Your name')).toBeNull();
    fireEvent.click(
      dialog.getByRole('button', { name: /share with family or a friend/i })
    );
    await waitFor(() => expect(shareMock).toHaveBeenCalledTimes(1));
    expect(inquiries()).toHaveLength(0);

    cleanup();
    localStorage.clear();
    renderShowcase({ shareId: 'share-1' });
    await waitFor(() => expect(detail()).not.toBeNull());
    tapShare();
    await waitFor(() => expect(shareMock).toHaveBeenCalledTimes(2));
    expect(shareGate()).toBeNull();

    cleanup();
    localStorage.clear();
    renderShowcase({}, false);
    await waitFor(() => expect(detail()).not.toBeNull());
    tapShare();
    await waitFor(() => expect(shareMock).toHaveBeenCalledTimes(3));
    expect(shareGate()).toBeNull();
  });
});
