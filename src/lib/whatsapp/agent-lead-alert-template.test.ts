import { describe, expect, it } from 'vitest';
import {
  AGENT_LEAD_ALERT_BODY,
  agentLeadAlertParams,
  buildAgentLeadAlertTemplatePayload,
} from './agent-lead-alert-template';

describe('[PLS-016] the agent lead alert template', () => {
  it('is submitted once as Utility under one name with a sample per parameter', () => {
    const payload = buildAgentLeadAlertTemplatePayload();
    expect(payload.name).toBe('agent_new_lead_alert');
    expect(payload.category).toBe('Utility');
    expect(payload.body_text).toBe(
      'New lead on your showcase: {{1}} ({{2}}) gave their details for {{3}}. Call or WhatsApp them on that number.'
    );
    expect(payload.sample_values?.body).toHaveLength(
      new Set(AGENT_LEAD_ALERT_BODY.match(/\{\{\d+\}\}/g)).size
    );
    expect(payload.buttons).toBeUndefined();
  });

  it('fills every parameter, on one line, even for a nameless lead', () => {
    expect(
      agentLeadAlertParams({
        name: ' Asha\nRao ',
        phone: '+919845012345',
        listing: null,
      })
    ).toEqual(['Asha Rao', '+919845012345', 'a listing']);
    expect(
      agentLeadAlertParams({ name: null, phone: '+91', listing: 'Villa' })[0]
    ).toBe('A visitor');
  });
});
