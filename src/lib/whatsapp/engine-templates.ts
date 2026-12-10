/**
 * The templates the Engine sends on its own — as opposed to the ones an
 * account writes by hand in Settings. Each one has a builder that
 * produces a Meta-ready payload, so a missing template can be created
 * and submitted with a single tap instead of being retyped.
 *
 * Kept in one place because these were previously reachable only from
 * whichever screen happened to need them: the property-details template
 * could only be submitted from a panel in Radar that appears when a send
 * has already failed, which is a bad time to discover it is missing.
 */

import type { TemplatePayload } from '@/lib/whatsapp/template-validators';
import type { LanguageCode } from '@/lib/languages';
import type { EngineTemplateKey } from '@/lib/whatsapp/template-copy';
import {
  buildPropertyAlertTemplatePayload,
  PROPERTY_ALERT_TEMPLATE_NAME,
} from './property-alert-template';
import {
  buildPropertyEnquiryPhotosTemplatePayload,
  PROPERTY_ENQUIRY_PHOTOS_TEMPLATE_NAME,
} from './property-enquiry-photos-template';
import {
  buildListingAccessTemplatePayload,
  buildLocationRevealTemplatePayload,
  LISTING_ACCESS_TEMPLATE_NAME,
  LOCATION_REVEAL_TEMPLATE_NAME,
} from './location-reveal-template';
import {
  buildLocationConsentTemplatePayload,
  buildLocationOwnerDecisionTemplatePayload,
  LOCATION_CONSENT_TEMPLATE_NAME,
  LOCATION_OWNER_DECISION_TEMPLATE_NAME,
} from './location-request-templates';
import {
  buildInventoryUpdateTemplatePayload,
  PROPERTY_SELECTION_UPDATE_TEMPLATE_NAME,
} from './inventory-update-template';
import {
  buildEnquiryFollowupTemplatePayload,
  ENQUIRY_FOLLOWUP_TEMPLATE_NAME,
} from './enquiry-followup-template';
import {
  buildEnquiryNoticeTemplatePayload,
  ENQUIRY_NOTICE_TEMPLATE_NAME,
} from './enquiry-notice-template';
import {
  buildListingAvailabilityTemplatePayload,
  LISTING_AVAILABILITY_TEMPLATE_NAME,
} from './listing-availability-template';
import {
  buildJourneyCheckinTemplatePayload,
  JOURNEY_CHECKIN_TEMPLATE_NAME,
} from './journey-checkin-template';
import {
  buildTimelineAskTemplatePayload,
  buildFollowupReminderTemplatePayload,
  TIMELINE_ASK_TEMPLATE_NAME,
  FOLLOWUP_REMINDER_TEMPLATE_NAME,
} from './timeline-ask-template';
import {
  buildPurchaseProgressTemplatePayload,
  PURCHASE_PROGRESS_TEMPLATE_NAME,
} from './purchase-progress-template';
import {
  buildAnnouncementTemplatePayload,
  ANNOUNCEMENT_TEMPLATE_NAME,
} from './announcement-template';
import {
  buildPostCallOpenerTemplatePayload,
  POST_CALL_OPENER_TEMPLATE_NAME,
} from './post-call-template';
import {
  buildRequirementReviewTemplatePayload,
  REQUIREMENT_REVIEW_TEMPLATE_NAME,
} from './requirement-review-template';

import {
  buildShareFeedbackTemplatePayload,
  SHARE_FEEDBACK_TEMPLATE_NAME,
} from './share-feedback-template';
import {
  buildNumberChangeTemplatePayload,
  NUMBER_CHANGE_TEMPLATE_NAME,
} from './number-change-template';
import {
  buildPortfolioAccessTemplatePayload,
  PORTFOLIO_ACCESS_TEMPLATE_NAME,
} from './portfolio-access-template';
import {
  buildPortalAgentInviteTemplatePayload,
  buildPortalInviteTemplatePayload,
  PORTAL_AGENT_INVITE_TEMPLATE_NAME,
  PORTAL_INVITE_TEMPLATE_NAME,
} from './portal-invite-template';
import {
  buildProjectShareTemplatePayload,
  PROJECT_SHARE_TEMPLATE_NAME,
} from './project-share-template';

