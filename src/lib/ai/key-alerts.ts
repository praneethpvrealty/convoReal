import { supabaseAdmin } from '@/lib/supabase/admin';

import type { GeminiKey } from './gemini-keys';

export const ALERT_COOLDOWN_MS = 6 * 60 * 60_000;
const SETTING_KEY = 'ai_key_alerts';
const recent = new Map<string, number>();

export function shouldAlert(
  lastAlertAt: string | number | null | undefined,
  now = Date.now()
): boolean {
  if (!lastAlertAt) return true;
  const last =
    typeof lastAlertAt === 'number'
      ? lastAlertAt
      : new Date(lastAlertAt).getTime();
  return !Number.isFinite(last) || now - last >= ALERT_COOLDOWN_MS;
}

async function claim(slot: string, keyId: string | null): Promise<boolean> {
  const now = Date.now();
  if (!shouldAlert(recent.get(slot), now)) return false;
  const db = supabaseAdmin();
  const at = new Date(now).toISOString();
  if (keyId) {
    const { data } = await db
      .from('ai_provider_keys')
      .select('last_alert_at')
      .eq('id', keyId)
      .maybeSingle();
    if (
      !shouldAlert(
        (data as { last_alert_at?: string } | null)?.last_alert_at,
        now
      )
    ) {
      recent.set(slot, now);
      return false;
    }
    await db
      .from('ai_provider_keys')
      .update({ last_alert_at: at })
      .eq('id', keyId);
  } else {
    const { data } = await db
      .from('system_settings')
      .select('value')
      .eq('key', SETTING_KEY)
      .maybeSingle();
    const value = ((data as { value?: unknown } | null)?.value ?? {}) as Record<
      string,
      string
    >;
    if (!shouldAlert(value[slot], now)) {
      recent.set(slot, now);
      return false;
    }
    await db
      .from('system_settings')
      .upsert(
        { key: SETTING_KEY, value: { ...value, [slot]: at } },
        { onConflict: 'key' }
      );
  }
  recent.set(slot, now);
  return true;
}

async function notifyPlatformAdmins(
  title: string,
  body: string
): Promise<number> {
  const { data } = await supabaseAdmin()
    .from('profiles')
    .select('user_id, account_id')
    .eq('role', 'super_admin');
  const admins = (data ?? []) as Array<{
    user_id: string;
    account_id: string | null;
  }>;
  const { createNotification } = await import('@/lib/notifications/create');
  let sent = 0;
  for (const admin of admins) {
    if (!admin.account_id) continue;
    await createNotification({
      accountId: admin.account_id,
      userId: admin.user_id,
      type: 'ai_key_alert',
      title,
      body,
      link: '/admin',
      channels: { inApp: true, whatsapp: true, push: true },
    });
    sent += 1;
  }
  return sent;
}

const REASON_LIMIT = 160;

export function alertReason(message: string): string {
  if (/credits are depleted|prepayment/i.test(message))
    return 'Its prepaid credits are used up.';
  if (/api key not valid|api key expired|api_key_invalid/i.test(message))
    return 'Google says the key is not valid or has expired.';
  if (/billing/i.test(message))
    return 'Google refused it for a billing problem.';
  const text = message.replace(/\s+/g, ' ').trim();
  if (!text) return 'Google refused the key.';
  const sentence = text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text;
  if (sentence.length <= REASON_LIMIT) return sentence;
  const cut = sentence.slice(0, REASON_LIMIT);
  const at = cut.lastIndexOf(' ');
  return `${(at > 0 ? cut.slice(0, at) : cut).trimEnd()}…`;
}

function nextStep(hasNextKey: boolean | undefined): string {
  if (hasNextKey === true)
    return 'The next key is being tried, so AI keeps working if that key has credit. Top up or replace this one in Admin → AI keys.';
  if (hasNextKey === false)
    return 'No other key is ready, so AI features are failing. Top up this key or add another in Admin → AI keys.';
  return 'Top up or replace it in Admin → AI keys.';
}

export async function alertKeyExhausted(
  entry: Pick<GeminiKey, 'id' | 'label' | 'scope'>,
  message: string,
  hasNextKey?: boolean
): Promise<boolean> {
  try {
    if (!(await claim(`key:${entry.label}`, entry.id))) return false;
    await notifyPlatformAdmins(
      `Gemini key "${entry.label}" has run out`,
      `${alertReason(message)}\n\n${nextStep(hasNextKey)}`
    );
    return true;
  } catch (err) {
    console.error('[ai-key-alerts] exhausted alert failed:', err);
    return false;
  }
}

export async function alertAllKeysResting(
  labels: string[],
  reason: string | null
): Promise<boolean> {
  try {
    if (!(await claim('all', null))) return false;
    await notifyPlatformAdmins(
      'Every Gemini key is resting',
      `AI features are failing until a key recovers or a new one is added in Admin → AI keys. Keys: ${labels.join(', ')}.${reason ? `\n\nLast error: ${alertReason(reason)}` : ''}`
    );
    return true;
  } catch (err) {
    console.error('[ai-key-alerts] all-resting alert failed:', err);
    return false;
  }
}

export async function alertModelLifecycle(
  retired: Array<{ model: string; replacement: string | null }>,
  restored: string[]
): Promise<boolean> {
  try {
    const lines = [
      ...retired.map(({ model, replacement }) =>
        replacement
          ? `${model} is retired; calls now use ${replacement}.`
          : `${model} is retired and dropped; Google named no working successor.`
      ),
      ...restored.map((model) => `${model} answers again and is back in use.`),
    ];
    await notifyPlatformAdmins(
      'Gemini models updated',
      `${lines.join('\n')}\n\nAdd a price for any new model in Admin → AI keys, and update the default chains in src/lib/ai/gemini.ts.`
    );
    return true;
  } catch (err) {
    console.error('[ai-key-alerts] model lifecycle alert failed:', err);
    return false;
  }
}

export function resetKeyAlertState(): void {
  recent.clear();
}
