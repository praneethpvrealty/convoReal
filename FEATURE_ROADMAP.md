# Feature Roadmap: Real Estate ConvoReal

This document outlines the product vision, active milestones, and future development cycles for the Real Estate ConvoReal platform.

---

## Product Vision

To build the definitive, WhatsApp-first Engine for independent real estate agencies and brokers. The platform combines conversational AI ingestion, smart contact-property matching, automated scheduling, and public showcase sites into a unified, multi-tenant portal.

---

## 🗺️ Product Roadmap

### Known gap: inbound shortlist messages resolve one listing

The showcase shortlist bar sends every shortlisted listing in one WhatsApp
message with its property code. The inbound chain resolves one property
reference per message, so the first code becomes the enquiry and the rest
reach the agent only as text (every listing is still recorded as a Pulse
WhatsApp tap, and a known visitor's shortlist files an enquiry per listing
from the beacon). Multi-listing resolution in the inbound chain is open.

### Known gap: the web app still shortens some contact names

_A §2.8 gap, stated rather than silent._

The mobile app shows every contact name in full (CTM-028). On web only the
Contacts list does: the Inbox list and chat header, contact pickers, share
dialogs, Pulse enquiries, Today and the approval panels still cut a long name
with an ellipsis. Closing it means dropping `truncate` from the name in each and
letting its row wrap.

### Milestone 1: Expected Yield Matching & Location-Agnostic Profiling (DONE)

_Provide flexibility for investors who prioritize yields over location coordinates._

- [x] **Database Expansion**: Add `min_roi` NUMERIC field to `contacts`. (migration 048)
- [x] **UI Preferences**: Create expected min ROI number controls in Contact Forms and Preference Drawers. (`contact-form.tsx`, `contact-detail-view.tsx`)
- [x] **Matching Logic**: Filter properties so `property.roi >= contact.min_roi`. (`src/lib/matching.ts`)
- [x] **Location Agnosticism**: Allow contacts with empty areas or areas containing `'any'` to match properties in any sublocality. (`src/lib/matching.ts`)
- [x] **Scoring Adjustments**: Weight the ROI yield component in matching scoring calculations. (`src/lib/matching.ts`, covered by `matching.test.ts`)

---

### Milestone 2: Interactive Webhook Webflows & Automated Template Management (DONE)

_Reduce chat friction by migrating text conversations into structured WhatsApp buttons and selection flows._

- [x] **Meta Template Sync**: Auto-fetch approved templates from Meta Graph API to sync text layouts, headers, and media options. (`src/app/api/whatsapp/templates/sync/route.ts`)
- [x] **Interactive Buttons**: Replace textual confirmation steps in chatbot flows with Meta Cloud API Interactive Reply Buttons. (`src/lib/whatsapp/meta-api.ts`, used in `chatbot-engine.ts` and `flows/engine.ts`)
- [x] **WhatsApp Interactive Flows**: Buyers fill/update their budget and locality preferences directly inside WhatsApp using native Meta form-screen flows. Endpoint-backed: Flow JSON blueprint + prefill/response mapping (`src/lib/whatsapp/preference-flow.ts`), encrypted data-exchange endpoint with RSA-OAEP/AES-GCM handshake (`src/app/api/whatsapp/flows/endpoint/[accountId]/route.ts`, `src/lib/whatsapp/flow-crypto.ts`), Meta lifecycle (create/upload/publish + key registration) in `src/lib/whatsapp/meta-flow-service.ts`, `nfm_reply` webhook handling + "update my preferences" trigger in `webhook-handler.ts`. (migration 125)
- [x] **Outbound Broadcast Queue**: Implement dynamic retries with exponential backoffs for throttled or failed Meta Graph API outbound requests. (`src/lib/broadcasts/sender.ts:357-401`, migration 075)

---

### Milestone 3: AI PDF Brochures & Customer Analytics (Q4 2026)

_Empower agents to generate high-quality marketing collateral on the fly and track customer engagement._

- [ ] **AI Flyer Customization**: Support custom layout templates for AI-generated flyers (including typography, branding, and color palettes). Partial: `flyer-creator-dialog.tsx` has 3 fixed overlay templates + branding text fields, but no custom typography/color-palette controls.
- [ ] **Brochure Compiler**: Generate downloadable PDF property brochures containing highlights, specs, maps, and agent details. Not started.
- [ ] **Click Tracking**: Encode tracking tokens in shared links (`/showcase/prop-id?c=contact-id`) to notify agents via WhatsApp when a customer opens a listing. Partial: link tokens + open/view events are tracked (`src/lib/pulse/tracker.ts`), but no WhatsApp notification fires on open.
- [ ] **Client Interest Heatmap**: Display match interest scores based on page view durations and images clicked on the showcase portal. Partial: aggregate dwell-time/view-count stats exist (`src/lib/pulse/queries.ts`, `/pulse` page) but no per-contact interest score or true heatmap.

---

### Milestone 4: RERA Registry Integration & Real Estate Portal Sync (Q1 2027)

_Build trust and automate lead generation by integrating external listing platforms and official registries._

