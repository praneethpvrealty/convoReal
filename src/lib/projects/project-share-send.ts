import type { SupabaseClient } from '@supabase/supabase-js';

import { resolveConversation } from '@/lib/conversations/resolve';
import { accountShowcaseBase } from '@/lib/showcase/account-showcase-url';
import {
  isReengagementError,
  isWithinCustomerWindow,
} from '@/lib/whatsapp/customer-window';
import {
  PROPERTY_SELECTION_UPDATE_TEMPLATE_NAME,
  sanitizeTemplateParam,
} from '@/lib/whatsapp/inventory-update-template';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { PROJECT_SHARE_TEMPLATE_NAME } from '@/lib/whatsapp/project-share-template';
import { logListingsSent } from '@/lib/whatsapp/share-property-send';
import {
  pickTemplateForLanguage,
  resolveSendLanguage,
} from '@/lib/whatsapp/template-language';
import type { Project } from '@/types';
import {
  buildProjectShareMessage,
  projectPageUrl,
  projectShareTemplateLine,
  projectTemplateButtonSuffix,
  shareableProjectUnits,
  sharedProjectListingIds,
  withProjectVisitor,
  type ProjectShareChannel,
  type ProjectShareUnit,
} from './project-share';

export const PROJECT_SHARE_WINDOW_CLOSED_ERROR =
  'This contact has not messaged in the last 24 hours and the project share template is not approved yet. Submit it from Settings → Templates, or send on your own WhatsApp.';

export const PROJECT_SHARE_NO_PUBLIC_LISTING_ERROR =
  'This project has no published, available listing to send from the business number yet.';

export interface ProjectShareContact {
  id: string;
  name: string | null;
  phone: string | null;
}

export interface ProjectSharePackage {
  units: ProjectShareUnit[];
  showcaseBase: string;
}

export interface ProjectShareResult {
  sent: boolean;
  delivery?: 'free_text' | 'template' | 'personal';
  message: string;
  error?: string;
}

interface TemplateRow {
  name: string;
  language?: string | null;
  status?: string | null;
  body_text?: string | null;
  buttons?: { type: string; url?: string | null }[] | null;
}

export async function loadProjectSharePackage(
  db: SupabaseClient,
  accountId: string,
  projectId: string
): Promise<ProjectSharePackage> {
  const [units, showcaseBase] = await Promise.all([
    db
      .from('properties')
      .select(
        'id, title, price, area_sqft, bedrooms, status, unit_no, tower, floor_number, is_published, showcase_visibility'
      )
      .eq('account_id', accountId)
      .eq('project_id', projectId)
      .order('tower', { ascending: true, nullsFirst: true })
      .order('floor_number', { ascending: true, nullsFirst: true })
      .order('unit_no', { ascending: true, nullsFirst: true }),
    accountShowcaseBase(db, accountId),
  ]);
  if (units.error) throw units.error;
  return {
    units: (units.data ?? []) as ProjectShareUnit[],
    showcaseBase,
  };
}

export async function recordProjectShare(
  db: SupabaseClient,
  args: {
    accountId: string;
    projectId: string;
    contactId: string;
    channel: ProjectShareChannel;
  }
): Promise<boolean> {
  const { error } = await db.rpc('record_project_share', {
    p_account_id: args.accountId,
    p_project_id: args.projectId,
    p_contact_id: args.contactId,
    p_channel: args.channel,
  });
  if (error) {
    console.error('[project-share] ledger write failed:', error);
    return false;
  }
  return true;
}

export async function logProjectListingsShared(args: {
  db: SupabaseClient;
  accountId: string;
  userId: string;
  contactId: string;
  units: readonly ProjectShareUnit[];
}): Promise<void> {
  await logListingsSent(
    args.db,
    args.accountId,
    args.userId,
    args.contactId,
    sharedProjectListingIds(args.units)
  );
}

export async function logPersonalProjectShare(args: {
  db: SupabaseClient;
  accountId: string;
  userId: string;
  contactId: string;
  project: Pick<Project, 'id' | 'name'>;
}): Promise<void> {
  const { db, accountId, userId, contactId, project } = args;
  const [note, touch] = await Promise.all([
    db.from('contact_notes').insert({
      account_id: accountId,
      contact_id: contactId,
      user_id: userId,
      note_text: `📱 Shared the project ${project.name} via personal WhatsApp`,
    }),
    db
      .from('contacts')
      .update({ last_contacted_at: new Date().toISOString() })
      .eq('id', contactId)
      .eq('account_id', accountId),
  ]);
  if (note.error) throw note.error;
  if (touch.error) throw touch.error;
}

