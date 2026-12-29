import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/supabase/admin';

import type { AccountContext } from '@/lib/auth/account';
import { UserFacingError } from '@/lib/auth/account';
import { findOrCreateContact } from '@/lib/contacts/find-or-create';
import { normalizePhone } from '@/lib/whatsapp/phone-utils';
import {
  buildSharedPropertyCopy,
  SHARED_PROPERTY_COLUMNS,
} from '@/lib/inventory/shared-property-copy';
import { isAccountBlocked } from '@/lib/moderation/blocks';

const MAX_PROPERTIES_PER_SHARE = 25;

interface RecipientProfile {
  user_id: string;
  account_id: string;
}

interface AgentShareTarget {
  admin: SupabaseClient;
  contact: { id: string; name: string | null; phone: string };
  recipient: RecipientProfile | null;
  hasConvoRealAccount: boolean;
  senderProfile: { full_name: string | null; phone: string | null } | null;
}

export interface AgentInventoryShareResult {
  registered: boolean;
  recipientName: string;
  sharedCount: number;
  alreadySharedCount: number;
  pending: Array<{ id: string; title: string; status: string }>;
}

export async function lookupAgentShareTarget(
  ctx: AccountContext,
  contactId: string
): Promise<AgentShareTarget> {
  const [{ data: targetContact }, { data: senderProfile }] = await Promise.all([
    ctx.supabase
      .from('contacts')
      .select('id, name, phone, classification')
      .eq('id', contactId)
      .eq('account_id', ctx.accountId)
      .eq('classification', 'Agent')
      .maybeSingle(),
    ctx.supabase
      .from('profiles')
      .select('full_name, phone')
      .eq('user_id', ctx.userId)
      .maybeSingle(),
  ]);

  const phoneLast10 = normalizePhone(targetContact?.phone).slice(-10);
  if (!targetContact || !phoneLast10) {
    throw new UserFacingError(
      'Select an Agent contact with a valid phone number'
    );
  }

  const admin = supabaseAdmin();
  const { data: recipientRows, error } = await admin.rpc(
    'find_agent_profile_accounts',
    { p_phone_last10: phoneLast10 }
  );
  if (error) throw error;

  const rows = (recipientRows ?? []) as RecipientProfile[];
  return {
    admin,
    contact: {
      id: targetContact.id,
      name: targetContact.name,
      phone: targetContact.phone,
    },
    recipient: rows.find((row) => row.account_id !== ctx.accountId) ?? null,
    hasConvoRealAccount: rows.length > 0,
    senderProfile,
  };
}

export async function assertNotBlockedBy(
  admin: SupabaseClient,
  recipientAccountId: string,
  senderAccountId: string
): Promise<void> {
  const blocked = await isAccountBlocked(admin, {
    accountId: recipientAccountId,
    blockedAccountId: senderAccountId,
    ownerContactId: null,
  });
  if (blocked) {
    throw new UserFacingError(
      'This agency is not accepting shares from your workspace.',
      403
    );
  }
}

