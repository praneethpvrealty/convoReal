import { supabaseAdmin } from '@/lib/supabase/admin';

export type QuietAudience = 'client' | 'agent';

export interface QuietPeriod {
  enabled: boolean;
  start: string;
  end: string;
}

export interface QuietPeriodStatus {
  isQuiet: boolean;
  /** When the running quiet period began. */
  quietSince?: Date;
  deliverAt: Date | null;
}

export const DEFAULT_QUIET_PERIODS: Record<QuietAudience, QuietPeriod> = {
  client: { enabled: true, start: '21:00', end: '07:30' },
  agent: { enabled: true, start: '22:00', end: '07:00' },
};

/** Owner policy for alerts and notifications we start to buyers: first at
 *  7:30 AM, none from 9:00 PM, unless the workspace has switched client
 *  quiet hours off. Replies to a buyer who wrote to
 *  us are not alerts and never consult it. Like every period here it is
 *  read on the Indian clock: no workspace or contact stores a zone. */
export const BUYER_ALERT_HOLD: QuietPeriod = {
  enabled: true,
  start: '21:00',
  end: '07:30',
};

const IST_OFFSET_MINUTES = 330;

function minutesOfDay(value: string): number {
  const [hour = '0', minute = '0'] = value.split(':');
  return Number(hour) * 60 + Number(minute);
}

export function quietPeriodStatus(
  now: Date,
  period: QuietPeriod
): QuietPeriodStatus {
  if (!period.enabled) return { isQuiet: false, deliverAt: null };

  const start = minutesOfDay(period.start);
  const end = minutesOfDay(period.end);
  if (start === end) return { isQuiet: false, deliverAt: null };

  const local = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000);
  const current = local.getUTCHours() * 60 + local.getUTCMinutes();
  const overnight = start > end;
  const isQuiet = overnight
    ? current >= start || current < end
    : current >= start && current < end;
  if (!isQuiet) return { isQuiet: false, deliverAt: null };

  const endHour = Math.floor(end / 60);
  const endMinute = end % 60;
  const addDay = overnight && current >= start ? 1 : 0;
  const deliverAt = new Date(
    Date.UTC(
      local.getUTCFullYear(),
      local.getUTCMonth(),
      local.getUTCDate() + addDay,
      endHour,
      endMinute
    ) -
      IST_OFFSET_MINUTES * 60_000
  );

  const lengthMinutes = (end - start + 24 * 60) % (24 * 60);
  const quietSince = new Date(deliverAt.getTime() - lengthMinutes * 60_000);

  return { isQuiet: true, quietSince, deliverAt };
}

/** Held while either the buyer alert hold or the workspace's own client
 *  quiet hours run, so a stricter workspace setting wins. A workspace that
 *  switched client quiet hours off holds nothing. */
export function buyerAlertStatus(
  now: Date,
  workspace: QuietPeriod
): QuietPeriodStatus {
  if (!workspace.enabled) return { isQuiet: false, deliverAt: null };
  let deliverAt: Date | null = null;
  for (let pass = 0; pass < 4; pass++) {
    const at: Date = deliverAt ?? now;
    const next: Date | null =
      quietPeriodStatus(at, BUYER_ALERT_HOLD).deliverAt ??
      quietPeriodStatus(at, workspace).deliverAt;
    if (!next) break;
    deliverAt = next;
  }
  return { isQuiet: deliverAt !== null, deliverAt };
}

export interface AccountQuietHoursRow {
  client_quiet_hours_enabled?: boolean | null;
  client_quiet_hours_start?: string | null;
  client_quiet_hours_end?: string | null;
  agent_quiet_hours_enabled?: boolean | null;
  agent_quiet_hours_start?: string | null;
  agent_quiet_hours_end?: string | null;
}

export const ACCOUNT_QUIET_HOURS_COLUMNS =
  'client_quiet_hours_enabled, client_quiet_hours_start, client_quiet_hours_end, agent_quiet_hours_enabled, agent_quiet_hours_start, agent_quiet_hours_end';

export function quietPeriodFromAccount(
  data: AccountQuietHoursRow | null | undefined,
  audience: QuietAudience
): QuietPeriod {
  const defaults = DEFAULT_QUIET_PERIODS[audience];
  return audience === 'client'
    ? {
        enabled: data?.client_quiet_hours_enabled ?? defaults.enabled,
        start: data?.client_quiet_hours_start ?? defaults.start,
        end: data?.client_quiet_hours_end ?? defaults.end,
      }
    : {
        enabled: data?.agent_quiet_hours_enabled ?? defaults.enabled,
        start: data?.agent_quiet_hours_start ?? defaults.start,
        end: data?.agent_quiet_hours_end ?? defaults.end,
      };
}

async function loadQuietPeriod(
  accountId: string,
  audience: QuietAudience
): Promise<QuietPeriod> {
  try {
    const { data, error } = await supabaseAdmin()
      .from('accounts')
      .select(ACCOUNT_QUIET_HOURS_COLUMNS)
      .eq('id', accountId)
      .maybeSingle();
    if (error) throw error;

    return quietPeriodFromAccount(data, audience);
  } catch (error) {
    console.error(
      '[quiet-hours] settings lookup failed, using defaults:',
      error
    );
    return DEFAULT_QUIET_PERIODS[audience];
  }
}

export async function resolveQuietPeriod(
  accountId: string,
  audience: QuietAudience,
  now: Date = new Date()
): Promise<QuietPeriodStatus> {
  return quietPeriodStatus(now, await loadQuietPeriod(accountId, audience));
}

/** Loads a workspace's setting once and answers for any instant, so a long
 *  run can ask again right before each send. */
export async function buyerAlertHold(
  accountId: string
): Promise<(at: Date) => QuietPeriodStatus> {
  const workspace = await loadQuietPeriod(accountId, 'client');
  return (at) => buyerAlertStatus(at, workspace);
}

/** The time now for a run that was started at `startedAt`. */
export function runClock(startedAt: Date): () => Date {
  const began = Date.now();
  return () => new Date(startedAt.getTime() + Date.now() - began);
}