function templateBody(body: string | null | undefined, params: string[]) {
  return (body || '').replace(
    /\{\{(\d+)\}\}/g,
    (_, n) => params[Number(n) - 1] ?? ''
  );
}

export async function sendProjectToContact(args: {
  db: SupabaseClient;
  accountId: string;
  userId: string;
  contact: ProjectShareContact;
  project: Project;
  pack: ProjectSharePackage;
}): Promise<ProjectShareResult> {
  const { db, accountId, userId, contact, project, pack } = args;
  const message = buildProjectShareMessage({
    project,
    units: pack.units,
    showcaseBaseUrl: pack.showcaseBase,
    recipient: contact,
  });

  if (!contact.phone?.replace(/\D/g, '')) {
    return {
      sent: false,
      message,
      error: 'This contact has no phone number.',
    };
  }

  const { conversation, error: conversationError } = await resolveConversation<{
    id: string;
  }>(db, { accountId, contactId: contact.id, userId, columns: 'id' });
  if (!conversation) {
    return {
      sent: false,
      message,
      error: conversationError?.message || 'Could not open the contact thread.',
    };
  }

  const { data: lastCustomer, error: windowError } = await db
    .from('messages')
    .select('created_at')
    .eq('conversation_id', conversation.id)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (windowError) {
    return {
      sent: false,
      message,
      error: 'Could not check the conversation. Try again.',
    };
  }

  if (isWithinCustomerWindow(lastCustomer?.created_at)) {
    const result = await sendWhatsAppMessageAndPersist({
      accountId,
      userId,
      contactId: contact.id,
      conversationId: conversation.id,
      kind: 'text',
      senderType: 'agent',
      text: message,
      customDbClient: db,
    });
    if (result.success || !isReengagementError(result.error)) {
      return {
        sent: result.success,
        delivery: result.success ? 'free_text' : undefined,
        message,
        error: result.error,
      };
    }
  }

  const pageUrl =
    shareableProjectUnits(pack.units).length > 0
      ? projectPageUrl(pack.showcaseBase, project.name)
      : '';
  if (!pageUrl) {
    return {
      sent: false,
      message,
      error: PROJECT_SHARE_NO_PUBLIC_LISTING_ERROR,
    };
  }

  const language = await resolveSendLanguage(db, accountId, contact.id);
  const { data: rows, error: templateError } = await db
    .from('message_templates')
    .select('*')
    .eq('account_id', accountId)
    .in('name', [
      PROJECT_SHARE_TEMPLATE_NAME,
      PROPERTY_SELECTION_UPDATE_TEMPLATE_NAME,
    ]);
  if (templateError) {
    return {
      sent: false,
      message,
      error: 'Could not check the templates. Try again.',
    };
  }
  const sendable = ((rows ?? []) as TemplateRow[]).filter(
    (row) =>
      (row.status ?? '').toUpperCase() === 'APPROVED' &&
      (row.buttons ?? []).some(
        (button) =>
          button.type === 'URL' && (button.url ?? '').includes('{{1}}')
      )
  );
  const named = (name: string) =>
    sendable.filter((row) => row.name.trim().toLowerCase() === name);
  const template =
    pickTemplateForLanguage(named(PROJECT_SHARE_TEMPLATE_NAME), language) ??
    pickTemplateForLanguage(
      named(PROPERTY_SELECTION_UPDATE_TEMPLATE_NAME),
      language
    );
  if (!template) {
    return {
      sent: false,
      message,
      error: PROJECT_SHARE_WINDOW_CLOSED_ERROR,
    };
  }

  const first = (contact.name ?? '').trim().split(/\s+/)[0];
  const templateParams = [
    sanitizeTemplateParam(first || 'there'),
    sanitizeTemplateParam(
      projectShareTemplateLine({ project, units: pack.units }),
      600
    ),
  ];
  const suffix = projectTemplateButtonSuffix(
    withProjectVisitor(pageUrl, contact.id),
    accountId
  );
  const buttonParams: Record<number, string> = {};
  (template.buttons ?? []).forEach((button, index) => {
    if (button.type === 'URL' && (button.url ?? '').includes('{{1}}')) {
      buttonParams[index] = suffix;
    }
  });

  const result = await sendWhatsAppMessageAndPersist({
    accountId,
    userId,
    contactId: contact.id,
    conversationId: conversation.id,
    kind: 'template',
    senderType: 'agent',
    templateName: template.name,
    templateLanguage: template.language || 'en_US',
    templateParams,
    messageParams: { body: templateParams, buttonParams },
    text: templateBody(template.body_text, templateParams),
    templateRow: template,
    customDbClient: db,
  });
  return {
    sent: result.success,
    delivery: result.success ? 'template' : undefined,
    message,
    error: result.error,
  };
}
