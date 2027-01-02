# Copilot module

The in-app AI helper: floating assistant, deterministic guided tours,
rule-based proactive nudges, and a self-learning Q&A cache. Free for all
subscribers — no credit burn. See
[`docs/GUIDE_MOBILE_APPLICATION_PORTABILITY.md`](../../../docs/GUIDE_MOBILE_APPLICATION_PORTABILITY.md)
for the web/native split.

## Entity references

Staff can type `#` for properties, `@` for contacts, and `&` for calendar
events. Both clients call `GET /api/copilot/entities`; the route applies the
caller's RLS and account scope, returns a bounded ranked list, and never sends
full contact numbers. Selected `{ kind, id, label }` references are authorized
again by `POST /api/copilot` before deterministic navigation. The trigram-backed
search fields are defined in migration `20260902021006_copilot_entity_search`.

## Contact search

A staff question of the form "which contacts are looking for residential
in JP Nagar under 2 Cr?" is answered from the account's own contact rows,
before the tour matcher and outside the answer cache. `contact-search.ts`
recognises the question and parses it lexically into locality stems
(`src/lib/locality-match.ts`), type probes, a BHK band, a budget band and
deal types; only phrasing the parser cannot read goes through the
existing preference extractor (`src/lib/ai/preference-extraction.ts`),
so the common questions cost no model call. `contact-search-query.ts`
then calls `copilot_find_contacts` (migration
`20261004125900_copilot_find_contacts`), a `SECURITY DEFINER` function
guarded by `is_account_member()` that matches the flat columns, the
`pref_*` columns and every active `requirement_profiles` entry, skips
merged, archived, dead and parked contacts, and returns the top four with
a total. The answer carries one `links[]` entry per contact (name,
classification, budget band, matched area — never a phone number) that
opens the contact card on web and natively on mobile, and always a link into
the Contacts list. That link carries the criteria through one contract,
`contactListFilterParams`: a `search` phrase in the grammar both list
parsers read ("3 bhk flat in HSR Layout under 2 cr", naming the first area,
since neither parser reads two — `src/lib/search-parser.ts`
on web, the locality expansion in `mobile/lib/contact-area-options.ts` on
mobile) plus `budget_min` / `budget_max`, which the mobile tab seeds into its
budget filters because its search box does not parse prices. The result is built from live rows for one
account, so it returns before the shared cache and is never stored there.

## Property interest

"Which buyers showed interest in Adithi's property?" is a different
question from the contact search above: it asks who already engaged with
one listing, not who would fit it. `property-interest.ts` recognises it
first — ahead of the contact search, which used to read "Adithi's
property" as a locality — and names the listing from a `#` reference, a
`PROP-…` code, its owner (a possessive, "property where X is the owner",
"owned by X", an `@` contact), a quoted or `called …` title, a described
one ("the Banashankari commercial plot"), or nothing but a time window
("who enquired today" reads every listing since IST midnight). A `#` or
`@` typed into the text is read even when the client sent no selected
reference for it — "interested buyers for the #KHB Plot for sale in
Suryanagar phase 2 property" looks the title up, and "@Ramesh" is read
as the name — so the answer never falls through to the model because a
picker chip was lost. The verb
narrows the signal (enquired, viewed, shortlisted, site visit, liked) and
"this week" / "last 7 days" the window. The reverse form — "what has
Ramesh enquired about?", "which listings did @Ramesh view?" — lists the
listings one contact engaged with. `property-interest-query.ts` resolves
the owner, listing or contact under the caller's RLS (bounded `ilike`
lookups on `copilot_search_text`, as the entity picker does) and then
calls `copilot_property_interest` (migration
`20261010114941_copilot_property_interest`), a `SECURITY DEFINER`
function guarded by `is_account_member()` that unions
`contact_property_inquiries`, identified `showcase_events` views, `deals`,
site-visit `appointments`, `journey_items` (with stage and drop state) and
`property_likes` per (listing, contact), latest first, never the listing's
own owner, each row with the contact's WhatsApp thread (`conversations`,
one per contact per account since migration 229). The answer carries one
`links[]` entry per contact (or per listing in the reverse form), a
`Message …` link into that thread (`/inbox?c=…` on web, the native
conversation screen on mobile) for every contact whose thread the caller
can open — the function is `SECURITY DEFINER`, so the query layer re-reads
the returned thread ids through the caller's RLS client and keeps only the
ones `conversations_select` (migration 162) lets that agent see — the
listing itself, and the listing-audience picker when more engaged than it
can show — no phone numbers, no model call, and nothing enters the shared
cache. The contact and thread links are how staff act on the answer
without leaving the Helper's context: tap the name for the card, Message
to reply on WhatsApp. A question that names no
listing ("who viewed my property") asks for one rather than guessing.
A name that matches several listings — a project such as "all the buyers of
the project Meridian Park. Thank you." — reads up to twelve of them, ignores
the courtesy closing and the leading "project", and returns the ten latest
contacts when the member asked for all of them (six otherwise).