export async function phoneHasConvoRealAccount(
  phone: string | null | undefined
): Promise<boolean> {
  const phoneLast10 = normalizePhone(phone).slice(-10);
  if (!phoneLast10) return false;
  const { data, error } = await supabaseAdmin().rpc(
    'find_agent_profile_accounts',
    { p_phone_last10: phoneLast10 }
  );
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

export interface RegisteredAgentContact {
  id: string;
  name: string | null;
  phone: string;
  company: string | null;
}

const MAX_AGENT_CONTACTS = 2000;

export async function listRegisteredAgentContacts(
  ctx: AccountContext
): Promise<RegisteredAgentContact[]> {
  const { data, error } = await ctx.supabase
    .from('contacts')
    .select('id, name, phone, company')
    .eq('account_id', ctx.accountId)
    .eq('classification', 'Agent')
    .eq('is_merged', false)
    .not('phone', 'is', null)
    .order('name')
    .limit(MAX_AGENT_CONTACTS);
  if (error) throw error;

  const contacts = ((data ?? []) as RegisteredAgentContact[])
    .map((contact) => ({
      contact,
      last10: normalizePhone(contact.phone).slice(-10),
    }))
    .filter((entry) => entry.last10.length === 10);
  if (contacts.length === 0) return [];

  const { data: matches, error: matchError } = await supabaseAdmin().rpc(
    'find_agent_profile_accounts_batch',
    { p_phone_last10s: [...new Set(contacts.map((entry) => entry.last10))] }
  );
  if (matchError) throw matchError;

  const registered = new Set(
    ((matches ?? []) as { phone_last10: string; account_id: string }[])
      .filter((row) => row.account_id !== ctx.accountId)
      .map((row) => row.phone_last10)
  );
  return contacts
    .filter((entry) => registered.has(entry.last10))
    .map((entry) => entry.contact);
}

export async function shareInventoryWithAgent(
  ctx: AccountContext,
  contactId: string,
  propertyIds: string[]
): Promise<AgentInventoryShareResult> {
  const ids = [...new Set(propertyIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length > MAX_PROPERTIES_PER_SHARE) {
    throw new UserFacingError(
      `Choose no more than ${MAX_PROPERTIES_PER_SHARE} properties at a time`
    );
  }

  const target = await lookupAgentShareTarget(ctx, contactId);
  const recipientName = target.contact.name || 'This agent';
  if (ids.length === 0) {
    return {
      registered: Boolean(target.recipient),
      recipientName,
      sharedCount: 0,
      alreadySharedCount: 0,
      pending: [],
    };
  }

  if (target.recipient) {
    await assertNotBlockedBy(
      target.admin,
      target.recipient.account_id,
      ctx.accountId
    );
  }

  const { data: sourceRows, error: sourceError } = await ctx.supabase
    .from('properties')
    .select(SHARED_PROPERTY_COLUMNS)
    .eq('account_id', ctx.accountId)
    .in('id', ids);
  if (sourceError) throw sourceError;
  const sources = (sourceRows ?? []) as unknown as Record<string, unknown>[];
  if (sources.length !== ids.length) {
    throw new UserFacingError('One or more selected properties were not found');
  }

  const { error: shareLogError } = await ctx.supabase
    .from('property_shares')
    .upsert(
      ids.map((propertyId) => ({
        account_id: ctx.accountId,
        property_id: propertyId,
        contact_id: target.contact.id,
        recipient_kind: 'agent',
        channel: 'whatsapp',
        created_by: ctx.userId,
      })),
      {
        onConflict: 'account_id,property_id,contact_id',
        ignoreDuplicates: true,
      }
    );
  if (shareLogError) throw shareLogError;

  if (!target.recipient) {
    return {
      registered: false,
      recipientName,
      sharedCount: 0,
      alreadySharedCount: 0,
      pending: [],
    };
  }

  const { data: existingRows, error: existingError } = await target.admin
    .from('properties')
    .select('source_property_id')
    .eq('account_id', target.recipient.account_id)
    .in('source_property_id', ids);
  if (existingError) throw existingError;
  const existingIds = new Set(
    (existingRows ?? []).map((row) => row.source_property_id as string)
  );
  const newSources = sources.filter(
    (source) => !existingIds.has(String(source.id))
  );

  if (newSources.length === 0) {
    return {
      registered: true,
      recipientName,
      sharedCount: 0,
      alreadySharedCount: existingIds.size,
      pending: [],
    };
  }

  const { data: senderAccount } = await target.admin
    .from('accounts')
    .select('name')
    .eq('id', ctx.accountId)
    .maybeSingle();
  const senderContact = await findOrCreateContact(target.admin, {
    accountId: target.recipient.account_id,
    userId: target.recipient.user_id,
    phone: target.senderProfile?.phone,
    name: target.senderProfile?.full_name,
    company: senderAccount?.name,
    source: 'ConvoReal Inventory Share',
    classification: 'Agent',
  });

  const copies = newSources.map((source) =>
    buildSharedPropertyCopy(source, {
      accountId: target.recipient!.account_id,
      userId: target.recipient!.user_id,
      ownerContactId: senderContact.contactId,
      status: 'Pending Review',
    })
  );
  const { data: pending, error: insertError } = await target.admin
    .from('properties')
    .upsert(copies, {
      onConflict: 'account_id,source_property_id',
      ignoreDuplicates: true,
    })
    .select('id, title, status');
  if (insertError) throw insertError;

  const inserted = (pending ?? []) as Array<{
    id: string;
    title: string;
    status: string;
  }>;
  return {
    registered: true,
    recipientName,
    sharedCount: inserted.length,
    alreadySharedCount: ids.length - inserted.length,
    pending: inserted,
  };
}