- [ ] **Automated RERA Checker**: Automatically check the `rera_projects` table and official state RERA portals when creating a property listing. Display a "RERA Verified" badge on listings. Note: `rera_projects` is currently populated with AI-generated/mocked data (`src/app/api/projects/sync`), not verified against real state registries — no "RERA Verified" badge field exists yet.
- [ ] **Multi-Portal Sync**: Integrate incoming webhooks or scrapers for listings added to MagicBricks, Housing.com, and 99acres, linking them to agent profiles. Note: only inbound _lead-email_ parsing from these portals exists (`src/app/api/leads/email-webhook/*`) — no listing sync.

  **Where this stands, and the cheapest route in.** Ad↔listing identity is now solved: an agent asserts a portal ad id against a listing once (`POST /api/contacts/[id]/portal-link`), and every later lead on that ad resolves exactly, before any scoring (`route.ts:609`). What is missing is _state_: when an ad expires, is edited, or is taken down, nothing tells the Engine — and nothing tells the portal when the listing changes here. There is no public listing API on any of the three portals, so neither direction can be a straight integration.

  Portal → Engine has two channels that already exist, neither of them wired:
  1. **The portals email every listing change.** That mail arrives in the same mailbox as the leads and is deliberately discarded — `checkIsNonLeadEmail()` (`route.ts:167`) matches `listing update` / `property alert` / `price drop` and drops it as "not a lead", which is correct for lead ingestion and wrong for this. The ingest path, IMAP sync, Cloudflare worker and per-account address all exist; what is needed is a second consumer that parses the ad id and updates the `property_portal_listings` row. Push, not poll, and no new integration surface.
  2. **The Chrome extension already harvests the portal dashboard.** `src/lib/portal-import/listing-parser.ts` turns a listing card into a `ParsedListing` that already carries `expiresOn`, `views`, `responses` and a status — and migration 124 already added `views`, `responses`, `last_refreshed_at` and `last_synced_at` to `property_portal_listings`, all currently unwritten. Pointing the harvester at _mapped_ ads rather than only at imports would fill them.

  Engine → portal cannot be automated at all: posting is a manual web form. The most it can be is the Engine noticing divergence and the extension pre-filling the edit.

  **The drift checks are done — they needed neither channel** (Aug 2026, migration 267). `portal_listing_drift()` computes all four kinds in SQL from leads and sync logs already on hand; `GET /api/portals/drift` serves them; a panel on the Inventory page (web) and the Properties tab (mobile) shows each finding with the facts that support it. Stateless by design: fixing the condition clears the row, so there is no dismissal state to go stale. The motivating example flags correctly — PROP-1083 `Archived` with its MagicBricks ad (85514527) still producing leads:
  - [x] mapped ad receiving leads while the listing is Archived or Sold — `withdrawn_stock`, an ad being paid for on withdrawn stock
  - [x] mapped ad past `expires_on` but still receiving leads — `stale_expiry`; the recorded expiry is stale, not the ad
  - [x] mapped ad with no leads well past `expires_on` — `likely_lapsed`; `src/lib/portals/expiry-reminders.ts` nudges but never learns the outcome, this notices it
  - [x] the ad's parsed type/price/area drifting from the listing's — `details_drift`, using the scorer's own tolerances, so a drift means the lead that mapped the ad would no longer look like it (PROP-1083's ad says Commercial Land; the listing is Residential Plot). `email_sync_logs` now carries the quoted ad id next to the parsed enquiry (backfilled from retro-tagged contacts by phone), which is what links "what the ad currently says" to the ad.

- [ ] **Suggest the listing an unmapped ad belongs to**: the unmapped-ads queue (migration 264, `/api/portals/unmapped-ads`) makes the agent find the listing themselves; it should propose it. `src/lib/portal-import/listing-matcher.ts` already scores an external listing against inventory and returns ranked candidates with human-readable reasons — built for the extension's import flow and used by nothing else. Feed it each ad's parsed details, which `email_sync_logs` already stores per lead (`parsed_property_type`, `parsed_location`, `parsed_area_sqft`, `parsed_price`, migration 200), and show the top candidate with its reasons for one-tap confirmation. Two constraints learned from mapping three ads by hand: **propose, never auto-map** — the assertion is the agent's — and **demote the matcher's type gate to a signal on this path**. A portal ad's category is whatever was typed into the portal, sometimes years ago; fed the Commercial Land ad against Residential Plot PROP-1083 the gate returns 0 and would never suggest the right listing, though project, area and price all matched exactly.
- [ ] **Make adding a portal a one-file change**: a fourth portal today is a 12+ file change including a migration. The half built in Aug 2026 is already portal-agnostic and comes free — the ad↔listing mapping and its one-to-one guarantee, the assert-once flow with its retro-tag sweep and conflict refusal, the unmapped-ads queue on both surfaces, exact resolution before scoring, and `contacts.lead_portal` / `lead_portal_listing_id`. None of it knows which portals exist.

  What is per-portal, and where it is pinned: the `PortalKey` union and `PORTALS` meta (`post-kit.ts`); `portalKeyFromSource()`, `ID_RE` and `LEAD_ID_RE` (`listing-identity.ts`); the source if/else chain (`email-parser.ts`); the `isPortalSender` domain regex (`route.ts:149`); the dashboard card parser (`portal-import/listing-parser.ts`); the extension content scripts; and roughly eight UI files naming the three.

  **The `CHECK (portal IN (…))` constraints are the sharpest edge** — migrations 121 and 124 (×2). A new portal's leads fail to insert with a constraint violation rather than degrading to "unknown portal", and it surfaces when the first lead arrives, not at deploy. Replacing them with a lookup table, or dropping them and validating in code against `PORTAL_KEYS`, is worth doing ahead of any other work here.

  Target shape: a registry of one module per portal exporting `{ key, label, senderPattern, leadIdPatterns, urlIdPatterns, parseLead, parseDashboardCard }`, with `PORTAL_KEYS` derived from it rather than hand-written. Adding a portal becomes one file plus one registry line.

  **Do this when a fourth portal is actually on the table, not before.** The three disagree in ways nobody would have predicted — 99acres labels nothing, MagicBricks writes the id mid-sentence after a comma, Housing's URLs carry a slug its emails never quote — so an interface designed without a fourth portal's real mail in hand will fit it badly. The `__fixtures__` folder is what should tell you the interface. Attribution already reads the sender, which is the one signal every portal has, so a new portal needs its domain added to one pattern rather than a new mechanism.

- [ ] **Duplicate Listing Checker**: Run semantic checks on titles, locations, and images to detect duplicate listings added by different agents.

