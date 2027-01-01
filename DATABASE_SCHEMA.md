# Database Schema: Real Estate ConvoReal

This document provides a comprehensive map of the PostgreSQL schema on Supabase. The application is built on a **multi-tenant architecture** where all operational tables are isolated at the database level by an `account_id` foreign key.

---

## 1. Multi-Tenant Tenancy Model

Every request originating from a team member is scoped to their active `account_id`. Row Level Security (RLS) is enabled on all tables (except utility or public lookup tables), delegating access validation to the custom security function:

```sql
is_account_member(target_account_id UUID, min_role account_role_enum DEFAULT 'viewer') RETURNS BOOLEAN
```

### Member Role Hierarchy:

- `owner` (Value: 4) - Full control, billing, ownership transfer.
- `admin` (Value: 3) - User management, settings manipulation.
- `agent` (Value: 2) - Standard operational data modification (contacts, properties, chats, tasks).
- `viewer` (Value: 1) - Read-only dashboard access.

Write policies (INSERT, UPDATE, DELETE, ALL) use `is_account_writer(target_account_id, min_role DEFAULT 'agent')` instead: the same membership check, which also refuses a member whose `profiles.is_read_only` is set. Read-only members are stored at agent level, so `is_account_member()` alone would let them write. SELECT policies stay on `is_account_member()`.

---

## 2. Table Schemas by Module

### Group A: Tenancy & Profiles

#### 1. `accounts`

Represents an agency/tenant workspace.

- `id` (UUID, PK): Unique identifier.
- `name` (TEXT): Workspace name.
- `owner_user_id` (UUID, FK -> `auth.users`): Reference to the account creator.
- `created_at` / `updated_at` (TIMESTAMPTZ).
- _Unique Index_: `idx_accounts_one_per_owner` (Ensures each user owns at most one account).

#### 2. `profiles`

Extends default Auth users with workspace attributes.

- `user_id` (UUID, PK, FK -> `auth.users`): Reference to core authentication.
- `full_name` (TEXT): Display name.
- `email` (TEXT): Profile email address.
- `avatar_url` (TEXT): Public asset link.
- `account_id` (UUID, FK -> `accounts`): Links the profile to their active tenant workspace.
- `account_role` (account_role_enum): Role within that workspace (`owner`, `admin`, `agent`, `viewer`).
- `calendar_archived_view` (TEXT, migration 20261001060000, default `greyed`, one of `greyed` / `hidden` / `listed`): The user's own choice of how the calendar shows archived appointments (CAL-011), written by the web calendar and the mobile app on their own row under `profiles_update`, so it follows the user across browsers and devices.
- `team_id` (UUID, FK -> `teams`): The team the member is in, or NULL. Changed only through `set_member_team(p_user_id, p_team_id)`. An owner can use any team of the account; for a leader, both the team an agent joins and the one they leave must name the leader in `teams.leader_id` or be the leader's own `team_id`. The `teams_update` policy lets only the owner and the named leader edit a team (ACC-032), and `teams_delete` lets only the owner delete one (ACC-033). `teams_insert` lets an owner or a leader create one only while `account_plan_limits.has_teams` is true for the account (Team and Agency); teams that exist are not affected by a downgrade (BIL-008).

**When a login is deleted** (migration 20261227100200, ACC-027): the
`hand_over_workspace_rows` trigger on `auth.users` first moves the workspace
rows that person created to the owner of the account each row is in, whichever
way the login is deleted. Personal rows (`profiles`, notifications and devices,
digest settings and logs, calendar tokens, OAuth grants, `journey_compartments`,
`whatsapp_reply_bridges`, `den_users`, `buyer_users`) go with the login. Columns
that are `ON DELETE SET NULL` lose the author and keep the row. The trigger
refuses a login that still owns a workspace: production has
`accounts.owner_user_id` as `ON DELETE CASCADE`, not the `RESTRICT` that
migration 017 declares, so delete the `accounts` row first.

#### 3. `account_invitations`

Pending team member invitations.

- `id` (UUID, PK).
- `account_id` (UUID, FK -> `accounts`).
- `token_hash` (TEXT, UNIQUE): SHA-256 hash of the invite token.
- `role` (account_role_enum): Assigned role.
- `expires_at` / `accepted_at` (TIMESTAMPTZ).

`redeem_invitation(p_token_hash)` moves the caller into the inviting account and deletes their old one. It refuses (SQLSTATE 23505) when `account_holds_user_data(p_account_id)` finds a row of theirs in any table whose foreign key to `accounts` deletes with it. A table that the system fills for every account must be added to the exclusions in that function, or its rows will block invitations (ACC-021). It also sets `profiles.is_read_only` from the invited role, TRUE only for `viewer`, and `remove_account_member(p_user_id)` clears it, so read-only status never follows a person to another account (ACC-023). Both also clear `profiles.team_id`, which names a team of the account being left (ACC-025).

---

### Group B: Contacts Book

#### 4. `contacts`

The Engine address book.

- `id` (UUID, PK).
- `account_id` (UUID, FK -> `accounts`).
- `name` (TEXT): Contact full name.
- `phone` (TEXT): Normalized E.164 phone number.
- `email` (TEXT): Optional email.
- `avatar_url` (TEXT): Contact photo, stored as `contact-photos/<account_id>/<file>`. The `contact-photos` bucket is private and has no storage policies: photos are written through `/api/contacts/[id]/photo` and read through short-lived signed links from `/api/contacts/photos`. Deleting the contact deletes the file; a merge keeps the surviving contact's photo, or takes the duplicate's when it has none.
- `classification` (TEXT): CHECK constraint `('Owner', 'Seller', 'Buyer', 'Agent', 'Others')` (Default: `'Others'`).
- `status` (TEXT): CHECK constraint `('active', 'pending_review')` (Default: `'active'`).
- `source` (TEXT): Lead source (e.g. `'MagicBricks'`, `'WhatsApp'`).
- `lead_temperature` (TEXT): CHECK constraint `('hot', 'warm', 'cold')`.
- `assigned_agent_id` (UUID, FK -> `profiles.user_id`, SET NULL): the member who holds the contact. The key clears it when their login is deleted, and a trigger on `profiles` (`unassign_departed_agent_contacts`) when they move to another account (ACC-030).
- `assigned_team_id` (UUID, FK -> `teams`, SET NULL): the team it is scoped to; kept when the agent leaves.
- `last_contacted_at` (TIMESTAMPTZ).
- `whatsapp_marketing_suppressed_until` (TIMESTAMPTZ): Per-recipient Marketing-template cooldown after Meta error 131049. Utility templates are unaffected; any new inbound message clears the value.
- `whatsapp_marketing_suppression_code` (INTEGER): The Meta code that caused the active cooldown (currently 131049).
- **Preferences (JSON/Arrays)**:
  - `min_budget` / `max_budget` (NUMERIC)
  - `no_budget` (BOOLEAN)
  - `areas_of_interest` (TEXT[]): Target Bengaluru areas.
  - `property_interests` (TEXT[]): Desired specifications (e.g. ROI, old building).
  - `min_roi` (NUMERIC): Minimum yield percentage expected by the buyer.
