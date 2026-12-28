// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ accountId: 'acc-1', isOwner: true }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { WhatsAppSetupWizard } from './whatsapp-setup-wizard';

const FALSE_REASSURANCE =
  /stay backed up|chats .{0,20}(are )?not deleted|keep using the app/i;

function text() {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ');
}

describe('[WAN-009] moving a number that is already on WhatsApp', () => {
  afterEach(cleanup);

  it('warns in the guided setup that deleting the account erases its chats', () => {
    render(<WhatsAppSetupWizard />);
    fireEvent.click(screen.getByText('Walk me through it'));
    fireEvent.click(screen.getByText(/Done — next step/));
    fireEvent.click(screen.getByText(/Done — next step/));

    expect(screen.getByText(/Add and verify your number/)).toBeTruthy();
    expect(text()).toContain('permanently erases its chats');
    expect(text()).toContain('Use a new SIM or an unused number if you can.');
    expect(text()).not.toMatch(FALSE_REASSURANCE);
  });

  it('warns in the Do it for me form once the number is said to be in use', () => {
    render(<WhatsAppSetupWizard />);
    fireEvent.click(screen.getByText('Do it for me'));
    expect(text()).not.toContain('permanently erases its chats');

    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));

    expect(text()).toContain('We suggest a new number');
    expect(text()).toContain('permanently erases its chats');
    expect(text()).not.toMatch(FALSE_REASSURANCE);
  });
});