---

### Milestone 5: Visual Pipelines & Financial Forecasting (Q2 2027)

_Turn matches into closed deals with a visual sales pipeline, commission management, and dashboard reporting._

- [x] **Visual Kanban Deals Board**: Drag and drop deals across pipeline stages (`Lead`, `Site Visit`, `Negotiation`, `Closed`). (`src/components/pipelines/pipeline-board.tsx`, @dnd-kit)
- [ ] **Brokerage & Commission Splits**: Track expected brokerage commissions, agent splits, and referrer payout splits. Partial: brokerage tracking (percent + amount) is built (migration 040), but agent-split/referrer-payout calculation is not.
- [ ] **Analytics Dashboard**: Graph monthly closed deal values, conversion rates per agent, and top-yielding marketing templates. Partial: `pipeline-analytics.tsx` shows per-pipeline totals only, no per-agent conversion rates or template performance.
- [ ] **Multi-Number Support**: Enable agencies to configure separate WhatsApp numbers for different agents, while maintaining tenant isolation. Blocked: `whatsapp_config` has a `UNIQUE(account_id)` constraint (migration 017); a `multi_number` billing-plan gate exists as a stub but nothing calls it yet.

---

### Milestone 6: Public API & MCP Access (Q3 2027)

_Let a workspace be reached from outside the app — by an AI client, an automation platform, or a partner script._

- [x] **Per-Account API Keys**: Long-lived, revocable, scoped (`read` / `write`) credentials for non-browser clients. Only the SHA-256 hash is stored; the plaintext is shown once. (migration 256, `src/lib/auth/api-keys.ts`, `src/app/api/account/api-keys/`)
- [x] **Versioned `/api/v1` Surface**: Fifteen account-scoped endpoints over inventory, contacts, matching, Match Radar, deals, agenda, notes, to-dos and the Portfolio rollups. Service-role client under explicit `account_id` scoping, the same posture as the Den and buyer portals. (`src/app/api/v1/`, `src/lib/v1/`)
- [x] **MCP Server**: Standalone stdio server exposing 16 tools to MCP clients such as Claude Desktop, including both directions of the matching engine. (`mcp/`)
- [x] **Portfolio Rollups**: Agency-side view of the owner and buyer portals — how much owner stock is still sellable and what it is worth, buyer budget distribution (average, median, range), bid and shortlist activity. SQL aggregates scoped through the account's own `den_contact_links` / `buyer_contact_links`, so a portal identity the account has not linked is unreachable. (migration 257, `src/lib/v1/portfolio.ts`, `src/app/api/v1/portfolio/`)
- [x] **API Keys Settings UI (web)**: Create, list and revoke keys from Settings → API Keys. Admin+ and Agency-plan gated, matching the server. The secret is shown once, read-only is the default, and revoked keys stay listed so the record survives. (`src/components/settings/api-keys-tab.tsx`)
- [x] **Portfolio Value (owner side)**: Each owner property shows its value by source — the owner's own figure, guidance value, and a market range from the anonymized market cells — with a portfolio total on web and mobile. (`src/lib/den/value.ts`, `src/lib/market/valuation.ts`, `/api/den/value`)
- [ ] **Market range coverage**: The range needs five priced comparables per locality from agencies that share data; production has none yet (2 of 17 accounts share, no cell clears the 5-account floor). Closing it means more agencies opting in or a licensed per-sq.ft dataset — not a code change.
- [ ] **Partner referral reporting**: `den_users.referral_source` is recorded from `/den/login?ref=<partner>` but has no admin view yet, and the mobile app's own Portfolio sign-in carries no partner link (the link is a web link).
- [ ] **Partner API for Portfolio**: No owner-consented, partner-keyed read of a portfolio value exists; to be shaped around a named partner's integration.
- [ ] **API Keys Settings UI (mobile)**: Not built — a §2.8 gap, stated rather than silent. The mobile app has no account-administration surface at all today (no Members, Teams, Billing or Routing), so API keys would be the first of its kind and needs a Settings shell to live in rather than a one-off screen. Deferred with the rest of that surface.
- [ ] **Quick add in the requirements client picker (web and mobile)**: Not built on either surface (CTM-023). The requirement editor must load a contact's saved brief before it is edited, and a quick-added or duplicate-matched contact is not in the loaded list, so saving would overwrite it. Add the contact from Contacts first.
- [ ] **WhatsApp bot settings (mobile)**: Not built — a §2.8 gap, stated rather than silent. Auto-Qualify Lead Replies, Quote the Seller's Final Price and Rescue Stuck Conversations (`whatsapp_config.rescue_stuck_threads`, INB-056) are toggled only on web (`src/components/settings/other-settings.tsx`); the bot behaviour itself is server-side and applies to every surface. Belongs with the mobile account-administration shell above.
- [ ] **Embedded Signup, the rest**: One-click connection of a new WhatsApp number is built behind `WHATSAPP_ESU_ENABLED` (WAN-008). Not built: Coexistence (keeping the WhatsApp Business app on the same number), pre-filled business details in Meta's pop-up, seeding the standard templates after connection, and the `account_update` webhook a Tech Provider subscribes to. Web only by design: the mobile setup checklist opens the web WhatsApp settings. See `docs/embedded-signup-plan.md` §0.
- [x] **Hosted Remote MCP**: OAuth 2.1 with dynamic client registration at `/api/mcp`, so a workspace can be connected from Claude as a custom connector without running a local process. Consent at `/oauth/authorize`, owner or admin only; connected apps are listed and disconnected under Settings → API Keys. (`src/app/api/mcp/`, `src/lib/auth/oauth/`, `mcp/src/http.ts`, MCP-001 to MCP-003)
- [ ] **Connector directory listing**: Submitting the hosted connector to Anthropic's directory needs a public privacy policy and support page, a reviewer test workspace on the Agency plan, and the submission itself. Not a code change.
- [x] **Connected apps (mobile)**: More → Connected apps shows the connector URL, lists the connected apps and disconnects one, through the same `/api/account/connected-apps` routes as web. The consent screen is a browser page and works on a phone. (`mobile/app/(app)/connected-apps.tsx`)
- [x] **Rate Limiting Across Instances**: `src/lib/rate-limit.ts` now counts in Redis when `REDIS_URL` is set, so one budget is shared by every serverless instance instead of one per instance. INCR and the expiry are a single Lua script; a Redis failure degrades to the in-process counter rather than removing the limit or 429-ing everything. `checkRateLimit()` became async and all 155 call sites were migrated. Without `REDIS_URL` the old in-memory behaviour is unchanged, so a self-hoster needs no Redis.
- [x] **Multi-Request Voice Notes & Teammate Updates**: A dictated note is no longer capped at one outcome. `parseEventsFromInput` returns every request the model found, and the WhatsApp owner path files each one, so "send Sharan the update on the Kusumaraju meeting, and remind me to follow up after a week" produces both a sent update and a to-do instead of only the to-do. The new `notify` intent delivers to a resolved teammate through `createNotification` (bell + push + their own WhatsApp) rather than writing a calendar row. (`src/lib/calendar/event-parse.ts`, `src/lib/calendar/whatsapp-scheduler.ts`, `teammate_update` in `src/lib/notifications/events.ts`)

