import { describe, expect, it } from 'vitest';
import {
  BUYER_ALERT_HOLD,
  buyerAlertStatus,
  DEFAULT_QUIET_PERIODS,
  quietPeriodStatus,
} from '@/lib/notifications/quiet-hours';

describe('quietPeriodStatus', () => {
  it('holds client reminders overnight and releases them at 7:30 AM IST', () => {
    const result = quietPeriodStatus(
      new Date('2026-08-18T17:00:00.000Z'),
      DEFAULT_QUIET_PERIODS.client
    );

    expect(result.isQuiet).toBe(true);
    expect(result.deliverAt?.toISOString()).toBe('2026-08-19T02:00:00.000Z');
  });

  it('holds agent reminders before 7 AM IST', () => {
    const result = quietPeriodStatus(
      new Date('2026-08-18T00:30:00.000Z'),
      DEFAULT_QUIET_PERIODS.agent
    );

    expect(result.isQuiet).toBe(true);
    expect(result.deliverAt?.toISOString()).toBe('2026-08-18T01:30:00.000Z');
  });

  it('allows delivery outside the configured period', () => {
    expect(
      quietPeriodStatus(
        new Date('2026-08-18T07:30:00.000Z'),
        DEFAULT_QUIET_PERIODS.agent
      )
    ).toEqual({ isQuiet: false, deliverAt: null });
  });

  it('supports daytime periods and disabled periods', () => {
    expect(
      quietPeriodStatus(new Date('2026-08-18T07:30:00.000Z'), {
        enabled: true,
        start: '12:00',
        end: '14:00',
      }).isQuiet
    ).toBe(true);
    expect(
      quietPeriodStatus(new Date('2026-08-18T17:30:00.000Z'), {
        enabled: false,
        start: '22:00',
        end: '07:00',
      }).isQuiet
    ).toBe(false);
  });
});

describe('[RDR-005] the buyer alert hold', () => {
  const STOCK = DEFAULT_QUIET_PERIODS.client;
  const at = (ist: string) => new Date(`${ist}+05:30`);

  it.each([
    ['2026-12-31T20:59:59.999', null],
    ['2026-12-31T21:00:00.000', '2027-01-01T07:30:00'],
    ['2026-12-31T23:59:59.999', '2027-01-01T07:30:00'],
    ['2027-01-01T00:00:00.000', '2027-01-01T07:30:00'],
    ['2027-01-01T07:29:59.999', '2027-01-01T07:30:00'],
    ['2027-01-01T07:30:00.000', null],
    ['2027-01-01T12:00:00.000', null],
  ])('at %s IST next sends at %s', (now, deliverAt) => {
    const expected = deliverAt ? at(deliverAt) : null;
    expect(buyerAlertStatus(at(now), STOCK)).toEqual({
      isQuiet: expected !== null,
      deliverAt: expected,
    });
  });

  it('never relaxes a stricter workspace setting', () => {
    const stock = { enabled: true, start: '21:00', end: '08:00' };
    expect(
      buyerAlertStatus(at('2027-01-01T07:30:00'), stock).deliverAt
    ).toEqual(at('2027-01-01T08:00:00'));
    expect(
      buyerAlertStatus(at('2026-12-31T22:00:00'), stock).deliverAt
    ).toEqual(at('2027-01-01T08:00:00'));
    const lunch = { enabled: true, start: '12:00', end: '14:00' };
    expect(
      buyerAlertStatus(at('2027-01-01T12:30:00'), lunch).deliverAt
    ).toEqual(at('2027-01-01T14:00:00'));
  });

  it('still applies when the workspace setting is looser', () => {
    const looser = { enabled: true, start: '23:00', end: '06:00' };
    expect(
      buyerAlertStatus(at('2026-12-31T21:30:00'), looser).deliverAt
    ).toEqual(at('2027-01-01T07:30:00'));
  });

  it('holds nothing once the workspace switches client quiet hours off', () => {
    const off = { enabled: false, start: '21:00', end: '07:30' };
    expect(buyerAlertStatus(at('2026-12-31T23:00:00'), off)).toEqual({
      isQuiet: false,
      deliverAt: null,
    });
  });

  it('stays held, without looping, when the two together never open', () => {
    const allDay = { enabled: true, start: '07:30', end: '21:00' };
    expect(buyerAlertStatus(at('2027-01-01T12:00:00'), allDay).isQuiet).toBe(
      true
    );
  });

  it('reads the Indian clock whatever offset the instant is written in', () => {
    const instants = [
      '2027-01-01T02:00:00Z',
      '2026-12-31T21:00:00-05:00',
      '2027-01-01T06:00:00+04:00',
    ];
    for (const instant of instants) {
      expect(buyerAlertStatus(new Date(instant), STOCK).isQuiet).toBe(false);
    }
  });

  it('leaves the agent period alone', () => {
    const agent = DEFAULT_QUIET_PERIODS.agent;
    expect(quietPeriodStatus(at('2026-12-31T21:30:00'), agent).isQuiet).toBe(
      false
    );
    expect(quietPeriodStatus(at('2027-01-01T07:10:00'), agent).isQuiet).toBe(
      false
    );
    expect(
      quietPeriodStatus(at('2026-12-31T21:30:00'), BUYER_ALERT_HOLD).isQuiet
    ).toBe(true);
  });
});