- `referrer_contact_id` (UUID, FK -> `contacts`): Self-referencing link to track the source contact.
- `seller_page_slug` (TEXT, unique when set): The seller's public page at `/seller/<slug>`. NULL means the page is off; a new value retires the old link.

#### 5. `tags` & `contact_tags`

Labels for categorization.

- `tags`: `id`, `name`, `color` (Hex string), `account_id`.
- `contact_tags`: many-to-many lookup table referencing `contact_id` and `tag_id`.

#### 6. `custom_fields` & `contact_custom_values`

User-defined contact attributes.

- `custom_fields`: Defines extra columns dynamically.
- `contact_custom_values`: Stores matching values.

#### 7. `contact_notes`

Timeline log entries. Doubles as a per-contact to-do list — a note can be ticked off (`contact-sidebar.tsx`).

- `id` (UUID, PK, default `uuid_generate_v4()`).
- `contact_id` (UUID, NOT NULL, FK → `contacts`).
- `account_id` (UUID, NOT NULL, FK → `accounts`).
- `user_id` (UUID, NOT NULL): the author.
- `note_text` (TEXT, NOT NULL): the note body.
- `is_completed` (BOOLEAN, NOT NULL, default `false`): ticked-off state.
- `created_at` / `updated_at` (TIMESTAMPTZ, default `now()`).

> The column is `note_text`, not `content`, and the author column is `user_id`, not `author_id`. This entry named both wrongly until Aug 2026, and at least one insert was written against the wrong names — PostgREST rejects it, and a caller that wraps the insert in a `try/catch` swallows the rejection, so the note silently never appears. Both `account_id` and `user_id` are NOT NULL and must be supplied explicitly.

#### 7b. `liaisons` (migration 147)

Liaisoning people directory — the government-office fixers (khata transfer, EC, registration, BBMP work) with the fees they quoted per service.

- `id` (UUID, PK).
- `account_id` (UUID, FK -> `accounts`).
- `user_id` (UUID, FK -> `auth.users`): Creator.
- `name` (TEXT, NOT NULL) / `phone` / `alt_phone` / `email`.
- `office_area` (TEXT): Where they operate, e.g. "BBMP Bommanahalli", "SRO Jayanagar".
- `services` (JSONB): Array of `{ name, fee, client_charge, fee_note }` — amounts in INR, null when they vary. `fee` is what the liaison charges the agency, `client_charge` what the agency bills the client; margin (`client_charge - fee`) is computed in the UI, never stored.
- `notes` (TEXT).
- `is_active` (BOOLEAN): Soft retire; keeps fee history when a liaison stops taking work.
- RLS: members read, `agent`+ modify.

#### 7c. `liaison_jobs` & `liaison_job_payments` (migration 148)

Jobs & payments ledger on top of the directory — one row per actual engagement ("khata transfer for property X"), with cash movement tracked both ways.

- `liaison_jobs`: `id`, `account_id`, `user_id`, `liaison_id` (FK -> `liaisons`, CASCADE), `service_name` (TEXT snapshot), `contact_id` (FK -> `contacts`, SET NULL), `property_id` (FK -> `properties`, SET NULL), `client_charge` / `liaison_fee` (NUMERIC, agreed for this job), `status` (`open` | `completed` | `cancelled`), `notes`, `completed_at`.
- `liaison_job_payments`: `id`, `account_id`, `job_id` (FK -> `liaison_jobs`, CASCADE), `user_id`, `direction` (`in` = received from client, `out` = paid to liaison), `amount` (NUMERIC > 0), `paid_on` (DATE), `note`.
- Balances (charge − received, fee − paid) and margin (agreed: charge − fee; realized: received − paid) are computed in the UI, never stored.
- RLS on both: members read, `agent`+ modify.

#### 7d. `liaison_workflows` (migration 149)

Client-shareable process explanations — e.g. "Change name in the khata document": case login → ARO approval → JD review/transfer → DC approval → khata issued. Rendered into a WhatsApp message via `buildWorkflowMessage`.

- `id`, `account_id`, `user_id`, `service_name` (TEXT, NOT NULL), `description` (TEXT, client-facing intro).
- `stages` (JSONB): ordered array of `{ name, authority, duration_days, description }` — array order is the process order; overall timeline is the sum of stage durations, computed in the UI.
- RLS: members read, `agent`+ modify.

---

### Group C: Properties & Showcases

#### 8. `properties`

Real estate inventory catalog.

- `id` (UUID, PK).
- `property_code` (TEXT, UNIQUE): Human-readable code (e.g., `PROP-1002`).
- `account_id` (UUID, FK -> `accounts`).
- `user_id` (UUID, FK -> `auth.users`, SET NULL): the member who added the listing, or NULL. The key clears it when their login is deleted, and a trigger on `profiles` (`clear_departed_listing_creator`) when they move to another account (ACC-035).
- `title` (TEXT) / `description` (TEXT).
- `price` (NUMERIC): List price.
- `location` (TEXT): Full physical address.
- `sublocality` (TEXT) / `city` (TEXT) / `state` (TEXT).
- `project` (TEXT): Project / Building name.
- `bedrooms` / `bathrooms` (NUMERIC).
- `area_sqft` (NUMERIC): Built-up/Land area size.
- `area_unit` (TEXT): e.g. `'Sq.Ft.'`, `'Acre'`.
- `land_area` / `land_area_unit` (For plot/land specs).
- `price_per_sqft` (NUMERIC, migration 167): Rate quoted per Sq.Ft. at intake — `price` is derived from it once an area is known (`src/lib/ai/listing-derivations.ts`).
- `dimensions` (TEXT): e.g., `30x40`.
- `facing_direction` (TEXT): e.g. `'North'`.
- `khata_epid` (TEXT, migration 20260924142702): New ePID from the property's e-Khata.
- `khata_form` (TEXT, `'A'` or `'B'`): e-Khata classification, Form-A or Form-B.
- `year_built` (SMALLINT, 1800–2100): Year of construction, e.g. from the e-Khata floor details.
- `furnishing` (TEXT, migration 179): `'Furnished'` / `'Semi-Furnished'` / `'Unfurnished'`.
- `floor_number` / `total_floors` / `balconies` (INTEGER, migration 179): Unit details for portal posting.
- `nearby_highlights` (TEXT[]): List of nearby landmarks.
- `features` (TEXT[]): Amenities (e.g. Pool, Security).
- `images` (TEXT[]): Array of asset URLs.
- `rental_income` (NUMERIC): Monthly rental income yield.
- `roi` (NUMERIC): Yearly rental yield % (`(rental_income * 12) / price * 100`).
- `floor_tenancies` (JSONB, migration 130): Floor-wise rent roll for pre-leased commercial buildings — array of `{ floor, area_sqft, tenant_name, monthly_rent (excl. GST), lease_start, lease_end, lock_in_months, maintenance, notes }`. Engine-only, never shown on the public showcase. Validation: `src/lib/inventory/floor-tenancies.ts`.
- `listing_source` (TEXT): CHECK constraint `('owner', 'agent')`.
- `owner_contact_id` (UUID, FK -> `contacts`): Link to property owner's contact card.
- `status` (TEXT): e.g. `'Available'`, `'Sold'`, `'Rented'`.
- `is_published` (BOOLEAN): Visible on the public showcase catalog.

