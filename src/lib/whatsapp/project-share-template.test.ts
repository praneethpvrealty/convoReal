import { describe, expect, it } from 'vitest';

import { LANGUAGE_CODES } from '@/lib/languages';
import {
  buildProjectShareTemplatePayload,
  PROJECT_SHARE_TEMPLATE_NAME,
} from './project-share-template';
import { validateTemplatePayload } from './template-validators';

describe('project share template', () => {
  it('[PRP-084] is a valid Marketing template whose one button opens the project page', () => {
    const payload = buildProjectShareTemplatePayload(
      'https://www.convoreal.com/'
    );
    expect(() => validateTemplatePayload(payload)).not.toThrow();
    expect(payload.name).toBe(PROJECT_SHARE_TEMPLATE_NAME);
    expect(payload.name).toBe('property_project_share');
    expect(payload.category).toBe('Marketing');
    expect(payload.footer_text).toBe('Reply STOP to unsubscribe');
    expect(payload.buttons).toEqual([
      {
        type: 'URL',
        text: 'View the project',
        url: 'https://www.convoreal.com/{{1}}',
        example: 'projects/lakeshore-greens?v=contact-id&ref=account-id',
      },
    ]);
  });

  it('[PRP-084] names a project, not a selection of properties, with two body parameters in every language', () => {
    const english =
      buildProjectShareTemplatePayload('https://x.test').body_text;
    expect(english).toContain('project');
    expect(english).not.toContain('selected these properties');
    for (const language of LANGUAGE_CODES) {
      const payload = buildProjectShareTemplatePayload(
        'https://x.test',
        language
      );
      expect(payload.body_text.match(/\{\{\d+\}\}/g)).toEqual([
        '{{1}}',
        '{{2}}',
      ]);
      expect(payload.sample_values?.body).toHaveLength(2);
    }
  });
});