---

### Milestone 7: Voice Agent Telephony (Planned — see `docs/voice-agent-integration-plan.md`)

_Answer and qualify phone leads with Sarvam Voice Agents — telephony is the one lead channel the platform does not cover today._

- [x] **Post-call webhook ingestion**: `POST /api/webhooks/voice-agent` find-or-creates the contact, journals the call (`contact_call_logs.source = 'voice_agent'`, idempotent on the provider's call id), stamps the inbox thread preview, and fires `new_contact_created` automations. (migration 269, `src/app/api/webhooks/voice-agent/route.ts`)
- [ ] **Per-account configuration**: `voice_agent_config` table + Settings → Integrations UI on web **and** mobile (§2.8), replacing the global `VOICE_AGENT_WEBHOOK_TOKEN` with per-account secrets. Not started.
- [x] **Qualification call campaigns**: broadcast-style outbound calls to a listing's enquirers ("is ₹14.7 Cr within your budget?") — recipients seeded from `contact_property_inquiries`, editable per campaign; stated budget/areas written back over the inferred ones and the contact retagged, so matching can propose alternatives. Server side: migration 270, `src/app/api/voice-campaigns/`, `/api/cron/voice-campaigns` dispatcher, `src/lib/voice/` with a provider-pluggable dialer (`VOICE_CALL_PROVIDER=custom` routes calls to any HTTP bridge as a Sarvam outage/pricing hedge) and webhook writeback with opt-out + Qualified/Budget Mismatch tags. UI on both surfaces (§2.8): web as the "Voice Calls" tab on `/broadcasts` (`voice-campaigns-content.tsx`), mobile under More → Marketing (`mobile/app/(app)/voice-campaigns.tsx` + `voice-campaign/[id].tsx`, shared logic in `mobile/lib/voice-campaigns.ts`). Credit-gated per dial attempt (`voice_campaign_call` = 25 cr, auto-refunded when the call never connects — `docs/credits-policy-voice-campaign-call.md`), price disclosed on both surfaces. One stated sub-gap: editing an existing campaign's `agent_ref` is web-only (the mobile detail screen says so inline).
- [x] **Audio announcements + reminder channel preference**: announcements as WhatsApp audio inside the 24-hour window, as a TTS video-header template outside it (no audio template format exists — reuses the listing-video TTS/ffmpeg pipeline), or as a call; `contacts.preferred_update_channel` chooses per contact, editable web + mobile (§2.8). Partial: migration 271, the preference field + contact-form controls on both surfaces, the worker TTS→opus generation pipeline (`src/lib/voice/announcement-worker.ts`, 5 cr per render, refunded on failure), and the create/list/send APIs (`src/app/api/announcements/`) with preference- and window-aware per-recipient dispatch through the inbox-persisting sender. Announcements UI ships on both surfaces: the "Announcements" tab on `/broadcasts` (web) and More → Marketing → Audio announcements (mobile) — create with language picker and price disclosure, generation status, preference-aware send with per-run result summaries (audio preview web-only). Closed-window path shipped: the worker packages each note as an mp4 (migration 273) and sends fall back to the `announcement_video_notice` VIDEO-header engine template (renamed from `audio_announcement_notice`, which stays as an approved fallback) for audio-channel recipients once approved (`video_template` count; `skipped_window` until then). Reply-button capture shipped: `POST /api/contacts/[id]/ask-update-channel` + `updch:*` control replies set the preference from a tap, reachable from the contact form on both surfaces. Reminder calls shipped with Phase B (contacts preferring calls get appointment reminders as voice-agent calls, WhatsApp fallback on any failure). Reminder audio shipped: the reminder cron queues a per-reminder TTS job (`src/lib/voice/reminder-audio.ts` + `-worker.ts`, migration 276 opt-in on the Voice settings card, 2 cr per note refunded when it never lands) for audio-preferring contacts with an open 24-hour window, spoken in the contact's language, template fallback on every failure path.
- [x] **Per-account voice configuration (Phase B)**: `voice_agent_config` (migration 274) — per-account webhook token (global env token now a deprecation fallback), default `agent_ref` used by campaigns and reminder calls, active + reminder-call opt-ins; Settings → WhatsApp → Voice card on web (`voice-agent-card.tsx`, `/api/voice-config`). Mobile settings surface is a stated §2.8 gap with the other account-admin screens. Appointment reminders honour `voice_call` preference via `src/lib/voice/reminder-call.ts` (charged per attempt, refunded on start failure, WhatsApp fallback).
- [x] **Voice preference intake → matching (Phase E)**: the webhook's `requirement` block carries the stated budget range (`budget_min`/`budget_max`) onto the contact, and every call that states a requirement fires `generateMatchEventForContact` — the same Match Radar hook the public requirements form uses — so phone-only leads flow into ranking, Radar events and the existing digests with no agent typing.
- [x] **Post-call WhatsApp follow-up** (built — `docs/post-call-followup-plan.md`): what the lead receives after a call ends, decided by an explicit `disposition` the agent reports (or derived from the qualification block). Playbooks are `(flow_kind, disposition) → actions` in pure TS (`src/lib/outreach/playbooks.ts`), dispatched through one gate (`src/lib/outreach/dispatcher.ts`: opt-outs, window state, `canSendToEveryLead()`, dedupe, skip reasons recorded). One Utility opener template (`post_call_options`, engine template in all 7 languages) whose quick-reply tap opens the 24-hour window; the matched-listing shortlist rides free-form behind it. `outreach_followups` (migration 281) carries dated re-engagement for `not_now`, swept hourly by `/api/cron/outreach-followups`. Flow-agnostic: owner onboarding is a second `flow_kind` awaiting only a playbook. Server-side feature — no UI surface, so §2.8 does not bite.
- [x] **Call analytics**: the "Call Analytics" tab on `/broadcasts` — volume/connect-rate/duration tiles, calls-per-day chart, outcome split, disposition table with follow-up sent/opened counts, and the follow-up funnel with visible skip reasons. SECURITY DEFINER RPCs (migration 282) behind `GET /api/calls/analytics`. Mobile gap stated below.

---

### Deferred: the mobile stage wheel turning full circle

The web Deals board's stage wheel is a ring: the last stage sits left of the
first, each heading chip turns with its column, and a grab anywhere on it, a
horizontal scroll, a chip, the arrows or the arrow keys all turn it
(TXW-027). The mobile strip (`mobile/components/stage-wheel.tsx`) already
swipes, centres the active stage and wraps through its arrows, but it is a
native snapping scroll view that stops at either end, so the first stage
shows nothing on its left. Closing the gap means driving its offsets from
the same ring maths (`wheelSlotOffset`) through a pan gesture instead of
the scroll view. Deferred as a separate mobile change.

### Deferred: dictating a teammate update from web or mobile

_A §2.8 gap, stated rather than silent._

- [ ] **Notify intent in Smart Add (web + mobile)**: Speaking or typing "tell Sharan the visit is off" sends the update only through the WhatsApp owner chatbot. The _receiving_ half is already at full parity — `createNotification` fans out to the in-app bell on web, Expo push on mobile, and the teammate's own WhatsApp, and the new `teammate_update` toggle ships in Settings → Notifications on both surfaces. What is missing is the sending half in Smart Add (`src/components/calendar/smart-add-bar.tsx`, `mobile/components/voice-scheduler.tsx`): both render one confirm card built around a date, a contact and a property, with no recipient field and no send action. `/api/ai/parse-event` therefore downgrades a `notify` draft to a `task`, so the request lands on the speaker's own list rather than vanishing. Closing it means a recipient row on the confirm card and a route that performs the send.

### Deferred: lead re-engagement on mobile

_A §2.8 gap, stated rather than silent._

- [ ] **Re-engagement tab (mobile)**: The web dashboard's Re-engagement tab (`src/app/(dashboard)/reengagement/reengagement-content.tsx`, table in `src/components/reengagement/reengagement-outcome.tsx`) has no mobile screen. The lead order is chosen by the `reengagement_leads` function (`p_sort`, passed by `loadReengagementLeads` in `src/lib/reengagement/queries.ts`), so a mobile screen sorts by sending the same parameter, and its helpers (`nextLeadSort`, `leadSortDirection`, `maskPhoneLastFour`, `allLeadsMatched` in `src/lib/reengagement/funnel.ts`) are pure, so it can import them through `@shared/` once it exists.

### Deferred: custom-field broadcast audiences on mobile

_A §2.8 gap, stated rather than silent._

- [ ] **Broadcast composer audiences (mobile)**: The web wizard can target a custom-field match; `mobile/app/(app)/broadcast-new.tsx` offers All contacts, By tag and a pasted list of numbers (parsed by the shared `src/lib/broadcasts/csv-audience.ts`). Both surfaces already count through `POST /api/broadcasts/audience-count`, which accepts every audience type, so closing the gap is a composer UI on mobile with no new rule.
- [ ] **Broadcast composer discard confirm (mobile)**: The web wizard warns before leaving with a message, audience or name in it (UIX-056); `mobile/app/(app)/broadcast-new.tsx` has no `usePreventRemove` guard yet. Closing it is the `Discard changes?` pattern `appointment-new.tsx` already uses.

### Deferred: account administration on mobile

_§2.8 gaps, stated rather than silent. They share one root cause: the mobile app has no account-administration surface at all (no Members, Teams, Billing, Routing or Settings shell), so each of these would be the first of its kind rather than a screen added to an existing section._

- [ ] **Owner details request wording (mobile)**: The per-account editor for the seller intake message ships on web only (Settings → WhatsApp → Owners). The _message itself_ is at full parity — the mobile sheet reads the same saved wording through `GET /api/owners/details-request/settings` and sends through the same route — so an account that customises it on web sees the change on the phone immediately. Only the editing UI is missing. (migration 262, `src/components/settings/owner-details-request-card.tsx`)
- [ ] **API Keys Settings UI (mobile)**: See Milestone 6. Same root cause, same deferral.
- [ ] **WhatsApp connection + saved numbers (mobile)**: the Settings → WhatsApp connection screen, and with it the "Saved numbers" card that switches the live number without a PIN (`src/components/settings/whatsapp-number-profiles.tsx`) and the "Number changed" card that notifies recent contacts (`whatsapp-number-change-card.tsx`, `GET /api/whatsapp/number-change`, `POST /api/whatsapp/number-change/notify`), ships on web only, as does the per-number auto-reply switch on the same card (`auto_reply_enabled` / `auto_reply_message` via `PATCH /api/whatsapp/config/profiles`). The precursor notice and the retired-number auto-reply themselves run in the dispatcher and the webhook handler, and so reach every surface. The logic is fully mobile-reachable — `GET`/`PATCH`/`DELETE /api/whatsapp/config/profiles` and `POST /api/whatsapp/config/profiles/[id]/activate` are bearer-auth routes over `src/lib/whatsapp/number-profiles.ts` — so closing the gap is one settings screen consuming them. Same root cause, same deferral.
- [ ] **Call Analytics UI (mobile)**: the Call Analytics tab (Milestone 7) ships on web only. The logic is fully mobile-reachable — `GET /api/calls/analytics` is a bearer-auth API route returning the whole camelCase bundle — so closing the gap is one screen consuming it; there is no mobile analytics/chart surface yet to add it to.
- [ ] **WhatsApp template setup (mobile)**: creating and submitting the Engine's own templates — every entry in `ENGINE_TEMPLATES` (`src/lib/whatsapp/engine-templates.ts`), most recently `listing_availability_notice` — ships on web only (Settings → Templates, `src/components/settings/template-manager.tsx`); the mobile broadcast screen sends users to the web app to submit one. The templates themselves are at full parity once approved: every sender that uses them runs on the server, so an account that submits from web gets the behaviour on both surfaces. Same root cause, same deferral: closing it means a mobile template list that offers the missing Engine templates and submits them through the same API the web manager uses.
- [ ] **Owner Property Digest settings and templates (mobile)**: the digest frequency and the one-click submit of its templates — `owner_digest_consent`, `owner_property_digest` and, most recently, `owner_digest_intro_consent`, the consent ask that introduces the owner's agent and agency by name (INB-064) — ship on web only (Settings → Owner Property Digest, `src/components/settings/owner-digest-card.tsx`). The messages themselves are composed and sent on the server, so an account that submits from web gets the introduction on both surfaces. Same root cause, same deferral.
- [ ] **Invoice Settings UI (mobile)**: the issuer block an invoice prints — legal name, RERA, PAN, GSTIN, default GST rate and posture, bank details, signature — is editable on web only (Settings → Invoicing). Same root cause, same deferral. The per-invoice **Charge GST** toggle itself is at full parity, so a mobile agent can raise an invoice with or without tax; what they cannot do is set up the issuer GSTIN or default rate that a taxed invoice prints, which an admin does once on web. `GET`/`PUT /api/invoice-settings` is already bearer-auth, so closing the gap is one screen consuming it. (`src/components/settings/invoice-settings-card.tsx`)

---

### Deferred: projects on mobile

_A §2.8 gap, stated rather than silent._

- [ ] **Project photos, brochure and map pin on mobile** (`src/components/inventory/project-form-dialog.tsx`): mobile lists projects with their details and units (PRP-075), adds a listing to a project (PRP-076), creates a project from a listing with an online lookup of its details (PRP-077) and edits a saved project's details (`mobile/app/(app)/project-new.tsx`, PRP-078). A project's photos, brochure and shared map pin are still web only, as is ticking many units at once from the project side.
- [ ] **New project from a listing on web**: web creates a project from Inventory → Projects and then ticks its units; it has the same online lookup and fields but no "New project from this listing" entry on a listing itself. Closing it means a listing menu item that opens the project form prefilled and posts to `POST /api/inventory/projects` with the listing's id.
- [ ] **The right RERA number on each unit**: a project lists every registration with what it covers (PRP-079), but a listing does not yet show the one that applies to it. Closing it means recording which towers or phase each registration covers in a form a unit's `tower` can be matched against, on web and mobile alike.
- [ ] **Project photos from the web**: the online lookup returns text only. Fetching a builder's photos means copying images the brokerage has no licence for, so photos stay an upload.

---

### Deferred: portal posting on mobile

_Posting to a portal is desktop-only by design, not a missing feature: it runs through the Chrome extension, which phone browsers cannot run. What remains is the record-keeping around it, stated rather than silent._

- [ ] **Portal ad ids on mobile** (`src/components/inventory/portal-post-dialog.tsx`, the `99 / MB / H` badges in `src/components/inventory/property-list.tsx`): recording where a listing is advertised, and the portal's own ad id for it, ships on web only. Mobile has no portal surface at all — posting is a copy-paste flow into the portals' own web forms, assisted by the Chrome extension, so the dialog grew where the work happens. What _is_ at parity is the part that matters for lead accuracy: the unmapped-ads queue and the one-tap assertion from a lead both run on the phone (`mobile/components/unmapped-portal-ads.tsx`), reading the same `unmapped_portal_ads` and `POST /api/contacts/[id]/portal-link`. So an agent can map every ad from mobile; they just cannot see or edit the ad id from the listing itself. Closing it means a read-only portal section on the mobile property screen, plus the ad-id editor.
- [x] **Fixing a portal-ad mismatch from mobile** (`mobile/components/portal-drift-panel.tsx`, `mobile/components/portal-expiry-sheet.tsx`): closed. Each drift finding offers **Update portal listing**, which opens the portal listings sheet to change an expiry date or mark the ad removed, then refreshes the banner. This is the same record-keeping the web Post to Portals dialog does after a post.

---

### Deferred: follow-up radar, layers 2 and 3

_The shipped slice (auto-heat + the daily WhatsApp follow-up card, `src/lib/contacts/auto-heat.ts` and `src/lib/contacts/follow-up-nudges.ts`) covers detection and the agency-side reminder. What it deliberately does not do yet:_

- [ ] **Commitment capture**: a lead's own callback promise ("we can talk whenever", "will call you Monday") should create a follow-up to-do with a parsed due date — the machinery exists in `handleClientFollowupReply` and `event-parse.ts`, it is just never triggered from an inbound lead message. Until then such a lead is only caught by the generic 48h-silence radar.
- [ ] **Automatic client check-ins**: today the bot only messages the lead when the agent taps 💬 Check in on the card. A per-account opt-in could let the radar check in on its own after N quiet days, under the same caps (one per lead per week, stop after two unanswered, honours STOP).
- [ ] **Escalation to the owner**: a card the assigned agent leaves untouched for 48h should notify the account owner. Needs per-card action tracking on `follow_up_nudges`.

---

### Deferred: parties, what stages 1–3 left out

_A party is several people on one requirement — a couple buying together, or two or three people from one firm (migration 288, `src/lib/contacts/parties.ts`). Stage 1 shipped the model, manual linking and dedup of the two WhatsApp cards. Stage 2 made `getMatchingContacts` collapse to one row per deal when a caller passes a party index, and wired it into Match Radar events and the buyer digest. Stage 3 added suggestions (`src/lib/contacts/party-suggestions.ts`, migration 289) from signals already in the book. What is still open:_

- [ ] **Match counts and share dialogs still list people, not deals**: dedup is opt-in per caller by design — a share dialog _should_ offer a husband and wife separately, since you may want to send to both. But the inventory match count (`src/app/(dashboard)/inventory/inventory-content.tsx`) and the property match list are counting deals and should pass the party index. They are client components with no party map in hand; closing this means loading it alongside contacts, or moving the count server-side.
- [ ] **Suggestions are per contact, not a queue**: they surface on the contact you have open (`party-panel.tsx`). There is no account-wide "these look like parties" review screen the way there is for duplicates. The API (`/api/contacts/[id]/party/suggestions`) is already the whole rule; a queue is a second consumer of it.
- [ ] **Party editing on mobile (§2.8)**: the mobile contact screen shows who a contact buys with, read-only (`BuysWithRow` in `mobile/app/(app)/contact/[id].tsx`), and every behavioural rule is server-side so both surfaces already dedup identically. Linking, unlinking and suggestions ship on web only; closing the gap means a native picker over the same routes, which already accept mobile bearer tokens.

---

### Deferred: automation and flow insight on mobile

_A §2.8 gap, stated rather than silent. Building and editing automations and flows is web-only by design today (the canvas and step builder need a desktop pointer), and the mobile Automations screen (`mobile/app/(app)/automations.tsx`) lists automations with an on/off switch and lists flows read-only. What it does not have:_

- [ ] **Automation logs (mobile)**: the per-automation execution log on web (`src/app/(dashboard)/automations/[id]/logs/page.tsx`) — status filter, step results, links to the contact and the chat — has no mobile screen. It reads `automation_logs` and `conversations` under RLS, so a mobile screen can run the same reads.
- [ ] **Automation analytics (mobile)**: the Analytics tab (`src/app/(dashboard)/automations/analytics-content.tsx`) — runs, success rate with waiting runs excluded, flow completion and the node funnel — is web-only. The numbers come from the `automation_analytics`, `flow_analytics` and `flow_node_funnel` functions and the funnel order from `src/lib/flows/funnel-order.ts`, which is pure and can be imported through `@shared/`.
- [ ] **Flow runs (mobile)**: the run history at `/flows/[id]/runs` is web-only; `GET /api/flows/[id]/runs` already accepts the mobile bearer token.
- [ ] **Flow activate / pause (mobile)**: turning a flow on or off goes through `POST /api/flows/[id]/activate`, which already accepts the mobile bearer token, but mobile lists flows without a switch. Closing it means the same switch the automation rows have, showing the activation issues the route returns.

---

### Deferred: Ads on mobile

_A §2.8 gap, stated rather than silent._

- [ ] **Ads screen (mobile)**: the web Ads page (`src/app/(dashboard)/ads/ads-content.tsx`) has no mobile screen. The minimum a phone needs is the campaign list with spend and New contacts, pause and resume, and the daily budget on a spending ad, because an agent who sees money going out should be able to stop it without a laptop. All of it is mobile-reachable already: `GET /api/meta-ads/campaigns` returns the rows plus the connection state, and `PATCH /api/meta-ads/campaigns/[id]` takes `pause`, `resume`, `archive` and `set_budget`, both behind bearer-auth role checks. Money formatting is `formatAdMoney` in `src/lib/meta-ads/format.ts` and the per-ad lead count is `leadCountsByAd` in `src/lib/meta-ads/lead-counts.ts`, both pure, so a mobile screen imports them through `@shared/` once it exists. Connecting Meta (the OAuth redirect and the ad account and Page choice in Settings → Ads) stays web-only, as a browser-bound flow.

---

### Deferred: the referrer picker on mobile

_On web, a contact's Reference field suggests existing contacts as you type and links the one you pick (`referrer_contact_id`), through a bounded server-side search (`searchReferrerCandidates` in `src/lib/contacts/detail-queries.ts`). Mobile edits Reference as free text only, so a referrer typed there never links to a contact._

- [ ] **Referrer suggestions on mobile (§2.8)**: the mobile contact edit (`mobile/app/(app)/contact/[id].tsx`) needs the same search (account-scoped, name, second name or phone, current contact excluded, five results in name order) and to write `referrer_contact_id` on pick, the way `referrerFields` already clears it when the text changes.

### Deferred: web inbox and contacts error states on mobile

_The web template picker, requirements list and inbox gained retryable error states and truncation notices (UIX-012, UIX-013). Mobile already pages its inbox and searches it on the server (UIX-009); two pieces still trail web._

- [ ] **Template picker load failure on mobile (§2.8)**: `mobile/components/template-picker.tsx` shows No approved text templates when the query fails; it should show a Retry instead, and list a template's button titles in its preview the way the web picker does.
- [ ] **Requirements truncation on mobile (§2.8)**: `GET /api/requirements` now returns the newest 1000 with an `X-Total-Count` header; `mobile/lib/requirements.ts` should read it and show `requirementsTruncationNotice` from `src/lib/requirements/list-limit.ts` (dependency-free, importable through `@shared/`).

### Deferred: AI descriptions and listing document requests on mobile

_The mobile property screen said "the full sharing flows live on the web for now" long after sharing, broadcasting and the product card reached mobile. Its footnote now names only what is still web-only._

- [ ] **AI listing descriptions on mobile (§2.8)**: the web property form writes a description through `POST /api/ai/generate-description`; the mobile editor has no counterpart.
- [ ] **A listing's buyer document requests on mobile (§2.8)**: web lists and answers them per listing (`src/components/inventory/property-requests-panels.tsx`, `GET /api/properties/[id]/document-requests`); mobile shows document approvals only on the dashboard.

---

### Transaction Workspace: Phases 1–5 shipped

_The closing record for a deal — see `docs/transaction-workspace.md` for the decisions and `FEATURE_MANIFEST.json` → `transaction-workspace` for the invariants. Built as a consolidation of `deals` and Journey rather than a fifth deal abstraction; product name Transaction Workspace, identifiers stay `deal_*`._

- [x] **Phase 1 — internal transaction control**: Journey → Deal conversion with provenance, `/deals` index and six-tab detail on web and mobile, internal financials with the Token Safe rule, immutable `deal_events` (database-enforced), milestone checklist separate from pipeline stages, deal-linked tasks, document status/supersession/expiry, deal bundles. Migrations `20260918010000` (additive) and `20260918010100` (stage-change trigger, held to merge).
- [x] **Phase 2 — controlled collaboration**: `deal_stakeholders` (buyer, seller, advocate, banker, broker, witness; buyer/seller/internal side), per-stakeholder tokenised links (`deal_share_links`, SHA-256 stored, 24h/7d/30d expiry, revoke, view count, hashed access log), the one visibility resolver behind every `/api/public/deal-share` route (guarded by `external-view.test.ts`), visibility on events, milestones and documents, per-token email OTP with a signed unlock (never a Supabase Auth user), watermarked photo access, the public portal at `/deal/[token]`, Stakeholders tab and visibility pickers on web and mobile. Migrations `20260918030000` (additive) and `20260918030100` (held to merge). Stated gaps: **PDF watermarking** needs a PDF library the dependency tree does not have (a dependency decision, not a feature slip); **WhatsApp OTP** waits for Phase 3's template work, so a code-protected link needs the stakeholder's email; **"selected people" visibility** is not modelled — a link's side is the unit.
- [x] **Phase 3 — publishing updates**: `deal_updates` (insert-only, database-enforced) freezes a headline, message and the quoted milestones and entries the audience may already see; a correction is a new update naming `supersedes_update_id`. Per-recipient delivery on `deal_update_recipients`: the business number sends free-form inside the 24-hour window and the approved `purchase_progress_notice` template to a buyer outside it (the link follows their tap), personal WhatsApp is a `wa.me` handoff the app never sends, and sent / opened / acknowledged are three separate timestamps. Preview per recipient, Updates tab on web and mobile, Acknowledge on the portal. Migrations `20260918050000` (additive) and `20260918050100` (held to merge). Stated gaps: **seller-side notices outside the window** have no honest template and are handed over from the agent's phone (no new template is submitted — §2.7); **WhatsApp OTP** still needs an AUTHENTICATION template; **PDF watermarking** and **"selected people" visibility** remain as recorded above.
- [x] **Phase 4 — bundles on screen and date reminders**: the Bundle chip and picker on the record header (web and mobile) over the existing `POST /api/deal-groups`; `deal_deadlines` / `deal_deadlines_for_account` (migration `20260924103000`, additive) as the one rule for a milestone target date or expected close date that is due, read by Focus on both surfaces, the web Today page and the agent task digest (`src/lib/deals/deadlines.ts`). - [x] **Phase 5 — payment schedule**: `deal_payment_tranches` (migration `20260924140000`, additive) with `/api/deals/[id]/tranches`, server-summed totals, a Payment schedule block under the financials on web and mobile, and unpaid tranche due dates on the deadline watch (migration `20260924140100`, held to merge). `src/lib/deals/tranches.ts`. The Records index now also shows and sorts by the expected close date (migration `20260924150000`, held to merge).

---

### Showcase portal sharing: web ↔ mobile parity closed

_Kept as a record of how the split was drawn, since it is the pattern for the next shared feature._

The three-step share flow (audience → scope → send) ships on both surfaces — `src/components/inventory/showcase-share-dialog.tsx` and `mobile/components/showcase-share-sheet.tsx` — over one set of rules:

- **The link**: `buildShowcaseShareLink` (`src/lib/inventory/showcase-share-link.ts`), ported as `mobile/lib/showcase-scope.ts` and pinned against the web builder by `src/lib/mobile-parity.test.ts`.
- **The digest and the template params**: `GET /api/inventory/share-summary`, which mobile calls rather than carrying a second copy of `buildInventorySummary` / `buildInventoryUpdateParams`.
- **The template definition**: `GET /api/inventory/update-template`, so both surfaces submit the same `inventory_update` payload under a name Meta reserves for four weeks after deletion.
- **The sends**: `/api/whatsapp/broadcast` (Engine template, reaches a shut 24-hour window) and `/api/whatsapp/send` (free-form, open threads only) on both.