#### 9. `showcase_settings`

Public listing portal branding config.

- `id`, `account_id`, `logo_url`, `brand_name`, `theme_color`, `currency` (Default: `'INR'`).
- `visitor_gate_enabled` (BOOLEAN, default `false`): asks an anonymous visitor who arrived on no shared link for a name and WhatsApp number before a second listing opens (PRP-095).

#### 10. `rera_projects`

Global (no `account_id`) project registry behind the project autocomplete.

- `id`, `rera_registration_number` (TEXT, UNIQUE, nullable), `name`, `promoter_name`, `project_type`, `sublocality`, `city`, `state`, `address`.
- `source` (TEXT): `'rera'` (imported from the RERA portal — the only rows whose registration number is trusted), `'curated'` (seed list in `/api/projects/sync`) or `'ai'` (Gemini suggestion, unverified). Only `'rera'` rows may carry a `rera_registration_number`; AI output never writes one.

---

### Group D: WhatsApp Logs & Integrations

#### 11. `conversations`

Metadata tracking active chat threads.

- `id` (UUID, PK).
- `account_id` (UUID, FK -> `accounts`).
- `contact_phone` (TEXT): Normalized recipient phone.
- `last_message_text` (TEXT) / `last_message_at` (TIMESTAMPTZ).
- `unread_count` (INTEGER).
- `assigned_agent_id` (UUID, no foreign key): the member who holds the thread. A trigger on `profiles` (`unassign_departed_agent_conversations`) clears it when that person moves to another account or their login is deleted (ACC-030).
- `assigned_team_id` (UUID, FK -> `teams`): the team it is scoped to; kept when the agent leaves.
- `bot_paused_at` (TIMESTAMPTZ): set while an agent has switched the bot off for this thread; every automated bot message to it is held back.
- `bot_paused_until` (TIMESTAMPTZ): a timed hold set for four hours whenever a person replies from the inbox or the reply bridge; the bot stays quiet until it passes.

#### 12. `messages`

Individual message records.

- `id` (UUID, PK).
- `conversation_id` (UUID, FK -> `conversations`).
- `direction` (TEXT): `'inbound'` or `'outbound'`.
- `content_text` (TEXT): The message body exactly as composed.
- `media_url` (TEXT): Image / Document links.
- `status` (TEXT): `'sent'`, `'delivered'`, `'read'`, `'failed'`.
- `meta_message_id` (TEXT): Meta Graph API message ID.
- `error_code` (INTEGER) / `error_info` (TEXT): Structured delivery failure metadata kept out of `content_text`.
- `retry_after` (TIMESTAMPTZ): Earliest safe retry time for a temporary delivery failure such as Meta 131049.
- `ingest_seq` (BIGINT, migration 20260923120000): insertion order from `messages_ingest_seq`, set by default on every new row and NULL on rows older than the migration. `created_at` holds Meta's second-resolution timestamp, so lines sent in the same second tie on it; readers that need arrival order sort `created_at DESC, ingest_seq DESC NULLS LAST, id DESC`.

#### 13. `message_reactions`

- `id`, `message_id`, `reaction` (TEXT emoji), `agent_id` (`profiles.user_id`).

#### 14. `message_templates`

Approved WhatsApp message templates.

- `id`, `account_id`, `template_name`, `language`, `category`, `status`, `body_text`, `header_type`.

#### 15. `whatsapp_config`

WhatsApp Cloud API access parameters.

- `id`, `account_id`, `phone_number_id`, `waba_id`, `access_token`.
- `user_id` (UUID, NOT NULL, FK -> `auth.users`): the member who connected it, and the last fallback recipient of most agent alerts. It passes to the account owner when that member moves to another account (`hand_over_departed_member_rows` trigger on `profiles`, ACC-037) or deletes their login (ACC-027).
- `flows_private_key` / `flows_public_key` / `flows_key_registered_at`: RSA-2048 keypair for the native Meta Flows encrypted data-exchange endpoint (private key stored AES-256-GCM encrypted). (migration 125)
- `onboarded_via` (`manual`, `embedded_signup`, `coexistence` or null), `business_id`, `additional_waba_ids`, `token_expires_at`, `two_step_pin` (AES-256-GCM encrypted, stored as `<phone_number_id>:<pin>`): how the number was connected and what Meta Embedded Signup returned. (migration 20261222123500)
- _Unique Constraint_: `UNIQUE(account_id)` (One configured number per company).

#### 15a. `whatsapp_number_profiles` (migration 20260918190000)

Every Official API number an account has saved, so a brokerage that owns more than one WhatsApp number can switch the live one without re-entering the token or the two-step PIN. `whatsapp_config` remains the single live number that every consumer reads; activating a profile copies it there (credentials plus `registered_at`), and the outgoing number is snapshotted back into its own profile first.