## Helper Live (talk to it, watch it work)

`src/lib/copilot/live/` and `POST /api/copilot/live`. The member taps the
Helper button, which starts Live at once (CPL-039), then speaks or types a task ("list the buyers of Meridian
Park", "deals above 2 crore", "what visits do I have this week"). The Helper
shows the task with a Stop button, stays on the member's screen while it reads, and ends with a
result card of tappable records and honest caveats (CPL-020 to CPL-022).

- **One tap to Live (CPL-039).** `launcherTarget` (`live/client.ts`,
  shared by web and mobile) decides what the Helper button opens: Live, or the
  Helper where Live is off and on mobile while a tour points at the button.
  **Guides and chat** above the Live bar opens the full Helper, which still
  has its own Helper Live row; **Type instead** stays on the bar. The web
  sidebar entry still opens the Helper.
- **Turn-based over HTTP, not a streaming voice provider.** One utterance is
  one request; the route streams newline-delimited `LiveEvent`s
  (`protocol.ts`): `task`, `status`, `navigate`, `result`, `answer`, `error`,
  `done`. It uses the existing Gemini key and transcription route, so there is
  no new provider, token broker or CSP host.
- **Feature-agnostic by catalogue.** `catalog.ts` describes each record kind
  once (table, safe columns, filters, sorts, page, how to title a row).
  `records.ts` reads any of them; text search goes through the
  `copilot_live_text_search` SQL function (SECURITY INVOKER, so RLS decides),
  which also searches tags, notes, areas and requirement profiles. A new
  feature joins Live by adding one catalogue entry and one branch in that
  function.
- **Invoices that exist (CPL-062).** `invoices` is a record kind in
  `catalog.ts`. Its `status` filter takes `unpaid` as a group (issued or
  sent), the select takes only `bill_to->>name` from the billing block, and a
  worded search runs in the app (`words`, the newest 500 of the account)
  because `copilot_live_text_search` does not cover the table. Sending,
  issuing and marking paid stay on the invoice.
- **Call from a row (CPL-061).** `call.ts` decides which rows get a Call
  button (a contact row that is not a choice or a ticked person). The client
  reads `id, name, phone` for that one contact on the tap and hands it to the
  app's existing call flow (`LogCallPrompt` on web, `useCallLog` on mobile).
  The catalogue still selects no phone number, and the model is told to
  answer "call <person>" with the person's row.
- **A part of the city (CPL-060).** When the words for contacts or listings
  name a Bengaluru zone ("North Bangalore", "ORR"), `liveSearchZones` takes it
  out of the text and `copilot_live_area_search` narrows the records by the
  stems of that zone's localities (`src/lib/bengaluru-zones.ts`, the matching
  engine's list) and by the other words. It returns each row's locality text,
  and `liveZoneRowMatches` confirms the row by the engine's `localityStems`,
  as whole stems (the engine's bare-substring tier would read HAL into every
  "-halli"). A road and the part's own name are whole phrases over
  `liveAreaText`, which the SQL mirrors: "Brigade" alone is not Brigade Road,
  "Old Airport Road" is not Airport Road, "South-East" is not East. The result carries `zones`, and the model
  is told the part was searched whole.
- **The model never writes names.** `agent.ts` runs at most three rounds of
  tool calls (`find_records`, `who_engaged`, `who_was_sent`) and a final step that points at
  rows by handle (`r1`, `r2.3`). The server builds the card from the rows.
- **Reads only.** Instructions and how-to questions go to `answerQuestion`.
  An answer that needs the chat (several confirm cards, a question of which
  record, a tour, a mobile coverage notice) comes back as an `answer` event and
  the client hands it to the normal Helper. An answer of words and links is
  shown in the Live card as a `result` with `text`, so Live stays open
  (CPL-031).
- **One confirm card stays in Live (CPL-058).** `command-card.ts` turns a
  single drafted change into a `result` with `command`, and the card's button
  posts to `/api/copilot/actions` like the chat's confirm, so nothing about
  saving is new. The client sends `cards: ['command']`; without it the answer
  is handed over as before. The card carries `command.said`, everything the
  member said for the draft, and `liveHistoryText` keeps it as an `Asked:` line
  in the conversation. When the next words correct the draft the model replies
  `{"helper": true, "revise": true}` and the server runs the command again on
  `said` plus the correction. The client names the waiting draft in `draft`,
  and `runCopilotCommandReplacing` cancels it and gives its command back once
  the new draft exists, so a chain of corrections costs one command.
  Spoken "confirm" and "cancel" are answered in words; only the button saves.
- **A note on a client (CPL-059).** The model replies
  `{"note": {"about": "r1.1", "text": "..."}}` after finding the contact, and
  `note.ts` turns it into a `result` with `note` (`id`, `contactId`, `text`).
  The card's button posts it to `/api/copilot/live/note`, which inserts into
  `contact_notes` with the member's own client under the draft's id, so a
  retry adds nothing. A spoken change redrafts the note from the conversation;
  `{"note": {"save": true}}` is answered in words. It is not a Helper command
  and uses no monthly allowance.
- **Broadcasts (CPL-029).** One message to many people (`isLiveBroadcast`)
  always goes to the model, which reads the people and replies `broadcast`
  with the lists and its draft. The server repeats the interest read through
  `copilot_property_interest_v5` (up to 500 people, where the card's own list
  stops at ten), decides who gets it (below) and puts `{ name, message, contactIds }` on the result. The
  client hands that to the New Broadcast composer through
  `src/lib/broadcasts/prefill.ts`, in memory, for one navigation. Live never
  calls the send route. A cut-off model reply still yields the broadcast, with
  a plain default draft.
- **Greeting cards (CPL-054).** `readGreetingRequest` (`greeting-request.ts`)
  spots "create a New Year card for my clients" without the model; another
  language reaches the same `buildLiveGreeting` through the model's `greeting`
  reply. The result opens the Greetings screen, and because composing spends
  credits the go-ahead travels in memory (`src/lib/greetings/live-compose.ts`),
  for that one navigation, never in the address. Sending stays on that screen.
- **Who gets a message (CPL-041 to CPL-043).** The model only names lists;
  the server decides. `readLiveAudience` (`live/people.ts`) reads the role out
  of the member's own words ("the buyers", "not the agents"), with the model's
  `who` as the fallback for a role said earlier. `findLivePeople` reads each
  person through `copilot_live_people` (SECURITY INVOKER) and `sortLivePeople`
  puts them in one of three groups: ticked, weaker matches (unticked) and left
  out with the reason. `ticks.ts` keeps the title and `contactIds` in step with
  the ticks on both clients. A portal enquiry counts as a bulk import, not
  interest, when the same person has five or more within a minute.
- **From the member's own WhatsApp (CPL-044).** `isLiveFollowUp` spots the
  request; the newest broadcasts are read first unless one is open, and the
  model answers `followUp` with a broadcast handle. `findLiveUnreached` lists
  the `failed` and `rate_limited` recipients. The clients walk the ticked
  people one chat at a time (`follow-up.ts`): `POST
/api/broadcasts/[id]/personal` checks the person again and returns their
  `wa.me` link with a tracked listing link, writing nothing; `PATCH` records
  the send once the member says it went. `personal_sent_at` keeps Retry from
  messaging them again. Nothing is known about delivery on a personal number,
  only whether the link was opened.
- **WhatsApp limits (CPL-045).** `undeliveredReason` returns `warning` for a
  marketing limit (131049, 130472, or a future
  `whatsapp_marketing_suppressed_until`) and `blocked: 'limit'` when the
  business number was rate limited or is still retrying. People with a warning
  sit under `LIVE_LIMITED_HEADING`, never start ticked, and the warning shows
  again before their chat opens. Blocked people have no tick and the `POST`
  refuses them with 409; Retry failed on the broadcast is the way back. A
  failed recipient with no known reason is `unknown` and blocked too, because
  older rows hold marketing-limit failures without one.
- **“From my personal WhatsApp” (CPL-046).** `isLiveFollowUpHere` takes it as
  a follow-up when a broadcast is open, on the card (`result.about`) or its
  failures were asked about just before. Otherwise `buildOwnWhatsAppResult` gives the words and the
  contacts; the business inbox is never opened.
- **What was sent before (CPL-047).** `broadcast-history.ts` reads the newest
  broadcasts: `findLiveDelivery` for limits and missed messages on the
  broadcast card, `findLiveSent` for the model's `who_was_sent` tool and the
  already-sent count. `listing-offer.ts` words the listing at the end of the
  message.
- **Out of the way (CPL-048).** `tucked` shrinks the bar to a button after a
  screen change while nothing is going on. `liveSharePeopleWarning` is asked
  before a list of clients is shared.
- **Choices, never "#" (CPL-030).** A share or complete instruction with
  nothing selected is no longer handed to the Helper's "select it with #"
  reply: the model looks the name up and replies `choose` when unsure. The
  card's rows then carry `pick`, and a tap runs the same task again with
  `picked` (kind and id, validated in `screen.ts`). If the Helper still
  answers with a # / @ / & request, `chooseInstead` shows records to tap.
- **Use what the app already has (CPL-034).** Live opens the app's own
  screens with things picked; it does not rebuild them. Sharing a listing with
  someone is the `share` reply: `buildShareResult` returns a result whose
  `share.navigateTo` is `/inventory?sharePropertyId=…&shareContactIds=…`, and
  both clients open it at once without raising a card. Web's inventory page
  hands the ids to `PropertyShareDialog` (`preSelectedContactIds`); mobile maps
  the link in `appHrefForWebRoute` and the property screen opens
  `PropertyShareSheet` with those contacts. `share-prefill.ts` reads the ids
  (record ids only, 20 at most). A share request is never handed to the Helper
  early, so the person is looked up too; if the model cannot answer, the
  Helper's own share card is the fallback. Add the next existing flow the same
  way: a reply that names records, and a link the existing screen already
  understands.
- **The record open on screen (CPL-036).** `liveOpenRecord` in `client.ts`
  reads the listing or contact from the route (`/property/<id>` in the app,
  `?propertyId=` on web) and both clients send it as `open`. The route checks
  it like `picked`, the agent re-reads it as handle `o1`, and "this" means
  `o1.1`. On web a listing or contact opened from a list does not change
  the address, so those views call `showLiveOpenRecord` (`open-record.ts`)
  while they are open. A listing the member selected or named by code is
  handed to the model the same way.
- **The bar while listening (CPL-038).** Both bars keep the last level the
  microphone gave in `levelRef`; `LiveVoiceWave` samples it every
  `VOICE_WAVE_TICK_MS` and scrolls one bar (`nextVoiceBar` in
  `voice-activity.ts`, shared by web and mobile). `enter(phase)` opens the
  panel for listening and closes it for idle and working; touching the words
  toggles it. The panel is only as tall as its handle and the wave
  (`LIVE_WAVE_PANEL_HEIGHT` on mobile, `h-7` on web). On mobile `liveDockBottom` (`mobile/lib/copilot-live.ts`) puts
  the bar above the floating tab bar on a tab screen and at the bottom edge
  elsewhere, and `liveResultMaxHeight` ends the result card above it.
- **Sharing a result (CPL-037).** The card's Share button sends
  `liveResultToShareText` (`share-text.ts`). When the result lists listings,
  the client first posts their ids to `POST /api/copilot/live/share-links`,
  which keeps the ones on the showcase, records one `showcase_share_links` row
  (pinned listings and the result's title as `label`) and returns each
  listing's public link carrying `?s=<share>`, plus one link for all of them.
  Pulse names visits by that label. The route needs a member who may make
  changes and fails when the share row cannot be written, so no link goes
  out untracked. Copy is unchanged and makes no request.
- **Who a share is for (CPL-040).** When the result lists listings, Share
  first shows "Who is this for?" (`live-share-to.tsx` on web,
  `ContactPickerSheet` on mobile). A chosen contact goes to the same route as
  `contactId`: it answers 404 for a contact outside the account and 409 for one
  marked Do not contact, leaves buyers-only listings out for an agent
  (`withheld`), adds `&v=<contact>` to every link and stores `contact_id` on
  the share row. `liveShareChatUrl` opens their WhatsApp chat, then the client
  posts the listings to `/api/contacts/[id]/share-listings`. Web opens the tab
  before the request, because a later one is blocked as a pop-up. Pulse's
  Shared links view (`pulse_shared_links`, PLS-017) reads the result.
- **No invented actions (CPL-035).** The Helper's written answer can only
  guide. `honest-reply.ts` replaces a reply that claims something was sent,
  changed, noted, saved or selected, or that points to a card it says it
  prepared, and that reply is not cached. A cached
  answer that makes such a claim is treated as a miss. A command card's reply
  returns before the guard, so it is never checked.
- **Clients.** Web: `src/components/copilot/copilot-live.tsx`. Mobile:
  `mobile/components/copilot-live.tsx`. Both share `client.ts` (stream
  reader) and `voice-activity.ts` (pause detection, listening window).
- **One tap, one utterance (CPL-025).** Nothing reopens the microphone except
  the member. Every stop bumps a capture counter, so a recording or transcript
  that finishes late is ignored. Live runs a transcript only when it is both
  `autoSend` and `direct`; the Helper chat mic, held on purpose, needs only
  `autoSend` (CPL-012).
- **Follow-ups (CPL-027).** While a card is open the client sends `screen`
  (record kinds and ids). `screen.ts` validates it, the agent re-reads the rows
  as handles `s1`, `s2`, and the model narrows them (`within`), drafts messages
  to them (`message`) or names them for the Helper (`about`).
- **See all (CPL-026).** `list-link.ts` maps a query to the list screen's link
  and says whether every filter carried over.
- **Reading aloud (CPL-028).** Web uses the browser's voice. Mobile calls
  `POST /api/copilot/speak` and plays the file with `expo-audio`; adding a
  native speech module would change the app fingerprint and stop over-the-air
  updates to installed apps. `GEMINI_TTS_MODEL` overrides the voice model.
- **Results stay (CPL-024, CPL-051).** The live route saves each result to
  `copilot_live_results` (`saved-results.ts`): five per member and workspace,
  30 days. `useLiveResults` on each app puts the session's results in front of
  the saved ones. Rows are stored by record id and filled in when opened, and
  people who must not be messaged any more lose their tick. The mobile query
  cache leaves them out, so they are never on the device.
- **Names for the transcriber (CPL-032).** `voice-vocabulary.ts` reads up to
  140 project, area, people and listing names of the account (agents and the
  most recently updated contacts) and the transcribe route passes them as
  spelling hints. They are data in the user part of the prompt,
  and the instruction forbids adding a name that was not spoken.
- **Waiting time (CPL-033).** Transcription and Live steps pass
  `thinking: 'low'` to `generateJson`; a model that rejects the setting is
  asked again without it and remembered. Live steps have 4,000 output tokens,
  because reasoning counts against the cap and 2,000 cut a step off in
  production. While the words are written down the bar says so.
- **Limits.** `RATE_LIMITS.copilotLive` (8 a minute per member) and
  `copilotLiveDaily` (120 a day per account). Kill switch:
  `NEXT_PUBLIC_COPILOT_LIVE_ENABLED=false`.

## Confirmed actions

Staff with agent-or-higher access can ask to mark one selected `&` calendar
event completed or continue to sharing one selected `#` property. These are
deterministic intents in `actions.ts`; free-form model output can never choose
an action or its target. Every proposal shows its exact target and requires a
separate confirm tap. Viewers receive guidance without an action.

Calendar completion calls `POST /api/copilot/actions`. Migration
`20260902090235_copilot_confirmed_actions` installs the narrowly scoped RPC,
rechecks membership at execution time, locks the event, rejects cancelled
events, and records the before/after state in an append-only execution ledger.
The proposal UUID is the idempotency key, so retries return the original result
without a duplicate logical write.

Property sharing is a confirmed navigation handoff, not a send action. Web and
mobile open their existing share composer with the selected property; the user
still chooses recipients/channel and confirms the actual outbound message in
that flow.

Chat messages stay selectable and provide a per-message Copy control on web and
mobile. Mobile desktop handoffs use an external browser surface so ConvoReal's
Android App Links cannot route the desktop-only URL back into the native app.

Sharing a new listing with an existing listing's audience is resolved before
generic share actions, tours, and the answer cache. The helper gives the existing
platform-specific audience-picker steps, explains that the audience comes from
enquiries and tracked showcase views, and leaves recipient review and sending
in the share composer. When the question contains exactly one `PROP-…` code, the
API resolves it inside the caller's account and returns a structured link that
opens that property's audience picker directly. The answer names both the web and
mobile app locations; web shows separate web and app links, while the app shows a
native link. View-only users receive role guidance without the link. Mentioning an
already-added property does not start the Add Property tour.

The Helper composer also accepts voice instructions on web and mobile, spoken in
English, Hindi, Kannada, Telugu or Tamil (mixed with English words is fine). Audio
is sent to `POST /api/copilot/transcribe`, where `transcribeCopilotVoice()`
(`voice-transcribe.ts`) returns, in one Gemini call, the words as heard in the
original language and script, an English translation, the language and a
clarity verdict (`clear`, `unsure` or `unclear`). `readVoiceTranscript()` in
`voice-quality.ts`, shared by web and mobile, decides what happens next:

- A `clear` transcript in one of the five languages is sent as a Helper message at
  once, in English, so command recognition and answers work the same for every
  language. The original words are shown under the message ("Heard in Kannada:
  …") so the member can see what was understood.
- An `unsure` or partly `unclear` transcript, or speech in another language, is
  placed in the composer with a note to check it; nothing is sent until the member
  taps send.
- Nothing intelligible returns 422 and asks the member to try again. A transcriber
  failure (quota, network, an unreadable reply) returns 503 and is not logged, so
  an outage does not look like poor hearing.

Every transcript is recorded in `copilot_voice_transcripts` (language, clarity,
whether it was sent at once, the heard text and the English) so transcript quality
can be checked by language. A member can read only their own rows. The endpoint
accepts only bounded audio payloads and has its own per-minute and daily rate
limits. Typed commands are recognised in English and Hinglish only.

## Commands (schedule and update by voice or text)

An instruction such as "Site visit with Ramesh tomorrow at 5 pm" or "Remind me
to call the owner on Friday" becomes a confirm card instead of a guide. The same
card appears on web and mobile, and nothing is saved until the member taps
confirm.

- **Recognition is lexical.** `recognizeCommand()` in `commands.ts` decides
  whether a message is an instruction without a model call. Questions and
  how-to phrasing ("how do I schedule a site visit?") keep their tour or answer.
- **No day or time, so it asks.** "Schedule a follow-up with Ramesh" names
  what and who but not when. `needsScheduleTime()` spots it and the engine
  replies with `SCHEDULE_TIME_REPLY`, with no model call and no charge. When
  the next message is a day or time, `completeScheduleTime()` joins it to the
  instruction from the request history and the card is prepared as usual
  (CPL-023). A bare "schedule a site visit" still starts its tour.
- **The model only fills fields.** `runCopilotCommand()` in `command-store.ts`
  passes the message to the calendar's existing parser
  (`parseEventsFromInput`), resolves names against the account's contacts,
  properties and members, and stores each result as a `copilot_commands` row.
  The model cannot pick the action type outside `create_event` / `create_task`,
  and a name it could not match is shown as not linked rather than guessed.
- **Confirm reads the stored row, never the request.** `POST
/api/copilot/actions` with `{ actionId, type, platform, decision }` loads the
  row by id, account and member, and inserts the appointment or to-do through
  the caller's own RLS client. A retry returns the first result; a cancelled or
  day-old card is refused. A write the database refuses leaves the card
  confirmable and tells the member.
- **Old clients are unaffected.** The chat route runs commands only when the
  request carries `commands: true`, which the current web panel and mobile
  sheet send.
- **Kill switch:** `NEXT_PUBLIC_COPILOT_COMMANDS_ENABLED=false` turns commands
  off and leaves the rest of the Helper running.

### Updating a listing or contact

"Change PROP-1018 price to 1.75 crore and mark it east facing", or "Set @Suresh
as a Buyer" with the contact picked, becomes a card that shows each field before
and after (CPL-013).

- **The record is named, never guessed by the model.** The target is the one
  listing or contact picked with `#` / `@`, the PROP code in the message, or a
  natural reference (CPL-014). More than one picked record gets guidance, and
  nothing is charged.
- **Natural references.** "BTM property is now sold", "Change the Bilekahalli
  property price to 85 lakh", "Mark Ramesh as buyer": `record-reference.ts`
  scores the account's listings on their tags (a tag is the listing's nickname),
  project, locality, address parts and title words, with a one- or two-letter
  slack on longer words for misheard place names, and uses residential,
  commercial, type, BHK and for rent/sale words to separate listings in one
  locality; contacts are matched on their spoken name. `record-reference-search.ts`
  reads the rows through the member's own client. One clear best match becomes
  the card. Equal matches come back as up to five `choices`, with no model call
  and no charge; tapping one resends the instruction with that record picked.
  Natural recognition needs a field or a new state ("price", "email", "sold",
  "as buyer") and a word that could name a record, and a message with no match
  that names no listing or contact goes back to the normal answer
  (`passThrough`).
- **Same fields as the WhatsApp edit path.** `parseRecordUpdate()` and
  `buildRecordPatch()` in `src/lib/ai/record-edit.ts` decide the change against
  `EDITABLE_FIELDS`; `completeRecordPatch()` adds the derived rental yield, rent
  and lease total for both paths. A contact takes name, email, classification
  (from the allowed list), notes, budget (`min_budget` / `max_budget`) and
  areas wanted (`areas_of_interest`) (CPL-015). An inverted budget range is
  dropped, setting a budget clears `no_budget`, and the database triggers
  re-derive the budget band. A stored card that names any other field is refused at confirm.
- **Confirm writes only an unchanged record.** The card stores the record's
  `updated_at`; the write goes through the member's own RLS client and matches
  that value, so a record edited in between is refused with "changed after I
  read it", and a contact the member may not edit is refused as such.
- **Correcting a calendar card (CPL-055 to CPL-057).** `PATCH
/api/copilot/actions` with `{ actionId, type, platform, changes }` changes the
  title, date, time, contact or place on the stored proposal and returns the
  card again. Date and time travel as India wall-clock text. It writes no
  calendar record; confirm still saves only what is stored. When no time was
  said, `time_assumed` stays set until the member picks one.
- **Undo.** `POST /api/copilot/actions/undo` restores the stored earlier values
  for 24 hours, only while the record still carries the `updated_at` the
  confirm left. The restore changes that value, so only one tap can win;
  `copilot_commands.undone_at` is stamped after it, so a retry reports the
  finished undo and never one still in flight.
- **The card shows every change it will write.** A row is kept when the stored
  values differ, and shows the exact amount, full text or lease lines when the
  short form would look the same on both sides.

### Adding a listing or contact

"Add a 3 BHK flat in HSR Layout for 1.2 crore" or "Add contact Ramesh Kumar
98450 12345, buyer" becomes an "Add this listing?" or "Add this contact?" card
(CPL-016). `recognizeCommand()` reads it as `create` before any update wording;
`createRecordEntity()` picks contact or listing from the noun the add phrase
named, or a name followed by a phone number.

- **Same parser and checks as the rest of the product.** The listing is read by
  `parseListingFromImageOrText()` and checked with `validateDraft()` (title,
  price or rent, location) plus a type; the contact by
  `parseContactFromImageOrText()`, needing a name and a phone or email. What is
  missing is named in the reply and the command is refunded, as is a number the
  account already holds.
- **Confirm uses the form's own save.** `createProperty()` and `createContact()`
  in `src/lib/inventory/create-property.ts` and
  `src/lib/contacts/create-contact.ts` are what `POST /api/properties` and
  `POST /api/contacts` run, so plan limits, validation, duplicates, geocoding
  and the follow-on jobs are identical. Only whitelisted form fields are stored
  on the card and sent; a listing is saved unpublished.
- **One record per card.** The record takes the id reserved when the card was
  claimed, and confirm looks for it first, so a retried confirm returns the
  first result. Adds have no Undo; the card opens the new record.

### Try saying

Before the first message the Helper shows three example commands for the
current screen (CPL-017): `commandHints(pathname, language)` in
`command-hints.ts`, shared with the mobile sheet through `@shared`. They are in
Hindi, Kannada, Telugu or Tamil for a member using that language and English
otherwise, and they are not tappable, since a tap would spend a command on
made-up names. A test runs every English example
through `recognizeCommand()`. The `helper.commands` knowledge chunk answers
"what can you do", and the Help Centre guide `helper-voice-commands` is the
printable version.

### Usage meter

Commands are free: no credits are charged. Each account has a monthly allowance
by plan (`MONTHLY_COMMAND_ALLOWANCE`: Starter 20, Solo Pro 100, Team 300, Agency
1000), counted from the 1st of the month in IST. One instruction counts once
however many cards it produces, and an instruction that produced no card, or
failed, is not counted. The reply states what is left. When the allowance is
used up the Helper says so with the reset date, makes no model call, and the
calendar's own Add stays available. The count is the number of `metered` rows in
`copilot_commands`, so there is no separate counter to drift. A command is
reserved before the model call by `reserve_copilot_command()`, which serialises
reservations per account, so two members sending at once cannot both take the
last one; the reservation is released when the read fails or finds nothing.

## Platform awareness (mobile)

The Expo app calls the same `/api/copilot` route with `platform:
'mobile'`. The scaffold then appends the app's page directory
(`platform.ts`) and the contract adds a required `coverage` verdict:

- `full` — doable in the app; if a tour has `mobileSteps` the app offers
  to run it natively.
- `web_only` — the answer names the desktop page and the app renders an
  "open on desktop" link (`webUrl`).
- `partial` / `none` — the app offers the help desk: a `support_tickets`
  row (migration 244) filed via `/api/copilot/support-ticket`, triaged
  at Admin → Support, answered back over WhatsApp (platform sender) or
  email.

The web scaffold is byte-identical to before, so the agent KB version —
and every cached web answer — survives. Mobile answers hash to their own
KB version and cache in their own partition, carrying `coverage` on the
row. Tours declare mobile support via `mobileSteps` in `tours.ts`; the
app's hand-ported copy (`mobile/lib/copilot-tours.ts`) is drift-guarded
by `src/lib/mobile-parity.test.ts`.

## Cost model

AI is used only for genuinely novel free-form questions. Tours, nudges, and
common "how do I…" questions never call Gemini, and repeat questions are served
from the semantic cache. Ceilings live in `RATE_LIMITS.copilot*`
(`src/lib/rate-limit.ts`). Global kill switch: `NEXT_PUBLIC_COPILOT_ENABLED=false`.
A command makes one parser call and is capped by the monthly allowance above.

## How to add a guided tour

1. **Add a step target** — put `data-tour="my-target"` on the element the step
   should spotlight (a nav link, a button, a section). Prefer a stable element
   that's present whenever the step's route is active.
2. **Add the tour** to `TOURS` in `tours.ts`: an `id`, `title`, `description`,
   `triggers` (EN/Hindi/Hinglish regexes the intent matcher uses to launch it
   without AI), and ordered `steps`. The first step must be reachable from
   anywhere (`route: '/'`, `routeMatch: 'prefix'`, usually `requiresSidebar: true`).
   Step fields: `route`, optional `query`, `target`, `title`, `body`, `advanceOn`
   (`'click-target' | 'next' | 'route-change'`), and optional
   `skipIfNextRouteActive` for nav steps.
3. **Nothing else** — the tour appears in the helper's Guides list and the AI tour
   catalog automatically, and `tours.test.ts` enforces the registry invariants.

## Three audiences, one engine

The helper answers three different products from one codebase:

| Audience | Surface            | Route                | Mounted by                       |
| -------- | ------------------ | -------------------- | -------------------------------- |
| `agent`  | staff dashboard    | `/api/copilot`       | `CopilotWidget` (tours + nudges) |
| `owner`  | Portfolio (owners) | `/api/den/copilot`   | `PortalHelper`                   |
| `buyer`  | Portfolio (buyers) | `/api/buyer/copilot` | `PortalHelper`                   |

Each route does its own auth — staff resolve an account, portals resolve a
Den/Buyer context — then calls the shared engine (`engine.ts`). Portals get no
tours (they spotlight dashboard elements) and no nudges (they query staff data),
so `PortalHelper` is a deliberately lean widget rather than a fork of
`CopilotWidget`.

**Audience separation is enforced three ways**, because an owner must never be
answered out of the agent corpus: retrieval filters chunks by audience, the
route allowlist is per-audience (`navigateTo` can't cross surfaces), and the
shared answer cache is partitioned by KB version — the three scaffolds differ,
so their hashes differ, and `match_copilot_qa` can't return the wrong one. That
last one is a property of the data rather than a filter someone has to remember.

## Knowledge: chunks + retrieval

App knowledge lives as retrievable chunks in `chunks.ts` — four kinds:
`page` (one per area of a surface; these routes are the `navigateTo` allowlist),
`concept` (cross-cutting ideas like credits or the 24-hour window), `howto`
(task recipes not covered by a tour), and `limit` ("we can't do X, here's the
nearest thing we can" — grounds refusals and keeps `unsupported` phrasing
consistent; source new ones from `copilot_unmet_requests`).

Every chunk carries an `audience` (defaulting to `agent`). A chunk belongs to
exactly one — say a shared idea twice, in each audience's own words, rather
than writing one paragraph that hedges for all three.

Per question, `retrieval.ts` puts the current page's chunk plus the top-6
scoring chunks into the prompt — nothing else. Scoring is semantic (cosine
against `knowledge-index.gen.ts`, reusing the question embedding the cache
already paid for) with automatic lexical fallback per chunk when the index is
missing or stale, so the helper works before the index is ever generated.

### Measuring commands

Admin → Demand reads `copilot_command_summary()` and `copilot_voice_summary()`
through `/api/admin/copilot-usage` (CPL-018). They count `copilot_commands` rows
per type, platform and voice (instructions, cards, confirmed, cancelled, undone,
still open) and `copilot_voice_transcripts` per language and clarity.
`summarizeCommandMetrics()` in `command-metrics.ts` turns them into the tiles.

### How to add / edit knowledge

1. Edit `chunks.ts` (2–4 plain sentences per chunk, ≤400 chars).
2. Run `npm run copilot:index` (needs `GEMINI_API_KEY`) and commit the
   regenerated `knowledge-index.gen.ts`.

Guard rails in `chunks.test.ts`: every area with a `page.tsx` on **any** mounted
surface — dashboard, owner portal, buyer portal (the `SURFACES` table) — must
have a `page` chunk for that audience, so a new page anywhere fails CI until
covered or consciously listed in `UNCOVERED_ROUTES`. Every audience must also
own at least one `limit` chunk, or it cannot refuse anything honestly. And a
populated index must match the corpus exactly (editing a chunk without
re-running the script fails CI).

### Cache invalidation is two-tier

Each cached answer records the chunk versions it was built from
(`source_chunks`); editing a chunk retires only the answers that used it.
Changing the prompt scaffold — rules, page directory, tours, output contract —
rotates `KB_VERSION` and retires everything. No manual cleanup either way.

## How to add a proactive nudge

Add a rule to the `rules` array in `nudges.ts`: a priority, a threshold check
against an existing query loader (`src/lib/today|radar|pulse/queries.ts`) or a
cheap head-count, and template copy with a CTA (`href` or `tourId`). Rules run
under `Promise.allSettled`, so one failing rule never blanks the others.

## Unmet requests (demand signal)

When a user asks for something ConvoReal cannot do, the model names the missing
capability in a short canonical phrase (`unsupported` in the JSON contract) and
`unmet.ts` records it in `copilot_unmet_requests` (migrations `236` and `238`,
**applied manually in the Supabase SQL Editor**). One row per
(account, audience, capability) — an owner asking for something is a different
product signal from an agent asking for it. Repeat asks bump `request_count`,
so the table grows with distinct capabilities rather than with traffic. Cached "we don't do that" answers are re-logged on
every hit, otherwise only the first user to ask would ever be counted.

Grouping relies on the model reusing its own phrasing, so `sanitizeCapability()`
drops anything long, sentence-shaped, or carrying PII rather than storing a key
nothing will match.

The ranked backlog is rendered at **Admin → Demand** (super-admin only,
`/api/admin/copilot-demand`), or straight from Studio:

```sql
SELECT audience,
       capability_key,
       min(capability)            AS capability,
       count(DISTINCT account_id) AS accounts,
       sum(request_count)         AS asks,
       max(last_requested_at)     AS last_asked
FROM copilot_unmet_requests
GROUP BY audience, capability_key
ORDER BY accounts DESC, asks DESC;
```

## Self-learning cache

`copilot_qa_cache` (migrations `109` and `236`, **applied manually in the
Supabase SQL Editor**) stores validated answers keyed by a 768-dim question
embedding. Similar questions from any user of the same audience are served
after deterministic validation (similarity ≥ 0.90, matching KB version, live
tour/route, current source chunks, < 90 days, not community-downvoted). Everything is best-effort:
if the table isn't migrated or the service key is missing, lookups/stores fail
silently and the helper falls back to Gemini.
