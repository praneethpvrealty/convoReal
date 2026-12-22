import { describe, expect, it } from 'vitest';
import {
  embeddedSignupLoginOptions,
  isFacebookOrigin,
  parseEmbeddedSignupMessage,
} from './embedded-signup-event';

const FB = 'https://www.facebook.com';

function message(event: string, data: Record<string, unknown>) {
  return JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data });
}

describe('[WAN-008] Embedded Signup messages', () => {
  it.each([
    ['https://www.facebook.com', true],
    ['https://web.facebook.com', true],
    ['https://facebook.com', true],
    ['http://www.facebook.com', false],
    ['https://evilfacebook.com', false],
    ['https://facebook.com.evil.example', false],
    ['https://evil.example/.facebook.com', false],
    ['https://www.facebook.com@evil.example', false],
    ['https://www.facebook.com:8443', false],
    ['https://www.convoreal.com', false],
    ['null', false],
  ])('treats the origin %s as Facebook: %s', (origin, expected) => {
    expect(isFacebookOrigin(origin)).toBe(expected);
  });

  it('ignores a well-formed message from any other origin', () => {
    const raw = message('FINISH', { phone_number_id: '111', waba_id: '222' });
    expect(parseEmbeddedSignupMessage('https://evil.example', raw)).toBeNull();
    expect(parseEmbeddedSignupMessage(FB, raw)).not.toBeNull();
  });

  it('ignores Facebook messages that are not about the sign-up', () => {
    expect(parseEmbeddedSignupMessage(FB, 'cb=f12345&origin=x')).toBeNull();
    expect(
      parseEmbeddedSignupMessage(FB, JSON.stringify({ type: 'OTHER' }))
    ).toBeNull();
    expect(parseEmbeddedSignupMessage(FB, null)).toBeNull();
  });

  it('reads the number, account and portfolio from a finished sign-up', () => {
    expect(
      parseEmbeddedSignupMessage(
        FB,
        message('FINISH', {
          phone_number_id: '111',
          waba_id: '222',
          business_id: '333',
          waba_ids: ['222', '444', 'not-an-id'],
        })
      )
    ).toEqual({
      kind: 'finished',
      phoneNumberId: '111',
      wabaId: '222',
      businessId: '333',
      additionalWabaIds: ['444'],
    });
  });

  it('accepts the payload as an object as well as a JSON string', () => {
    expect(
      parseEmbeddedSignupMessage(FB, {
        type: 'WA_EMBEDDED_SIGNUP',
        event: 'FINISH',
        data: { phone_number_id: '111', waba_id: '222' },
      })
    ).toMatchObject({ kind: 'finished', businessId: null });
  });

  it.each([
    [{ waba_id: '222' }],
    [{ phone_number_id: '111' }],
    [{ phone_number_id: '111/../9', waba_id: '222' }],
    [{ phone_number_id: 111, waba_id: '222' }],
  ])('reports a finished sign-up without usable ids as an error', (data) => {
    expect(
      parseEmbeddedSignupMessage(FB, message('FINISH', data))
    ).toMatchObject({ kind: 'error' });
  });

  it('reports an abandoned sign-up with the step it stopped at', () => {
    expect(
      parseEmbeddedSignupMessage(
        FB,
        message('CANCEL', { current_step: 'PHONE_NUMBER_SETUP' })
      )
    ).toEqual({ kind: 'cancelled', step: 'PHONE_NUMBER_SETUP' });
  });

  it('keeps Meta’s session id on an error so support can trace it', () => {
    expect(
      parseEmbeddedSignupMessage(
        FB,
        message('ERROR', {
          error_message: 'Something went wrong',
          error_code: 524126,
          session_id: 'sess-1',
          timestamp: '1700000000000',
        })
      )
    ).toEqual({
      kind: 'error',
      message: 'Something went wrong',
      code: 524126,
      sessionId: 'sess-1',
    });
  });

  it('does not treat a WhatsApp Business app onboarding as a new number', () => {
    expect(
      parseEmbeddedSignupMessage(
        FB,
        message('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', {
          phone_number_id: '111',
          waba_id: '222',
        })
      )
    ).toEqual({
      kind: 'unsupported',
      event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    });
  });

  it('asks Meta for an exchangeable code under the given configuration', () => {
    expect(embeddedSignupLoginOptions('cfg-1')).toEqual({
      config_id: 'cfg-1',
      response_type: 'code',
      override_default_response_type: true,
      extras: { setup: {}, featureType: '', sessionInfoVersion: '3' },
    });
  });
});