- `id` (UUID, PK), `account_id` (UUID, FK -> `accounts`), `created_by` (UUID, FK -> `auth.users`).
- `onboarded_via`, `business_id`, `additional_waba_ids`, `token_expires_at`, `two_step_pin`: the same five columns as `whatsapp_config`, kept per saved number. A switch restores them to the live row, and the PIN is read back when the number is connected again. (migration 20261222143500)
- `label` (TEXT): optional name shown in Settings; falls back to `verified_name` / `display_phone_number`.
- `phone_number_id` (TEXT, UNIQUE across the instance — a number belongs to one brokerage, live or saved), `display_phone_number`, `verified_name`, `waba_id`.
- `access_token` (TEXT, AES-256-GCM encrypted) / `verify_token` (TEXT, encrypted, nullable).
- `catalog_id`, `auto_sync_catalog`.
- `registered_at` / `subscribed_apps_at` / `last_registration_error`: Meta registration state carried across switches.
- `last_activated_at` (TIMESTAMPTZ): last time this profile was the live number.
- `auto_reply_enabled` (BOOLEAN) / `auto_reply_message` (TEXT, nullable; migration 20260919043000): when enabled on a profile that is not live, an inbound message to that number gets a reply from it pointing at the live number. A null message uses the default copy (business name, live number, `wa.me` link); a custom one may use `{{business_name}}`, `{{new_number}}` and `{{link}}`. Cleared on activation; cannot be enabled on the live number.
- RLS: members read; admins insert/update/delete (same as `whatsapp_config`). Backfilled from every live Official API row at migration time.
- Related (migration 20260918200000): `whatsapp_config.previous_display_phone_number` / `number_changed_at` record the last switch of the live number; the number-change notice is offered and sent as a precursor for 7 days from `number_changed_at`.

#### 15a-ii. `whatsapp_number_change_notices` (migration 20260918200000)

Ledger of which contacts have been told that the brokerage messages from a new number — one row per `(account_id, contact_id, phone_number_id)` (UNIQUE), claimed before the send and deleted when the send is skipped or fails, so a contact receives the `contact_number_update` notice once per number whether it went by the "notify recent contacts" action or as the dispatcher's precursor.

- `trigger` (TEXT): `'manual' | 'precursor'`. `channel` (TEXT): `'pending' | 'template' | 'freeform'`.
- `message_id` (UUID, FK -> `messages`, SET NULL), `sent_at`, `previous_display_phone_number`.
- `whatsapp_number_change_audience(p_account_id, p_since, p_phone_number_id)`: legacy number-change audience function retained for migration compatibility.
- `whatsapp_number_change_audience_v2(p_account_id, p_since, p_phone_number_id, p_changed_at)`: SECURITY DEFINER, guarded by `is_account_member()`; contacts with a conversation touched since `p_since`, at least one message before `p_changed_at`, not dead/archived/chain-only/merged, and no ledger row for that number. Capped at 500.

#### 15a-iii. `whatsapp_retired_number_replies` (migration 20260919043000)

One row per `(account_id, phone_number_id, sender_phone)` (UNIQUE) recording when a retired saved number last auto-replied to a sender, so each sender hears from it at most once per 24 hours. Claimed before the send (insert, or an update guarded by `last_replied_at < now - 24h`) and rolled back when Meta rejects the reply.

- `reply_count` (INTEGER), `last_replied_at` (TIMESTAMPTZ).
- Written only by the service-role webhook path; RLS: members read, admins delete.

#### 15a-iv. `conversation_qualification_leases` (migration 20260923060000)

One row per conversation (UNIQUE `conversation_id`) while a webhook runs the inbound handler chain for it (qualification, flows, automations and the other automated replies), so overlapping webhooks for one lead are handled one at a time.

- `holder` (UUID), `expires_at` (TIMESTAMPTZ), `pending_message_ids` (TEXT[], migration 20260923120000): WhatsApp ids of lines whose webhooks gave up waiting and left them for the holder.
- `claim_conversation_qualification_lease(p_account_id, p_conversation_id, p_holder, p_ttl_seconds)`: inserts the lease or takes over an expired one in one statement and returns whether it was claimed. A takeover keeps the crashed holder's pending ids.
- `renew_conversation_qualification_lease(p_conversation_id, p_holder, p_ttl_seconds)`: the holder's heartbeat; returns whether it still holds the lease.
- `defer_conversation_qualification(p_conversation_id, p_message_id)`: adds a line to a live lease's pending ids; false when no live lease exists.
- `finish_conversation_qualification_lease(p_conversation_id, p_holder, p_ttl_seconds)`: returns and clears the pending ids while keeping the lease, or deletes the lease when none are pending.
- All four are SECURITY DEFINER with execute granted to the service role only.
- Written only by the service-role webhook path; RLS: members read.

#### 15a-v. `conversation_deferred_messages` (migration 20260923130000)

The handler context of an inbound message whose webhook gave up waiting for its conversation's lease, so the holder can rerun the whole inbound chain for it. UNIQUE (`conversation_id`, `message_id`).

- `message_id` (TEXT): the WhatsApp message id, also appended to the lease's `pending_message_ids`.
- `payload` (JSONB): the raw inbound message plus what the webhook resolved before the lease (sender, contact and conversation rows, parsed content, routing, enquiry match, first-inbound flag, owner check). Never the access token.
- `defer_conversation_message(p_account_id, p_conversation_id, p_message_id, p_payload)`: in one transaction adds the id to a live lease's pending ids and stores the payload; false when no live lease exists. SECURITY DEFINER, execute granted to the service role only.
- The holder deletes the row as it takes it, so each deferred message is rerun once.
- Written only by the service-role webhook path; RLS: members read.

#### 15b. `whatsapp_meta_flows` (migration 125)

Registry of native Meta WhatsApp Flows (form-screen flows) created per account via the Graph API. Distinct from the in-app chatbot flow builder tables (`flows` / `flow_runs`).

- `id` (UUID, PK), `account_id` (UUID, FK -> `accounts`).
- `flow_key` (TEXT): internal blueprint id, e.g. `'preference_intake'`.
- `meta_flow_id` (TEXT): Meta's flow id.
- `status` (TEXT): `'draft' | 'published' | 'deprecated' | 'error'`.
- `flow_json_version`, `last_synced_at`, `last_error`.
- _Unique Constraint_: `UNIQUE(account_id, flow_key)`.

#### 15c. `whatsapp_meta_flow_sessions` (migration 125)

One row per flow message sent to a contact; maps Meta's opaque `flow_token` back to tenant + contact.

- `id` (UUID, PK), `account_id`, `contact_id` (FKs).
- `flow_key` (TEXT), `flow_token` (TEXT, UNIQUE).
- `status` (TEXT): `'sent' | 'opened' | 'completed' | 'expired' | 'cancelled'`.
- `prefill` (JSONB) / `response` (JSONB), `expires_at`, `completed_at`.

#### 15d. `owner_digest_settings` (migration 126)

Per-account cadence for WhatsApp status digests to property owners.

- `id` (UUID, PK), `account_id` (UUID, FK, UNIQUE).
- `frequency` (TEXT): `'off' | 'daily' | 'weekly'` (weekly = Monday IST).

#### 15e. `owner_digest_log` (migration 126)

Dedup ledger — one row per digest attempted per owner per IST day (insert-as-claim, like `agent_digest_log`).

