import { describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/react-native';
import { sanitizeSentryEvent } from './sentry-sanitize';

describe('sanitizeSentryEvent', () => {
  it('removes mobile request and contact data', () => {
    const event = sanitizeSentryEvent({
      type: undefined,
      message: 'Crash for person@example.com +91 98765 43210',
      request: { url: 'convoreal://contact/private' },
      user: { id: 'opaque-id', email: 'person@example.com' },
      extra: { route: '/inbox', payload: { message: 'private' } },
    } as ErrorEvent);

    expect(event.request).toBeUndefined();
    expect(event.user).toEqual({ id: 'opaque-id' });
    expect(event.message).toBe('Crash for [email] [phone]');
    expect(event.extra).toEqual({ route: '/inbox' });
  });
});

describe('sanitizeSentryEvent trace ids', () => {
  const ids = {
    trace_id: '0af7651916cd43dd8448eb211c80319c',
    span_id: 'b7ad6b7169203331',
    parent_span_id: '1234567890123456',
  };
  const sanitizeContexts = (contexts: Record<string, unknown>) =>
    sanitizeSentryEvent({ type: undefined, contexts } as ErrorEvent).contexts;

  it('keeps the trace, span and parent span ids', () => {
    expect(sanitizeContexts({ trace: { ...ids } })).toEqual({ trace: ids });
  });

  it('still redacts everything else in contexts', () => {
    expect(
      sanitizeContexts({
        trace: {
          ...ids,
          description: 'call +91 98765 43210',
          data: { note: 'person@example.com', trace_id: ids.trace_id },
        },
        lead: {
          note: 'person@example.com or +91 98765 43210',
          email: 'person@example.com',
          trace_id: ids.trace_id,
          span_id: ids.span_id,
        },
      })
    ).toEqual({
      trace: {
        ...ids,
        description: 'call [phone]',
        data: { note: '[email]', trace_id: '[token]' },
      },
      lead: {
        note: '[email] or [phone]',
        trace_id: '[token]',
        span_id: 'b7ad6b[phone]',
      },
    });
  });

  it('redacts a value under an id key that is not an id', () => {
    expect(
      sanitizeContexts({
        trace: {
          trace_id: 'person@example.com',
          span_id: '+91 98765 43210',
          parent_span_id: ids.trace_id,
        },
      })
    ).toEqual({
      trace: {
        trace_id: '[email]',
        span_id: '[phone]',
        parent_span_id: '[token]',
      },
    });
  });

  it('leaves an event without a trace context alone', () => {
    expect(sanitizeContexts({ os: { name: 'Android' } })).toEqual({
      os: { name: 'Android' },
    });
    expect(
      sanitizeSentryEvent({ type: undefined } as ErrorEvent).contexts
    ).toBeUndefined();
  });
});
