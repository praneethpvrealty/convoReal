// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { Tabs } from '@/components/ui/tabs';
import { PropertySharedTab } from './property-shared-tab';

vi.mock('@/components/contacts/name-tag-badge', () => ({
  NameTagBadge: () => null,
}));

afterEach(cleanup);

function show(props: Partial<React.ComponentProps<typeof PropertySharedTab>>) {
  render(
    <Tabs value="shared">
      <PropertySharedTab
        contacts={[]}
        isLoading={false}
        isError={false}
        onRetry={() => {}}
        {...props}
      />
    </Tabs>
  );
}

describe('[PRP-105] PropertySharedTab', () => {
  it('shows each contact with their number, channel and link', () => {
    show({
      contacts: [
        {
          contactId: 'c-1',
          name: 'Asha',
          phone: '+919000000000',
          classification: 'Owner & Buyer',
          nameTag: null,
          firstChannel: 'whatsapp',
          firstSharedAt: '2026-12-04T15:16:23Z',
          sharedAt: '2026-12-04T15:16:51Z',
        },
      ],
    });
    expect(screen.getByText('Asha')).toBeTruthy();
    expect(screen.getByText('+919000000000')).toBeTruthy();
    expect(
      screen.getByText(/^Last shared .+ · First sent by WhatsApp$/)
    ).toBeTruthy();
    expect(
      screen.getByText('View contact').closest('a')?.getAttribute('href')
    ).toBe('/contacts?contactId=c-1');
  });

  it('says when nobody has it yet', () => {
    show({});
    expect(screen.getByText('Not shared with anyone yet')).toBeTruthy();
  });

  it('offers a retry when the list could not load', () => {
    const onRetry = vi.fn();
    show({ isError: true, onRetry });
    fireEvent.click(screen.getByText('Try again'));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