export interface EngineTemplateDef {
  name: string;
  label: string;
  /** What breaks while this template is missing. */
  whyItMatters: string;
  /** The copy key this template's translations live under. */
  copyKey: EngineTemplateKey;
  /**
   * Meta keys a template on (name, language) and treats each pair as
   * its own registration, so one definition builds every variant —
   * the language decides the body, footer and button wording.
   */
  build: (origin: string, language: LanguageCode) => TemplatePayload;
}

export const ENGINE_TEMPLATES: EngineTemplateDef[] = [
  {
    name: REQUIREMENT_REVIEW_TEMPLATE_NAME,
    copyKey: 'requirement_review',
    label: 'Requirement review',
    whyItMatters:
      'Asks a buyer to verify property types, locations and budget when the 24-hour window is closed. Their reply opens the pre-filled requirements form.',
    build: (_origin, language) =>
      buildRequirementReviewTemplatePayload(language),
  },
  {
    name: PROPERTY_ALERT_TEMPLATE_NAME,
    copyKey: 'property_alert',
    label: 'Property details',
    whyItMatters:
      'Sends a listing to a buyer who is outside the 24-hour window — Match Radar alerts, share-property and the buyer digest all fall back to it.',
    build: buildPropertyAlertTemplatePayload,
  },
  {
    name: PROPERTY_ENQUIRY_PHOTOS_TEMPLATE_NAME,
    copyKey: 'property_enquiry_photos',
    label: 'Property photos',
    whyItMatters:
      'Photo-first property share to a buyer outside the 24-hour window — the Utility replacement for Marketing image templates that error 131049 silently drops.',
    build: buildPropertyEnquiryPhotosTemplatePayload,
  },
  {
    name: LOCATION_REVEAL_TEMPLATE_NAME,
    copyKey: 'location_reveal',
    label: 'Location reveal',
    whyItMatters:
      'Delivers an approved exact-location request to a seeker who asked from the public showcase.',
    build: buildLocationRevealTemplatePayload,
  },
  {
    name: LISTING_ACCESS_TEMPLATE_NAME,
    copyKey: 'listing_access',
    label: 'Listing access approved',
    whyItMatters:
      'Delivers an approved listing-access request with the right wording: full photos, address and map pin for 7 days. Until it is approved, those approvals go out on Location reveal, which describes a 48-hour exact-location link.',
    build: buildListingAccessTemplatePayload,
  },
  {
    name: LOCATION_CONSENT_TEMPLATE_NAME,
    copyKey: 'location_consent_request',
    label: 'Location consent request',
    whyItMatters:
      'Lets a co-broker approve or decline a protected location or listing-access request outside the 24-hour window.',
    build: (_origin, language) => buildLocationConsentTemplatePayload(language),
  },
  {
    name: LOCATION_OWNER_DECISION_TEMPLATE_NAME,
    copyKey: 'location_owner_decision',
    label: 'Location owner decision',
    whyItMatters:
      'Lets the listing side approve or reject a protected location or listing-access request outside the 24-hour window.',
    build: (_origin, language) =>
      buildLocationOwnerDecisionTemplatePayload(language),
  },
  {
    name: PROPERTY_SELECTION_UPDATE_TEMPLATE_NAME,
    copyKey: 'inventory_update',
    label: 'Inventory update',
    whyItMatters:
      'Carries an inventory update to a contact with no open service window.',
    build: buildInventoryUpdateTemplatePayload,
  },
  {
    name: ENQUIRY_FOLLOWUP_TEMPLATE_NAME,
    copyKey: 'enquiry_followup',
    label: 'Enquiry status',
    whyItMatters:
      'Re-engages imported portal leads whose original listing expired — a status notice asking for their latest requirement, with buttons to update preferences or close the enquiry.',
    build: (_origin, language) => buildEnquiryFollowupTemplatePayload(language),
  },
  {
    name: ENQUIRY_NOTICE_TEMPLATE_NAME,
    copyKey: 'enquiry_notice',
    label: 'Enquiry notice',
    whyItMatters:
      'The property-anchored version of the enquiry status notice — names the listing the lead enquired about, so the message is specific rather than a form letter. Used for leads whose enquired property is known.',
    build: (_origin, language) => buildEnquiryNoticeTemplatePayload(language),
  },
  {
    name: LISTING_AVAILABILITY_TEMPLATE_NAME,
    copyKey: 'listing_availability',
    label: 'Listing availability',
    whyItMatters:
      'Tells a portal lead whose enquired listing is under contract, off the market or no longer listed that it is not available right now, that we will update them if it becomes available again, and asks for their requirements and budget. Without it, those leads get the enquiry notice, which says the listing is gone for good.',
    build: (_origin, language) =>
      buildListingAvailabilityTemplatePayload(language),
  },
  {
    name: JOURNEY_CHECKIN_TEMPLATE_NAME,
    copyKey: 'journey_checkin',
    label: 'Enquiry check-in',
    whyItMatters:
      'Asks a buyer whether a journey listing is still under consideration when their 24-hour window has closed — the template form of the check-in the Journey sheet drafts.',
    build: buildJourneyCheckinTemplatePayload,
  },
  {
    name: TIMELINE_ASK_TEMPLATE_NAME,
    copyKey: 'journey_timeline',
    label: 'Enquiry timeline',
    whyItMatters:
      'Asks a lead who said they would come back with a decision to pick when we should check back, when their 24-hour window has closed — the answer sets the journey plan and files the follow-up to-do automatically. Came back MARKETING; superseded by Enquiry follow-up reminder, which is preferred at send time once approved.',
    build: buildTimelineAskTemplatePayload,
  },
  {
    name: FOLLOWUP_REMINDER_TEMPLATE_NAME,
    copyKey: 'journey_followup_reminder',
    label: 'Enquiry follow-up reminder',
    whyItMatters:
      "The Utility-shaped replacement for Enquiry timeline: states the follow-up date already set on the lead's open enquiry and lets them confirm or move it, the same shape the four approved reminder templates use. Preferred over the Marketing row as soon as Meta approves it.",
    build: buildFollowupReminderTemplatePayload,
  },
  {
    name: PURCHASE_PROGRESS_TEMPLATE_NAME,
    copyKey: 'purchase_progress',
    label: 'Purchase progress',
    whyItMatters:
      'Asks a buyer already at legal or registration where the paperwork stands, when their 24-hour window has closed. The only template addressed to a buyer mid-purchase: every enquiry template asserts an open enquiry awaiting a decision and offers to close it, which is false — and destructive — once a token is paid.',
    build: buildPurchaseProgressTemplatePayload,
  },
  {
    name: ANNOUNCEMENT_TEMPLATE_NAME,
    copyKey: 'audio_announcement',
    label: 'Audio announcement',
    whyItMatters:
      "Carries an audio announcement (as a playable video) to contacts outside the 24-hour window — without it, announcements only reach contacts who messaged recently. Marketing category by nature; sends stay opt-in via each contact's update-channel preference.",
    build: buildAnnouncementTemplatePayload,
  },
  {
    name: POST_CALL_OPENER_TEMPLATE_NAME,
    copyKey: 'post_call_options',
    label: 'Post-call options',
    whyItMatters:
      'The first message after a voice call — a phone call does not open the 24-hour window, so without this opener a qualified lead who never messaged in hears nothing after hanging up. Its quick reply opens the window for the matched-listing follow-up.',
    build: (_origin, language) => buildPostCallOpenerTemplatePayload(language),
  },
  {
    name: SHARE_FEEDBACK_TEMPLATE_NAME,
    copyKey: 'share_feedback',
    label: 'Property Share Feedback',
    whyItMatters:
      'Asks a buyer for feedback 30 minutes after sharing a property to refine their requirements.',
    build: (_origin, language) => buildShareFeedbackTemplatePayload(language),
  },
  {
    name: NUMBER_CHANGE_TEMPLATE_NAME,
    copyKey: 'contact_number_update',
    label: 'Number change notice',
    whyItMatters:
      'Tells a contact the brokerage now messages from a different WhatsApp number after a switch in Settings, so the new number is saved and not ignored as unknown. Sent to contacts active in the last 7 days on request, and once ahead of any routine message for 7 days after the switch.',
    build: (_origin, language) => buildNumberChangeTemplatePayload(language),
  },
  {
    name: PORTFOLIO_ACCESS_TEMPLATE_NAME,
    copyKey: 'portfolio_access',
    label: 'Portfolio access',
    whyItMatters:
      "Sends a buyer or owner their Portfolio sign-in link from the contact record when their 24-hour window has closed. Without it, the Portfolio invite can only go out from the agent's personal WhatsApp once the window closes.",
    build: buildPortfolioAccessTemplatePayload,
  },
  {
    name: PORTAL_INVITE_TEMPLATE_NAME,
    copyKey: 'portal_invite',
    label: 'Portal invite',
    whyItMatters:
      "Sends a buyer the account's property portal link from the contact record when their 24-hour window has closed, with the same filter-shortlist-enquire wording as the free-text invite and the attributed link in the button. Without it the closed-window share falls back to the inventory digest template.",
    build: buildPortalInviteTemplatePayload,
  },
  {
    name: PORTAL_AGENT_INVITE_TEMPLATE_NAME,
    copyKey: 'portal_invite_agent',
    label: 'Portal invite (agent view)',
    whyItMatters:
      'The co-broker version of the portal invite: opens the full inventory in agent view and explains forwarding listings with their own share link. Without it an Agent contact gets the buyer wording or the inventory digest.',
    build: buildPortalAgentInviteTemplatePayload,
  },
  {
    name: PROJECT_SHARE_TEMPLATE_NAME,
    copyKey: 'project_share',
    label: 'Project share',
    whyItMatters:
      'Sends a contact a project from the business number when their 24-hour window has closed: the project named with its available listings, price range and configurations, and the public project page on the button. Without it the closed-window project share borrows the listings update template, whose wording is about a selection of properties.',
    build: buildProjectShareTemplatePayload,
  },
];

