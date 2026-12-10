import {
  DEFAULT_LANGUAGE,
  metaLanguageCode,
  type LanguageCode,
} from '@/lib/languages';
import {
  templateBody,
  templateButtonLabel,
  templateFooter,
} from '@/lib/whatsapp/template-copy';
import type { TemplatePayload } from '@/lib/whatsapp/template-validators';

export const PROJECT_SHARE_TEMPLATE_NAME = 'property_project_share';

export function buildProjectShareTemplatePayload(
  origin: string,
  language: LanguageCode = DEFAULT_LANGUAGE
): TemplatePayload {
  return {
    name: PROJECT_SHARE_TEMPLATE_NAME,
    category: 'Marketing',
    language: metaLanguageCode(language),
    body_text: templateBody('project_share', language),
    footer_text: templateFooter('project_share', language),
    buttons: [
      {
        type: 'URL',
        text: templateButtonLabel('view_project', language),
        url: `${origin.replace(/\/+$/, '')}/{{1}}`,
        example: 'projects/lakeshore-greens?v=contact-id&ref=account-id',
      },
    ],
    sample_values: {
      body: [
        'Praneeth',
        'Lakeshore Greens, Whitefield, Bengaluru — 12 available listings · ₹1.2 Cr to ₹2.4 Cr · 2 to 3 BHK',
      ],
    },
  };
}
