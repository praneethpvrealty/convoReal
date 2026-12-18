// ============================================================
// /api/admin/copilot-usage — platform-wide copilot adoption.
//
// GET: last-30-day rollups aggregated in SQL so no raw rows ever
// travel: copilot_events by copilot_usage_summary() (migration 245),
// Helper commands by copilot_command_summary() and spoken commands by
// copilot_voice_summary(). Super-admin only, service-role client — same posture as
// /api/admin/copilot-demand.
// ============================================================

import { NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';

import type {
  CommandSummaryRow,
  VoiceSummaryRow,
} from '@/lib/copilot/command-metrics';
import { supabaseAdmin } from '@/lib/supabase/admin';

const WINDOW_DAYS = 30;

export interface CopilotUsageRow {
  event: string;
  platform: string;
  audience: string;
  events: number;
  users: number;
  accounts: number;
}

export async function GET() {
  try {
    await requirePlatformAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }

  const since = new Date(
    Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();

  const admin = supabaseAdmin();
  const [usage, commands, voice] = await Promise.all([
    admin.rpc('copilot_usage_summary', { p_since: since }),
    admin.rpc('copilot_command_summary', { p_since: since }),
    admin.rpc('copilot_voice_summary', { p_since: since }),
  ]);

  for (const [name, result] of [
    ['usage', usage],
    ['commands', commands],
    ['voice', voice],
  ] as const) {
    if (result.error) {
      console.warn(
        `[GET /api/admin/copilot-usage] ${name} rollup failed:`,
        result.error.message
      );
    }
  }

  return NextResponse.json({
    usage: (usage.error ? [] : (usage.data ?? [])) as CopilotUsageRow[],
    commands: (commands.error
      ? []
      : (commands.data ?? [])) as CommandSummaryRow[],
    voice: (voice.error ? [] : (voice.data ?? [])) as VoiceSummaryRow[],
    windowDays: WINDOW_DAYS,
  });
}
