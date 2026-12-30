// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  cleanup,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Step4ScheduleSend } from './step4-schedule-send';

const fetchMock = vi.fn();
const warningsMock = vi.fn();
const NO_WARNINGS = { limited: 0, missedLast: 0, alreadySent: null };

function warningsResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), { status: 200 });
}

function countResponse(count: number) {
  return new Response(JSON.stringify({ data: { count } }), { status: 200 });
}

function failedResponse() {
  return new Response(JSON.stringify({ error: 'Failed to count' }), {
    status: 500,
  });
}

function renderStep(onSend = vi.fn(), onSkipLimitedChange = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Step4ScheduleSend
        name="Summer"
        onNameChange={() => {}}
        message="Summer site visits open this weekend."
        optedInOnly={false}
        onOptedInOnlyChange={() => {}}
        optedInCount={null}
        skipLimited
        onSkipLimitedChange={onSkipLimitedChange}
        audience={{ type: 'all' }}
        onSend={onSend}
        onBack={() => {}}
        isProcessing={false}
        progress={0}
      />
    </QueryClientProvider>
  );
  return onSend;
}

async function openConfirm() {
  const open = screen.getByRole<HTMLButtonElement>('button', {
    name: /Send Broadcast/,
  });
  await waitFor(() => expect(open.disabled).toBe(false));
  fireEvent.click(open);
}

beforeEach(() => {
  fetchMock.mockReset();
  warningsMock
    .mockReset()
    .mockImplementation(async () => warningsResponse(NO_WARNINGS));
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    url.endsWith('/audience-warnings')
      ? warningsMock(url, init)
      : fetchMock(url, init)
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Step4ScheduleSend confirm dialog', () => {
  it('sends to the freshly recounted audience', async () => {
    fetchMock
      .mockResolvedValueOnce(countResponse(5))
      .mockResolvedValueOnce(countResponse(7));
    const onSend = renderStep();

    await screen.findByText('5');
    await openConfirm();

    const send = await screen.findByRole('button', {
      name: 'Send to 7 contacts',
    });
    fireEvent.click(send);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('keeps sending disabled when the recount fails, until a retry succeeds', async () => {
    fetchMock
      .mockResolvedValueOnce(countResponse(5))
      .mockResolvedValueOnce(failedResponse())
      .mockResolvedValueOnce(countResponse(6));
    const onSend = renderStep();

    await screen.findByText('5');
    await openConfirm();

    await screen.findByRole('alert');
    expect(
      screen.queryByRole('button', { name: /Send to 5 contacts/ })
    ).toBeNull();
    expect(screen.getByText('…')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Retry count/ }));
    const send = await screen.findByRole('button', {
      name: 'Send to 6 contacts',
    });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    fireEvent.click(send);
    expect(onSend).toHaveBeenCalledTimes(1);
  });
});

describe('Step4ScheduleSend warnings', () => {
  it('[BRC-005] says who may not get it and offers to leave limited people out', async () => {
    fetchMock.mockImplementation(async () => countResponse(14));
    warningsMock.mockImplementation(async () =>
      warningsResponse({
        limited: 9,
        missedLast: 2,
        alreadySent: { about: 'Meridian Park', people: 3, arrived: 1 },
      })
    );
    const onSkip = vi.fn();
    renderStep(vi.fn(), onSkip);

    const box = await screen.findByRole<HTMLInputElement>('checkbox', {
      name: 'Leave out 9 people under WhatsApp’s marketing limit',
    });
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(onSkip).toHaveBeenCalledWith(false);
    expect(
      screen.getByText(/2 people did not get the last broadcast/)
    ).toBeTruthy();
    expect(
      screen.getByText(
        /3 people here were already sent a broadcast mentioning “Meridian Park” \(1 went through\)/
      )
    ).toBeTruthy();
    expect(JSON.parse(warningsMock.mock.calls[0][1].body)).toEqual({
      audience: { type: 'all' },
      optedInOnly: false,
      message: 'Summer site visits open this weekend.',
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).skipLimited).toBe(true);
  });

  it('[BRC-005] waits for the check before sending', async () => {
    fetchMock.mockImplementation(async () => countResponse(14));
    warningsMock.mockImplementation(() => new Promise(() => {}));
    renderStep();
    await screen.findByText('14');
    expect(screen.getByText(/Checking who may not get this/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: /Send Broadcast/ })
        .disabled
    ).toBe(true);
  });

  it('[BRC-005] still sends when the check fails', async () => {
    fetchMock.mockImplementation(async () => countResponse(14));
    warningsMock.mockImplementation(async () => failedResponse());
    const onSend = renderStep();
    await screen.findByText(
      /Could not check who may not get this/,
      {},
      { timeout: 4000 }
    );
    await openConfirm();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Send to 14 contacts' })
    );
    expect(onSend).toHaveBeenCalledTimes(1);
  });
});
