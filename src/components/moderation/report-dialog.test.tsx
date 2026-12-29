// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { REPORT_SHARED_NOTICE } from '@/lib/moderation/report-reasons';

import { ReportDialog } from './report-dialog';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const answer = (status: number, body: object) => {
  const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => Response.json(body, { status })
  );
  vi.stubGlobal('fetch', send);
  return send;
};

describe('[SAF-002] the report dialog', () => {
  it('says who sees the report, needs a reason and gives the reference back', async () => {
    const send = answer(201, { data: { reference: 'RPT-ABC234' } });
    const onClose = vi.fn();
    render(
      <ReportDialog
        title="Report this listing"
        endpoint="/api/public/content-reports"
        target={{ property_id: 'p1' }}
        askEmail
        onClose={onClose}
      />
    );
    expect(screen.getByText(REPORT_SHARED_NOTICE)).toBeTruthy();
    const button = screen.getByRole('button', { name: /send report/i });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Scam or false information'));
    fireEvent.click(button);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(JSON.parse(send.mock.calls[0][1].body as string)).toEqual({
      property_id: 'p1',
      reason: 'scam_or_false',
      details: '',
      email: '',
    });
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining('RPT-ABC234')
    );
  });

  it('stays open with the server’s reason when the report is refused', async () => {
    answer(404, { error: 'Listing not found' });
    const onClose = vi.fn();
    render(<ReportDialog title="Report" endpoint="/x" onClose={onClose} />);
    fireEvent.click(screen.getByLabelText('Something else'));
    fireEvent.click(screen.getByRole('button', { name: /send report/i }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Listing not found')
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});
