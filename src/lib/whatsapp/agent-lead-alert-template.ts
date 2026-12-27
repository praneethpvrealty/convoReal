import type { TemplatePayload } from '@/lib/whatsapp/template-validators';
import {
  ensureSharedTemplate,
  type SharedTemplateState,
} from '@/lib/whatsapp/ensure-shared-template';
import { sanitizeTemplateParam } from '@/lib/whatsapp/inventory-update-template';

/** The agent's new-lead alert outside their 24-hour window. Submitted
 *  once per account under this one name; if Meta files it as Marketing
 *  it is not sent, and no other name is tried (AGENTS.md §2.7). */
export const AGENT_LEAD_ALERT_TEMPLATE_NAME = 'agent_new_lead_alert';

export const AGENT_LEAD_ALERT_BODY =
  'New lead on your showcase: {{1}} ({{2}}) gave their details for {{3}}. Call or WhatsApp them on that number.';

export function buildAgentLeadAlertTemplatePayload(): TemplatePayload {
  return {
    name: AGENT_LEAD_ALERT_TEMPLATE_NAME,
    category: 'Utility',
    language: 'en_US',
    body_text: AGENT_LEAD_ALERT_BODY,
    sample_values: {
      body: ['Asha Rao', '+919845012345', '3 BHK in Whitefield (PROP-1042)'],
    },
  };
}

export function ensureAgentLeadAlertTemplate(
  accountId: string
): Promise<SharedTemplateState> {
  return ensureSharedTemplate(
    accountId,
    AGENT_LEAD_ALERT_TEMPLATE_NAME,
    buildAgentLeadAlertTemplatePayload,
    'agent-lead-alert'
  );
}

export function agentLeadAlertParams(args: {
  name: string | null;
  phone: string;
  listing: string | null;
}): string[] {
  return [
    sanitizeTemplateParam(args.name?.trim().slice(0, 80) || 'A visitor'),
    sanitizeTemplateParam(args.phone),
    sanitizeTemplateParam(args.listing?.trim() || 'a listing'),
  ];
}