/**
 * The copy key behind a template NAME, or null when the name is not
 * one of ours.
 *
 * A stored row knows its name and language but not which entry of
 * TEMPLATE_COPY it came from, and every drift comparison needs that.
 * Null for an account-authored template, which has no shipped copy to
 * drift from.
 */
export function engineCopyKey(name: string): EngineTemplateKey | null {
  const match = ENGINE_TEMPLATES.find(
    (t) => t.name.toLowerCase() === name.trim().toLowerCase()
  );
  return match?.copyKey ?? null;
}

/** Fast membership test for "is this one of ours?" — used by the
 *  translation-review gate, which must not require a review for a
 *  template the account wrote itself. */
export const ENGINE_TEMPLATE_NAMES: ReadonlySet<string> = new Set(
  ENGINE_TEMPLATES.map((t) => t.name)
);

/**
 * Engine templates the account has no row for at all. A template that
 * exists but was rejected or is still pending is deliberately not
 * reported here — it is already visible in the list with its status, and
 * re-submitting it is a different action from creating it.
 *
 * Exported for tests.
 */
export function missingEngineTemplates(
  existingNames: readonly string[]
): EngineTemplateDef[] {
  const have = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  return ENGINE_TEMPLATES.filter((t) => !have.has(t.name.toLowerCase()));
}
