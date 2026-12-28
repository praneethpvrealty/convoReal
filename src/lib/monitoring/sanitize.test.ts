import { describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/nextjs';
import { sanitizeSentryEvent, sentryDataCollection } from './sanitize';

describe('sanitizeSentryEvent', () => {
  it('removes request, identity, and message secrets', () => {
    const event = sanitizeSentryEvent({
      type: undefined,
      message: 'Failed for person@example.com at +91 98765 43210',
      request: {
        url: 'https://www.convoreal.com/inbox?contact=private#message',
        headers: { authorization: 'Bearer secret' },
        data: { message: 'private' },
        query_string: 'contact=private',
        cookies: { session: 'secret' },
      },
      user: {
        id: 'opaque-user-id',
        email: 'person@example.com',
        ip_address: '127.0.0.1',
      },
      extra: {
        operation: 'webhook',
        payload: { message: 'hello' },
        nested: { authorization: 'secret', safeCount: 3 },
      },
    } as ErrorEvent);

    expect(event.request).toEqual({
      url: 'https://www.convoreal.com/inbox',
    });
    expect(event.user).toEqual({ id: 'opaque-user-id' });
    expect(event.message).toBe('Failed for [email] at [phone]');
    expect(event.extra).toEqual({
      operation: 'webhook',
      nested: { safeCount: 3 },
    });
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

describe('sentryDataCollection', () => {
  it('opts out of every customer-data category Sentry 11 collects by default', () => {
    expect(sentryDataCollection).toMatchObject({
      userInfo: false,
      cookies: false,
      httpBodies: [],
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      graphQL: { document: false, variables: false },
    });
  });

  it('drops network identity headers and query params', () => {
    const deny = ['forwarded', '-ip', 'remote-', 'via', '-user'];
    expect(sentryDataCollection.httpHeaders).toEqual({
      request: { deny },
      response: { deny },
    });
    expect(sentryDataCollection.urlQueryParams).toEqual({ deny });
  });
});
