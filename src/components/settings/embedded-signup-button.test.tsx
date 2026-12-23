// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  isOwner: true,
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ isOwner: mocks.isOwner }),
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));

import {
  EmbeddedSignupCard,
  connectedNumberLabel,
} from './embedded-signup-button';

type LoginCallback = (response: { authResponse?: { code?: string } }) => void;

const login = vi.fn<(cb: LoginCallback, options: unknown) => void>();
const init = vi.fn();

function fromFacebook(origin: string, event: string, data: unknown) {
  window.dispatchEvent(
    new MessageEvent('message', {
      origin,
      data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data }),
    })
  );
}

async function renderReady(onConnected = vi.fn()) {
  render(<EmbeddedSignupCard onConnected={onConnected} />);
  const w = window as unknown as { FB?: unknown; fbAsyncInit?: () => void };
  w.FB = { init, login };
  await act(async () => {
    w.fbAsyncInit?.();
  });
  const button = screen.getByRole('button', { name: 'Connect with Meta' });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  return { button, onConnected };
}

describe('[WAN-008] EmbeddedSignupCard', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mocks.isOwner = true;
    const settings = (
      window as unknown as {
        happyDOM: { settings: Record<string, boolean> };
      }
    ).happyDOM.settings;
    settings.disableJavaScriptFileLoading = true;
    settings.handleDisabledFileLoadingAsSuccess = true;
    Object.values(mocks.toast).forEach((fn) => fn.mockReset());
    login.mockReset();
    vi.stubEnv('NEXT_PUBLIC_WHATSAPP_ESU_APP_ID', '123456');
    vi.stubEnv('NEXT_PUBLIC_WHATSAPP_ESU_CONFIG_ID', 'cfg-1');
    fetchMock = vi.fn(async () =>
      Response.json({ success: true, saved: true, registered: true })
    );
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('renders nothing until both public ids are configured', () => {
    vi.stubEnv('NEXT_PUBLIC_WHATSAPP_ESU_CONFIG_ID', '');
    const { container } = render(<EmbeddedSignupCard onConnected={vi.fn()} />);
    expect(container.innerHTML).toBe('');
    expect(document.getElementById('facebook-jssdk')).toBeNull();
  });

  it('renders nothing for a member who is not the owner', () => {
    mocks.isOwner = false;
    const { container } = render(<EmbeddedSignupCard onConnected={vi.fn()} />);
    expect(container.innerHTML).toBe('');
  });

  it('counts a number as connected only when the saved official number is connected', () => {
    const connected = {
      integration_type: 'official_api',
      status: 'connected',
      phone_number_id: '5550001111',
      display_phone_number: '+91 90000 00000',
    };
    expect(connectedNumberLabel(connected)).toBe('+91 90000 00000');
    expect(
      connectedNumberLabel({ ...connected, display_phone_number: null })
    ).toBe('The current number');
    expect(connectedNumberLabel(null)).toBeNull();
    expect(connectedNumberLabel(undefined)).toBeNull();
    expect(
      connectedNumberLabel({ ...connected, status: 'disconnected' })
    ).toBeNull();
    expect(
      connectedNumberLabel({ ...connected, phone_number_id: null })
    ).toBeNull();
    expect(
      connectedNumberLabel({ ...connected, integration_type: 'sandbox' })
    ).toBeNull();
  });

  it('keeps Connect with Meta as the primary action in a workspace with no connected number', () => {
    render(<EmbeddedSignupCard onConnected={vi.fn()} liveNumber={null} />);
    expect(screen.getByText('Connect in one step')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Connect with Meta' });
    expect(button.className).toContain('bg-primary');
    expect(screen.queryByText('Add another number')).toBeNull();
  });

  it('offers a secondary Add another number action, and says it switches the live number, only once a number is connected', async () => {
    render(
      <EmbeddedSignupCard onConnected={vi.fn()} liveNumber="+91 90000 00000" />
    );
    expect(screen.queryByText('Connect in one step')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Connect with Meta' })
    ).toBeNull();
    const button = screen.getByRole('button', { name: 'Add another number' });
    expect(button.className).not.toContain('bg-primary');
    const copy = button.parentElement?.textContent ?? '';
    expect(copy).toContain("+91 90000 00000 is this workspace's live number");
    expect(copy).toContain('makes the new one live in its place');
    expect(copy).toContain('kept under Saved numbers');

    const w = window as unknown as { FB?: unknown; fbAsyncInit?: () => void };
    w.FB = { init, login };
    await act(async () => {
      w.fbAsyncInit?.();
    });
    await waitFor(() => expect(button).toHaveProperty('disabled', false));
    fireEvent.click(button);
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('posts the code with the ids Meta reported, whichever arrives first', async () => {
    const { button, onConnected } = await renderReady();
    fireEvent.click(button);
    expect(login).toHaveBeenCalledTimes(1);
    expect(login.mock.calls[0][1]).toMatchObject({
      config_id: 'cfg-1',
      response_type: 'code',
    });

    fromFacebook('https://www.facebook.com', 'FINISH', {
      phone_number_id: '111',
      waba_id: '222',
      business_id: '333',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => {
      login.mock.calls[0][0]({ authResponse: { code: 'signup-code' } });
    });

    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/whatsapp/embedded-signup/complete');
    expect(JSON.parse(String(init.body))).toEqual({
      code: 'signup-code',
      phone_number_id: '111',
      waba_id: '222',
      business_id: '333',
      waba_ids: [],
    });
    expect(mocks.toast.success).toHaveBeenCalledTimes(1);
  });

  it('ignores a finished message that does not come from Facebook', async () => {
    const { button, onConnected } = await renderReady();
    fireEvent.click(button);
    fromFacebook('https://evil.example', 'FINISH', {
      phone_number_id: '999',
      waba_id: '999',
    });
    await act(async () => {
      login.mock.calls[0][0]({ authResponse: { code: 'signup-code' } });
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('sends nothing when the owner abandons the sign-up', async () => {
    const { button, onConnected } = await renderReady();
    fireEvent.click(button);
    await act(async () => {
      fromFacebook('https://www.facebook.com', 'CANCEL', {
        current_step: 'PHONE_NUMBER_SETUP',
      });
      login.mock.calls[0][0]({});
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onConnected).not.toHaveBeenCalled();
    expect(mocks.toast.info).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(button).toHaveProperty('disabled', false));
  });

  it('says the number was saved but is not live when Meta did not activate it', async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        success: false,
        saved: true,
        registered: false,
        registration_error: 'Number is registered to another app',
      })
    );
    const { button, onConnected } = await renderReady();
    fireEvent.click(button);
    await act(async () => {
      login.mock.calls[0][0]({ authResponse: { code: 'signup-code' } });
      fromFacebook('https://web.facebook.com', 'FINISH', {
        phone_number_id: '111',
        waba_id: '222',
      });
    });
    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    expect(mocks.toast.warning.mock.calls[0][0]).toContain(
      'Number is registered to another app'
    );
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });
});