- `id` (UUID, PK), `account_id`, `owner_contact_id` (FKs).
- `digest_date` (DATE), `period_start` / `period_end` (TIMESTAMPTZ).
- `stats` (JSONB): per-property counters snapshot.
- `channel` (TEXT): `'freeform' | 'template' | 'consent_requested' | 'failed' | 'skipped_no_template'`.
- _Unique Constraint_: `UNIQUE(account_id, owner_contact_id, digest_date)`.
- Related (migration 126): `contacts.owner_digest_consent` (TEXT `'pending' | 'granted' | 'declined'`, set only by the owner's own WhatsApp reply — always overrides the account setting) and `contacts.owner_digest_consent_requested_at` (TIMESTAMPTZ, one-time consent ask).

#### 15f. `whatsapp_reply_bridges` (migration 171)

Maps an agent-facing WhatsApp ping back to the lead thread it is about, so a quote-reply to the ping (`context.id` = the stored wamid) is delivered to the lead instead of being read as owner-chatbot input. One row per bridge message: the ping, the "✅ Sent" ack, and each relayed lead reply.

- `id` (UUID, PK), `account_id` (UUID, FK -> `accounts`).
- `agent_user_id` (UUID, FK -> `auth.users`) / `agent_phone` (TEXT): the staff member pinged; replies are accepted only from this phone.
- `notification_message_id` (TEXT, UNIQUE): wamid of the outbound bridge message.
- `target_conversation_id` / `target_contact_id` (FKs): the lead thread the reply goes to.
- `last_agent_reply_at` (TIMESTAMPTZ): stamped when the agent answers from WhatsApp; within 24h of it the lead's messages are mirrored to their phone.
- Pruned on registration once older than 48h (a bridge outlives its usefulness with the 24-hour customer service window).

---

### Group E: Calendar & Checklists

#### 16. `appointments`

Calendar bookings and site viewings.

- `id` (UUID, PK).
- `account_id` (UUID, FK -> `accounts`).
- `title` (TEXT) / `description` (TEXT).
- `start_time` / `end_time` (TIMESTAMPTZ).
- `location` (TEXT).
- `contact_id` (UUID, FK -> `contacts`): Primary client attending (mirrors the first element of `contact_ids`, enforced by the `trg_sync_appointment_contacts` trigger).
- `contact_ids` (UUID[], migration 127): Every contact attached to the event (buyer, partner agent, owner…). GIN-indexed.
- `property_id` (UUID, FK -> `properties`): Listing being viewed.
- `user_id` (UUID, FK -> `auth.users`): The member who created it. `assigned_to` (UUID, nullable, FK -> `auth.users`): The member who holds it; when it is empty the creator does. A trigger (`keep_open_work_with_members`, migration 20261228122000) keeps every scheduled appointment with a current member: an assignee outside the account is cleared, and if the creator has left as well it is assigned to the account owner. A creator who has left has `remind_creator` turned off. When an assignee who has left is cleared, the creator's `remind_creator` is turned on, so somebody is still reminded (migration 20261228132500). It runs again on the open work of a member who leaves (`hand_over_departed_member_work` on `profiles`).
- `status` (TEXT): CHECK constraint `('scheduled', 'completed', 'cancelled')`.
- `reminder_morning_sent` / `reminder_1h_sent` (BOOLEAN, migration 127): Client WhatsApp reminder flags — morning-of (~7 AM IST) and one-hour-before sends that go to every contact in `contact_ids`. Supersede the older `reminder_24h_sent` / `reminder_2h_sent` flags.
- `reminders_rearmed_at` (TIMESTAMPTZ, migration 20260929103500): The appointment's reminder generation. The `trg_appointments_reminder_generation` trigger (migration 20260929134500) stamps it on the row itself for every writer, and `PUT /api/appointments/[id]` makes the same decision in code, whenever the reminders' premise changes — reopened or moved (with the two flags reset in the same write), moved or reopened into the past (flags set covered instead), or closed with Done / Cancel (flags untouched) — so a reminder fetched, queued or mid-send for the earlier state never goes out. A delivery claim in `appointment_reminder_log` made before this instant is superseded: the reminder cron takes it over and sends again, and a voice note still queued under it is dropped.
- `deal_id` (UUID, nullable, migration 20261124101500, FK `deals(id)` ON DELETE SET NULL): The deal this event belongs to, set from the event's Connect to a deal action or when a deal is created from the event (CAL-023).
- `archived_at` (TIMESTAMPTZ, migration 20260929150000): Set when a done or cancelled appointment is archived through `POST /api/appointments/archive`; null otherwise. An archived appointment is greyed out on the calendar grid by default (or hidden from it with Hide archived) and left out of Tasks, the Agenda and mobile's day and Upcoming lists unless List archived is chosen. Reopening clears it, and a scheduled appointment is never treated as archived.
- `agenda` / `minutes` / `outcome` (TEXT, migration 128): Type-specific structured notes — pre-event agenda (meetings, calls, follow-ups, document work; included in the assignee's pre-event brief), post-event minutes (meetings, calls), and post-event outcome (site visits, follow-ups, document work). Per-type visibility config lives in `src/components/calendar/event-types.ts`.

#### 16b. `appointment_reminder_log` (migration 127)

Per-recipient delivery claims for client appointment reminders — one row per `(appointment_id, contact_id, reminder_type)` (UNIQUE). The cron inserts a claim before each WhatsApp send and deletes it if the send fails, so partial failures retry only the missed recipients without duplicating the delivered ones.

- `account_id` / `appointment_id` / `contact_id` (UUID FKs, CASCADE).
- `reminder_type` (TEXT): CHECK `('morning', '1h', 'manual')` (migration 290).
- `wa_message_id` (TEXT, migration 141): the outbound reminder's WhatsApp id, so a button reply maps back to the appointment.
- `sent_at` (TIMESTAMPTZ, migration 20260929120000): when the send this claim covers was confirmed; null while in flight. A claim of the current generation still unconfirmed after the grace period (`CLAIM_GRACE_MS`) is taken over by the cron rather than counted as coverage.
- `prior_wa_message_ids` (TEXT[], migration 20260929125500, superseding the single slot of 20260929122000): message ids of earlier sends whose confirmations arrived after the cron had taken the claim over and sent again, appended through `appointment_reminder_keep_prior_id`; the reply webhook matches a button tap by the current id or any of these.
- `generation_known` (BOOLEAN, migration 20260929131500): true for every claim made, taken over or restored since generations were recorded on claims; a legacy hand-back (a voice note queued before then) releases only a claim that is not, and unconfirmed.
- `rearmed_at` (TIMESTAMPTZ, migration 20260929110500): `appointments.reminders_rearmed_at` as the sweep that made the claim read it. A claim from another generation is superseded — the cron takes it over and sends again — however new its clock, so a sweep that read the appointment before a re-arm can never leave a claim that counts as coverage.

#### 17. `todos`

Tasks list with reference linkages.

- `id` (UUID, PK).
- `account_id` (UUID, FK -> `accounts`).
- `title` (TEXT).
- `is_completed` (BOOLEAN).
- `priority` (TEXT): `'low'`, `'medium'`, `'high'`.
- `user_id` / `assigned_to`: As on `appointments`, for a to-do that is not completed.
- `contact_id` (UUID, FK -> `contacts`).
- `property_id` (UUID, FK -> `properties`).

---

### Group F: Chatbot Draft Sessions

Used by `chatbot-engine.ts` to store half-parsed details from conversations while waiting for user confirmation.

#### 18. `property_draft_sessions`

- `contact_id` (UUID, PK, FK -> `contacts`).
- `draft_data` (JSONB): Contains parsed property JSON.
- `created_at` / `updated_at`.

#### 19. `contact_draft_sessions`

- `contact_id` (UUID, PK, FK -> `contacts`).
- `draft_data` (JSONB): Container parsing multiple bulk contact profiles.

---

### Group G: Deals & Pipelines

#### 20. `pipelines` & `pipeline_stages`

- `pipelines`: `id`, `name`, `account_id`.
- `pipeline_stages`: `id`, `pipeline_id`, `name`, `order_index`.

#### 21. `deals`

Engine sale opportunities.

- `id`, `account_id`, `contact_id`, `stage_id`, `title`, `amount` (NUMERIC), `brokerage_percent` / `brokerage_amount`, `brokerage_paid_at`, `property_id` (UUID, FK -> `properties`).
- `user_id` / `assigned_to`: As on `appointments`, for a deal that is neither won nor lost. `assigned_to` references `profiles.id` here, not the login.
- Co-broking (migration `20260928042711`): `deal_position` (`direct` / `buyer_side` / `seller_side` / `intermediary`) and `co_broker_payout_total` (trigger-kept sum of payouts). `brokerage_amount` is what the brokerage collects; its own share is `brokerage_amount - co_broker_payout_total`, which every dashboard function counts.
- `deal_co_broker_payouts`: one row per broker the brokerage pays — `payee_name`, optional `stakeholder_id` (→ `deal_stakeholders`, same deal), `side`, `share_percent`, `amount`, `paid_at`, `paid_amount`, `instrument_ref`, `notes`, `position`. Guards: a paid payout is never removed, at most 20 per deal, account must match the deal's. Internal only.

#### 22. Journey Mind Map (migrations 131 + 138)

Per-(contact × property) funnel tracking behind the `/journey` canvas — records where every shared property/interested contact stands and where the dropped ones fell off.

- `journey_stages`: `id`, `account_id`, `name`, `color`, `position`. Account-level ordered stage list, customisable; app-seeds Shared → Shortlisted → Visited → Owner Meeting → Token & Legal → Registration → Brokerage Paid on first visit.
- `journey_items`: `id`, `account_id`, `contact_id`, `property_id`, `stage_id` (furthest stage reached, FK RESTRICT), `status` (`active`/`dropped`), `source` (`manual`/`whatsapp_share`/`chat_import`/`inquiry_import`, migration 138), `hidden` (true = off-canvas, waits in the Captured tray; WhatsApp share auto-capture arrives hidden), `drop_reason`, `dropped_at`, `planned_stage_id` + `planned_at` (expected next step, migration 142 — ghost node on the map; cleared on any stage move), `notes`, `created_by`. UNIQUE(account_id, contact_id, property_id).
- `journey_events`: append-only history per item — `event_type` (`added`/`advanced`/`moved`/`dropped`/`reactivated`/`hidden`/`unhidden`/`planned`/`plan_cleared`), `from_stage_id`, `to_stage_id`, `reason`, `created_by`.

---

### Group H: Automation & Marketing Flows

- `automations` / `automation_steps`: Trigger conditions and step definitions.
- `automation_logs`: Execution history audits.
- `automation_pending_executions`: Queue for delayed actions.
- `flows` / `flow_nodes` / `flow_runs` / `flow_run_events`: WhatsApp interactive tree flows.
- `occasion_greetings` (migration 283): Festival/occasion greeting drafts —
  occasion, message text, optional AI card image (`image_path` in the public
  `greetings` bucket), and `broadcast_id` linking to the `broadcasts` row that
  fanned it out on the shared `occasion_greeting` template. The same migration
  adds `broadcasts.header_media_url`, the resolved header-image URL a broadcast
  attaches to every send.
- `bot_instructions` (migration `20260822080000`): Account-authored reply
  rules with an approved influence area, active/proposed/paused lifecycle,
  optional contact/listing/language/funnel scope, and hit counters. RLS lets
  members read and admins write. `match_bot_instructions` performs bounded,
  specificity-first retrieval (20 rows maximum); only the WhatsApp service
  path can increment counters after a successful send.

### Group I: Owners Den (migrations 132–133)

The Owners Den is the authenticated portal for property owners — a parallel
identity class to staff. A Den user is an `auth.users` row with **no
`profiles` row**, so every `is_account_member()`-based RLS policy denies
them by construction; their data access happens through `/api/den/*`
(service role + explicit owner scoping via `src/lib/den/auth.ts`). Nothing in
the schema enforces the missing profile: a staff member who signs in to the
Den with their own number gets a `den_users` row on their staff login.
Deleting the Den identity then removes that row and keeps the login (ACC-031).

- `den_users`: One row per Den login. `auth_user_id` (unique, → auth.users),
  verified WhatsApp `phone` + `phone_normalized` (last-10 digits), display
  name and notification preferences (`notify_matches`, `notify_bids`,
  `digest_frequency`). Self-select/update RLS only; inserts are
  service-role. `referral_source` is the partner slug from the sign-in
  link (`/den/login?ref=<partner>`), written once when the row is created.
- `owner_property_values`: The value an owner states for one of their own
  properties (`property_id` unique, `declared_value` in rupees,
  `den_user_id` of the owner who set it). RLS is on with **no policy**:
  the figure is the owner's private one and is read and written only by
  `/api/den/value` under the caller's `DenContext`.
- `den_contact_links`: Bridge from a Den user to tenant-scoped `contacts`
  rows matched by phone (one per account — the same owner may be managed by
  several agencies). `status` active/revoked; unique `(den_user_id,
contact_id)`.
- `find_den_owner_contacts(p_phone_last10)`: SECURITY DEFINER lookup used by
  the linking flow — digit-normalized phone match + owner classification
  (or referenced by any `properties.owner_contact_id`).
- `properties.deal_mode` (`off`/`soft`/`aggressive`, + `deal_mode_updated_at`,
  `deal_mode_set_by`): the owner's sell-readiness switch. Partial index
  `idx_properties_deal_pool` backs the cross-tenant matching sweep
  (`deal_mode <> 'off' AND is_published`).
- `handle_new_user()` gains an early-exit guard: signups carrying
  `raw_user_meta_data->>'app_context' = 'den'` skip staff account/profile
  bootstrap entirely.
- `match_events.source` (`internal`/`deal_mode`) + `subject_snapshot`
  (migration 134): Deal Mode properties are matched CROSS-TENANT against
  other accounts' Buyer/Agent contacts by the sweep
  (`/api/cron/deal-mode-matching`); the resulting event lives in the
  buyer's account and carries a MASKED property snapshot
  (`src/lib/den/masking.ts`) — the buyer cannot join the foreign property
  row through RLS.
- `den_match_unlocks` (migration 134): the paid reveal. One row per
  (buyer account, property), UNIQUE-constrained against double billing;
  `credits_burned` via the standard wallet (`burn_credits_tx`, feature
  `match_unlock`). Member SELECT via `is_account_member`; writes
  service-role only (`/api/match-unlocks`).
- `property_bids` + `property_bid_events` (migration 135): FREE offers
  after unlock (`unlock_id` NOT NULL is the entry ticket). Lifecycle
  pending → accepted/rejected/countered/withdrawn/expired, all via
  atomic conditional updates in service-role routes; contact details
  are mutually revealed only on accept. SELECT for both the bidder and
  the owning agency (`is_account_member` on either account); the Den
  owner reads through `/api/den/bids`. `properties.min_bid` is the
  owner's optional offer floor. Expiry cron `/api/cron/den-bids-expiry`
  (deadline + 48h deal-mode-off grace).
- `property_buyer_quotes` (`20261223013000_owner_listing_report.sql`): the
  latest amount one buyer quoted for one listing, typed in by an agent;
  unique on (`account_id`, `property_id`, `contact_id`). Feeds the owner
  listing report with `property_shortlist_count()`.
- `deal_rooms` + `token_escrows` (migration 136): a room opens per
  ACCEPTED bid (unique bid_id) — meeting scheduling plus optional
  **Token Safe** for the post-meeting token payment (bayana). Token
  money is real ₹ (minor units), never credits, and the platform never
  holds funds: providers are record-keeping today (`manual_escrow`,
  `direct` receipt) with licensed partners (Escrowpay/Castler) plugging
  in via the adapter in `src/lib/den/token-safe.ts` and the
  signature-verified webhook `/api/webhooks/token-safe`. Escrow
  lifecycle proposed → accepted → funded → released/refunded/disputed
  (release requires BOTH parties' confirmation); one active escrow per
  room via partial unique index. SELECT for both party accounts; writes
  service-role only.
- **Verified WhatsApp phone hard-wiring** (migration 137): source of
  truth is `auth.users.phone` + `phone_confirmed_at` (set only by
  WhatsApp OTP). `sync_verified_phone_to_profile` trigger mirrors the
  verified number onto `profiles.phone`; `profiles_phone_guard`
  rejects any client-side phone write ("phone can only be changed
  through WhatsApp OTP verification"). The dashboard shell gates on
  `phone_confirmed_at` (once per account — Google re-logins are never
  re-asked) via `/verify-phone`.

### Group J: Guidance values (migration 20260923051521)

- `guidance_value_sources` and `guidance_value_rates`: Karnataka guidance
  value notifications imported from the IGR PDFs by a platform admin
  (`/admin` → Guidance values), one rate row per area / road / survey
  range and property class (`residential_site`, `residential_apartment`,
  `commercial_site`, `commercial_apartment`, `industrial`, `agricultural`,
  `other`) with its unit (`sqm`, `sqft`, `acre`, `gunta`, `hectare`).
  `seq` (20260924043939) records insertion order so the parser can carry
  the last saved row's headings into the next page range.
  Public government data shared by every tenant, so these two tables
  deliberately have **no `account_id`**; RLS is on with no policies and
  only the service role reads or writes them.
  `search_guidance_value_rates(query, district_pattern, limit)` returns
  trigram candidates (service role only). PDFs live in the private
  `guidance-value-sources` bucket.
- `property_guidance_values`: a guidance value saved against a property
  or transaction — the schedule, the chosen rate id plus a snapshot of
  it, areas in sq.ft, and land / building / total value recomputed by
  the server. Account-scoped with `is_account_member()` RLS.

### Group K: AI keys (migration 20260924060500)

- `ai_provider_keys`: the Gemini key pool managed from `/admin` → AI keys.
  `key_ciphertext` is AES-256-GCM under `ENCRYPTION_KEY` (same as WhatsApp
  tokens); `key_hint` is the last four characters for display. `scope` is
  `general` or `import` (guidance value import only), `priority` orders
  the pool, and `resting_until` / `last_error` / `last_used_at` are written
  by the Gemini client itself so every instance shares one view of a key
  that ran out. `last_alert_at` (20260924063000) throttles the
  exhausted-key alert to platform admins to one per six hours. Platform-level: **no `account_id`**, RLS on with no
  policies, service role only. The environment variables `GEMINI_API_KEY`
  and `GEMINI_FALLBACK_API_KEYS` are the fallback when the table is empty.
- `ai_key_topups`: credit top-ups recorded against a key (amount, USD or
  INR, date). The panel's estimated remaining balance is the last top-up
  minus estimated spend since it; Google exposes no real balance.
- `ai_call_log.key_label` (same migration) records which key served each
  call. `ai_key_daily_usage(days)` aggregates calls, failures and tokens
  per Asia/Kolkata day, key label, model and feature (service role only).
  A daily job deletes entries over 30 days old, so it reaches no further.
- `copilot_live_results` (20261229124300): the last five Helper Live results
  of a member in an account, deleted after 30 days by the same job. The member
  reads their own; only the service role writes. Personal to the login.

### Group L: Connected apps (migration 20261211064744)

OAuth for the hosted MCP connector at `/api/mcp` (`src/lib/auth/oauth/`).
Every secret is stored as a SHA-256 digest. All four tables have RLS on and
are written only by the service role.

- `oauth_clients`: apps registered through dynamic client registration
  (`client_name`, `redirect_uris`, `token_endpoint_auth_method`,
  `client_secret_hash`). Platform-level: **no `account_id`**, no policies.
- `oauth_grants`: one row per app an owner or admin connected to a workspace
  (`account_id`, `user_id`, `client_id`, `scopes`, `last_used_at`,
  `revoked_at`). Revoking the row kills every token under it. Owners and
  admins can read their account's rows.
- `oauth_authorization_codes`: single-use, five-minute codes bound to a PKCE
  challenge; `grant_id` records the connection a code created so a replay can
  revoke it. No policies.
- `oauth_tokens`: access and refresh token pairs under a grant. A refresh
  stamps `rotated_at` on the old row and inserts a new one. No policies.

### Group M: Billing after a workspace is deleted (migration 20261227113851)

- `subscription_cancellations`: the Razorpay subscriptions a deleted workspace
  leaves to be cancelled (`account_id`, `razorpay_subscription_id`, `ends_at`
  for a plan already due to end, `attempts`, `next_attempt_at`, `last_error`,
  `stuck` once it needs a person).
  A `BEFORE DELETE` trigger on `accounts` writes the rows inside the delete's
  own transaction, from `workspace_razorpay_subscriptions()`, so a refused
  delete leaves none.
  `account_id` is **not a foreign key**, because the row outlives the
  workspace. The app and `/api/cron/subscription-cancellations` delete a row
  only once Razorpay reports the subscription ended, so any row still here may
  still charge someone. A checkout that replaces a subscription whose payments
  failed queues the old one here too. `/privacy` says what a row holds and when
  it is erased, so change it with this table. RLS on, no policies: service role
  only.

### Group N: Payment refunds (migrations 20261228121500, 20261230182500, 20261230182600)

- `payment_refunds`: one row per Razorpay or Stripe refund, written by that
  gateway's webhook: `gateway`, `razorpay_refund_id` (unique),
  `razorpay_payment_id`, `razorpay_order_id`, `kind`, `status` with the time the
  gateway reported it in `status_at`, `amount` and `payment_amount` in the
  currency's smallest unit, `refunded_at`, `credits_removed` with who and when.
  For Stripe the `razorpay_*` columns hold its refund, payment intent and
  checkout session ids. `account_id` is **nullable**: a refund of a payment no
  workspace here is known for has kind `unmatched`. `/privacy` says what is kept
  when that is because the workspace was deleted, so change it with this table.
  RLS on, no policies: service role only.
- `refund_unused_credits(refund)` returns what is left of the credits the
  refunded payment bought, per bucket, counting the oldest credits as used
  first. `remove_refunded_credits(refund, admin)` takes exactly those back and
  writes `refund` rows with a negative amount to `credit_transactions`.
  `admin_payment_refunds(months)` feeds Admin → Billing. Service role only.

### Group O: Credit top-up orders (migrations 103, 20261228132040)

- `razorpay_orders`: one row per Razorpay credit top-up, saved before the buyer
  can pay: `account_id`, the unique `order_id`, `package_key`, `amount` in
  paise, `currency`, `status` and the `payment_id` once paid. The webhook reads
  what was bought from it and sets `status` to `paid`, which is what
  Admin → Billing counts as top-up revenue. That happens only once the payment
  is in `billing_payments` for this workspace and order, with the details
  reported. An order whose credits were added but whose payment was not saved, or
  is saved with different details, is still open. Members can read their workspace's
  rows; only the server writes them.

### Group P: Payments received (migration 20261230182500)

- `billing_payments`: one row per payment a workspace makes to us, unique on
  `gateway` and `payment_id`: `kind` (subscription, credit_topup or
  marketplace), `order_id`, `subscription_id`, `invoice_id` (Razorpay's invoice
  for a plan charge, not one of ours), `amount` in the currency's smallest unit,
  `currency` and `paid_at`. Each fact is what the gateway reported and stays
  NULL when it reported none. `save_billing_payment(...)` is the only way to
  write a row, for the service role too: the first report decides whose payment
  it is, later ones only fill what is NULL, and one that contradicts the row
  changes nothing and returns the names of what differed. A wrong first record
  can be corrected only by the database owner; the manual credit grant for its
  order then finishes the order. Payments made before this
  migration have no row. Admin → Billing does not read it: revenue
  still comes from `subscription_events` and `razorpay_orders`. `/privacy` says
  what a row holds, so change it with this table. A shorter copy outlives the
  workspace (Group Q). RLS on, no policies: service role only.

### Group Q: Payment records after a workspace is deleted (migration 20270101100000)

- `deleted_workspace_payments`: what a deleted workspace had paid
  ConvoReal, one row per payment and per processed refund (`entry` says
  which): `account_id`, `kind`, `product`, `amount_minor`, `currency`,
  `gateway`, `gateway_payment_ref`, `gateway_order_ref`, `gateway_refund_ref`,
  `paid_at` (for a refund, when it was made) and `deleted_at`. A BEFORE DELETE
  trigger on `accounts` writes it, from `billing_payments` and
  `payment_refunds`, and from `subscription_events`, `credit_transactions`,
  `razorpay_orders` and `account_marketplace_items` for a payment
  `billing_payments` does not hold; one found in both gives one row.
  `account_id` is **not a foreign key**, so the row outlives the workspace.
  `amount_minor` is NULL where neither the gateway nor the app stored the
  amount (older Stripe top-ups, marketplace purchases and some plan payments).
  `retain_until` is generated: 31 March, seven years after the
  financial year of `paid_at`; nothing is erased while the
  migration's own hold over every row stands. RLS on with no policies; the service role can
  only read. The row holds no name but is not anonymous: its references match
  the gateway's records, and `account_id` matches `account_lifecycle_log`, the
  separate admin log that has an entry for every deletion by an owner or a
  platform admin and no erasure date; it keeps the workspace name, and the
  members' emails when a platform admin deleted it. `/privacy` describes both,
  so change it with them. The period is provisional and the rows are not a
  substitute for invoices or books: see
  `docs/deleted-workspace-payment-retention.md`.
- `deleted_workspace_payment_holds`: keeps matching rows past `retain_until`,
  for an audit, appeal, investigation or claim. Blank `account_id`,
  `paid_from` or `paid_to` match everything, and a blank `keep_until` has no
  end. The service role can add a hold and change `keep_until`, never delete
  one.
- `erase_expired_deleted_workspace_payments()` is the only way a payment row is
  erased: past `retain_until` in India and under no hold. The daily
  `cleanup-images` cron calls it.

---

## 3. Database Indexes Strategy

To guarantee rapid loading times, the schema includes target indices:

1. **Tenancy Indexing**: `idx_[table]_account` on `account_id` across all parent tables.
2. **Search Indexing**:
   - `idx_contacts_status` on `contacts(status)`
   - `idx_contacts_phone` on `contacts(phone)`
   - `idx_todos_contact` / `idx_todos_property` on `todos`
   - `idx_properties_owner_contact` on `properties(owner_contact_id)`
3. **Draft Indexing**: `idx_one_active_run_per_contact` on `flow_runs(account_id, contact_id) WHERE status = 'active'`.
