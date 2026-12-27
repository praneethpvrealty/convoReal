export const STALE_AFTER_DAYS = 14;

export type ActivationStep =
  'add_listing' | 'add_contacts' | 'connect_whatsapp' | 'come_back' | 'active';

export const ACTIVATION_STEP_LABEL: Record<ActivationStep, string> = {
  add_listing: 'No listing added',
  add_contacts: 'No contacts added',
  connect_whatsapp: 'WhatsApp not connected',
  come_back: `Inactive ${STALE_AFTER_DAYS}+ days`,
  active: 'Active',
};

export interface AccountActivationRow {
  accountId: string;
  accountName: string;
  createdAt: string;
  ownerName: string | null;
  ownerEmail: string | null;
  ownerPhone: string | null;
  members: number;
  whatsappConnected: boolean;
  properties: number;
  contacts: number;
  lastActiveAt: string | null;
}

export interface AccountActivation extends AccountActivationRow {
  step: ActivationStep;
  daysSinceActive: number | null;
}

const DAY_MS = 86_400_000;

export function daysSince(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / DAY_MS));
}

export function activationStep(
  row: AccountActivationRow,
  now: Date
): ActivationStep {
  if (row.properties === 0) return 'add_listing';
  if (row.contacts === 0) return 'add_contacts';
  if (!row.whatsappConnected) return 'connect_whatsapp';
  const idle = daysSince(row.lastActiveAt, now);
  if (idle === null || idle >= STALE_AFTER_DAYS) return 'come_back';
  return 'active';
}

export function rankActivation(
  rows: AccountActivationRow[],
  now: Date
): AccountActivation[] {
  return rows
    .map((row) => ({
      ...row,
      step: activationStep(row, now),
      daysSinceActive: daysSince(row.lastActiveAt, now),
    }))
    .sort((a, b) => {
      const stalled = Number(b.step !== 'active') - Number(a.step !== 'active');
      if (stalled) return stalled;
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });
}

export function whatsappLink(phone: string | null): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? `https://wa.me/${digits}` : null;
}
