# Helper Voice Commands — Design & Implementation Plan

> Status: **shipped**, 18 December 2026. All five slices are live on web and mobile (§7); the
> usage review in §8 is due around 15 January 2027. The founder's decisions are recorded in §9.
>
> Originally revised 18 December 2026. This replaces the first draft ("Copilot Live"),
> which planned a real-time, always-listening voice agent. That design is kept as a later phase
> (§11) behind a usage gate. The idea came from OpenAI's Skydive (talk to it, it operates the
> screen). Do not ship under that name.
>
> For the implementing model: read `AGENTS.md`, `mobile/AGENTS.md` and
> `src/lib/copilot/README.md` first. **Every slice ships on web and mobile in the same pull
> request (AGENTS.md §2.8).** After every slice:
> `npm run typecheck && npm run lint && npm test`, then the same three in `mobile/`.

---

## 1. Why the plan changed

Production usage over the 90 days to 18 December 2026:

| Signal                                                   | Count             |
| -------------------------------------------------------- | ----------------- |
| Accounts                                                 | 17                |
| Helper chats (`copilot_events`)                          | 12, from one user |
| Helper voice transcriptions (`voice_transcribe`)         | 0                 |
| Helper confirmed actions (all time)                      | 0                 |
| Listings parsed from a description (`listing_parse`)     | 157               |
| Listing updates by instruction (`listing_update`)        | 204               |
| Events parsed from typed or spoken notes (`event_parse`) | 192               |

Two readings:

1. **The Helper has almost no use, and its voice input has none.** A nine-to-eleven-week
   real-time voice build on top of it is not justified yet.
2. **Brokers already tell ConvoReal what to do in plain words** — on WhatsApp and in Smart
   Add, where a description becomes a draft they confirm. Those parsers work and are used.

The first draft also assumed things the code does not have: a form library the agent could
fill by field name (the property form is 3,074 lines of hand-managed state), and a tool
catalog covering writes (the MCP catalog has 17 tools, 3 of them writes).

So the first step is smaller: **make the Helper act on what it is told, by voice or text,
using the parsers that already run, with a card to confirm before anything is saved.**

## 2. What the user gets

On web and in the mobile app, in the Helper:

1. Tap the mic and speak, or type. Hindi, English and mixed speech.
2. The Helper shows a **card with what it understood** — every field, editable where it matters.
3. Tap **Confirm**. The record is saved through the same route the form uses.
4. The card turns into a link to the saved record, with **Undo** where the change is reversible.

| Say or type                                                                         | Result                                     | Parser reused                                              |
| ----------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------- |
| "Site visit with Ramesh at the HSR flat tomorrow 5 pm, remind me to carry the keys" | Two cards: an appointment and a to-do      | `parseEventsFromInput` (`src/lib/calendar/event-parse.ts`) |
| "Change #PROP-1018 price to 1.75 crore and mark it east facing"                     | A before → after card for that listing     | `parseRecordUpdate` (`src/lib/ai/record-edit.ts`)          |
| "@Suresh's budget is now 90 lakhs to 1.1 crore, looking in Whitefield"              | A before → after card for that contact     | `parseRecordUpdate`                                        |
| "Add a 3 BHK in HSR Layout, 1450 sq ft, 1.8 crore, owner Ramesh 98xxxxxx10"         | A new-listing card                         | `parseListingFromImageOrText` (`src/lib/ai/gemini.ts`)     |
| "New buyer Anita, 2 BHK in JP Nagar under 80 lakhs"                                 | A new-contact card                         | `parseContactFromImageOrText`                              |
| "Mark &Site visit Ramesh done" / "Share #PROP-1018"                                 | Unchanged — already shipped                | `src/lib/copilot/actions.ts`                               |
| "Who enquired about #PROP-1018 this week?"                                          | Unchanged — already shipped, no model call | `property-interest.ts`, `contact-search.ts`                |

**Not in this step:** sending WhatsApp messages or broadcasts, moving deals, deleting
anything, team and billing changes. Sharing a property stays a handoff into the existing share
composer, where the user picks recipients and sends.

## 3. How it works

```
 Web: copilot-panel.tsx            Mobile: copilot-sheet.tsx
        │  mic → POST /api/copilot/transcribe (existing) → text
        │  text ───────────────────────────────┐
        ▼                                       ▼
            POST /api/copilot  (existing route, existing auth + rate limits)
                    │
            answerQuestion()  in src/lib/copilot/engine.ts
              1. existing confirmed actions      (actions.ts)
              2. NEW command recognition         (commands.ts)   ← this plan
              3. property interest, contact search, tours, cache, model answer (unchanged)
                    │
            returns  { reply, actions: CopilotActionProposal[] }
                    │
        user reviews the card(s) and taps Confirm
                    │
            POST /api/copilot/actions  (existing route, extended)
              rechecks role, executes through the shared write helper,
              records before/after in copilot_action_executions (existing ledger)
```

### 3.1 Server (written once, used by both surfaces)

| Piece                | Location                                                                | Change                                                                                                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Command recognition  | `src/lib/copilot/commands.ts` (new)                                     | Decides which command, if any, a message is. Lexical rules first, as `actions.ts` does (verbs like add / change / set / schedule / remind, a `#`, `@` or `PROP-` reference). A "how do I…" question is never a command and still gets a tour. No model call to classify. |
| Draft building       | `src/lib/copilot/command-drafts.ts` (new)                               | Calls the existing parser for the recognised command and turns its output into a proposal. Field whitelists come from the parser (`EDITABLE_FIELDS` in `record-edit.ts`), never from the model.                                                                          |
| Proposal types       | `src/lib/copilot/actions.ts`                                            | Extend `CopilotActionProposal` with `create_events`, `update_record`, `create_property`, `create_contact`. Each carries the exact fields to be written, and for updates the current values.                                                                              |
| Engine               | `src/lib/copilot/engine.ts`                                             | Run command recognition after the existing confirmed actions and before property interest. Command answers never enter the shared answer cache (they are built from one account's rows).                                                                                 |
| Execution            | `src/app/api/copilot/actions/route.ts`                                  | Accept the new types. `requireRole('agent')`; a read-only member is refused. The proposal id stays the idempotency key.                                                                                                                                                  |
| Shared write helpers | `src/lib/inventory/`, `src/lib/contacts/`, `src/lib/calendar/`          | The create logic inside `POST /api/properties`, `/api/contacts`, `/api/appointments` and `/api/todos` moves into functions both that route and the actions route call, so the Helper cannot drift from the form. No behaviour change to the forms.                       |
| Ledger               | `copilot_action_executions` (existing)                                  | Additive migration: allow the new `action_type` values. It already stores `before_state` and `after_state`, which is what Undo reads.                                                                                                                                    |
| Undo                 | `POST /api/copilot/actions/undo` (new)                                  | For `update_record` only: restores `before_state` if the row has not changed since. Created records are not auto-deleted; the card links to them.                                                                                                                        |
| Voice                | `src/app/api/copilot/transcribe/route.ts`, `src/lib/copilot/request.ts` | Raise the 500-character cap to 1,500 for both transcript and message; a spoken listing runs longer than a question.                                                                                                                                                      |
| Measurement          | `copilot_events` (existing)                                             | New events: `voice_used`, `command_proposed`, `command_confirmed`, `command_cancelled`, `command_undone`, each with the command type and platform.                                                                                                                       |

### 3.2 Web

- `src/components/copilot/copilot-panel.tsx`: render one card per proposal (new
  `copilot-command-card.tsx`), with field rows, before → after for updates, Confirm, Cancel
  and Undo. Reuses the existing action-card states.
- After transcription the text is **sent straight away** instead of waiting in the composer
  (see decision 2 in §9).
- A short "Try saying…" hint row under the composer, different per page (Inventory, Contacts,
  Calendar), fed by the existing nudge copy module so it is translated the same way.

### 3.3 Mobile

- `mobile/components/copilot-sheet.tsx`: the same cards (new
  `mobile/components/copilot-command-card.tsx`), same states, same copy.
- `mobile/lib/copilot.ts`: client functions for the extended actions route and undo.
- Proposal types and card-field formatting are imported through `@shared/`, not copied, so
  the two surfaces cannot disagree about what a card shows.
- Recording already uses `expo-audio`. **No new native module**, so this should ship as an
  over-the-air update with no store release. Confirm against the app fingerprint before
  promising it.
- Created or changed records open natively through `mobile/lib/copilot-links.ts`.

### 3.4 What stays the same

- Auth, tenancy and RLS: every route uses `getCurrentAccount()` / `requireRole()`.
- Rate limits: `RATE_LIMITS.copilotChat`, `copilotVoice`, `copilotAction`.
- Kill switch: `NEXT_PUBLIC_COPILOT_ENABLED`, plus a new `NEXT_PUBLIC_COPILOT_COMMANDS_ENABLED`
  so commands can be turned off without losing the Helper.
- Model ids stay in `src/lib/ai/gemini.ts`. No new AI provider.
- If Gemini is down, the Helper says so and links to the form. Nothing is half-saved.

## 4. Rules that change (signed off 18 December 2026)

Two existing rules in `src/lib/copilot/README.md` are deliberately changed by this plan:

1. _"Free-form model output can never create a write proposal."_ The parsers are models, so
   this becomes: **model output can only fill a proposal's whitelisted fields; it can never
   choose the action, the target record or the account, and nothing is written without a
   confirm tap on a card that shows every field.**
2. _A voice transcript "is never sent as a Helper question automatically."_ It becomes:
   **a clear transcript in a supported language is sent automatically; an unsure one waits in
   the composer; anything it would write stops at a confirm card.**

## 5. Safety

- **Nothing reaches a client.** No command in this step sends a message, so ADR-004's
  "never" row is untouched.
- **The target is never guessed.** An update names its record by `#`, `@` or a `PROP-` code.
  If a name matches more than one contact, the Helper asks which, using the entity picker.
- **Whitelisted fields only.** An update cannot touch `account_id`, ids, ownership or
  publication state — the same guard the WhatsApp edit path uses.
- **New listings are saved as the form would save them**, with the same validation
  (`validateDraft` in `src/lib/ai/intake-core.ts`). A draft missing a required field shows
  what is missing rather than a Confirm button.
- **Phone numbers** in a spoken listing or contact are shown on the card for the user to
  check; they are not echoed in the chat reply text and not stored in `copilot_events`.
- **Viewers and read-only members** get guidance, not a card.

## 6. Cost and usage meter

**Decided: Helper commands stay free.** No credits are charged. Each account instead has a monthly
allowance of commands by plan: Starter 20, Solo Pro 100, Team 300, Agency 1000, counted from the
1st of the month in IST (`MONTHLY_COMMAND_ALLOWANCE` in `src/lib/copilot/commands.ts`).

- One instruction counts once, however many cards it produces.
- An instruction that produced no card, or failed, is not counted.
- `reserve_copilot_command()` takes the command under a per-account lock before the model
  call, so members sending at the same moment cannot go over the allowance.
- Every reply states what is left. At the limit the Helper says when the count resets and makes
  no model call; Calendar → Add, which charges as before, stays available.

Smart Add and WhatsApp intake keep their credit charges. The allowance is what stops the Helper
being an unlimited free route around them.

Per-command model cost is the same as today's WhatsApp and Smart Add paths; there is no
streaming audio.

## 7. Slices

Each slice is one pull request with web, mobile, tests and manifest entries together.

| #   | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Estimate    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| 0   | Groundwork: the new `copilot_events` events; a transcription check on about 20 real Hindi, Kannada and mixed clips (go / no-go on Gemini for speech); extract the shared write helpers with no behaviour change. **Shipped: shared helpers in #1578; measurement through the action ledger and `copilot_voice_transcripts` (#1567, #1581) rather than new events. The clip check was replaced by logging every live transcript's language and clarity (§9).** | 3–4 days    |
| 1   | **Schedule by voice or text.** `create_events`, multi-card answers, auto-send after transcription, the command card on both surfaces. **Shipped: #1565, auto-send in #1567.**                                                                                                                                                                                                                                                                                 | 1 week      |
| 2   | **Update a listing or contact.** `update_property` / `update_contact`, before → after card, Undo. **Shipped: #1570 (CPL-013); listings named in plain words in #1574 (CPL-014), contact budget and areas in #1576 (CPL-015).**                                                                                                                                                                                                                                | 1 week      |
| 3   | **Add a listing or contact.** `create_property`, `create_contact`, missing-field handling, duplicate-contact check. **Shipped: #1580 (CPL-016).**                                                                                                                                                                                                                                                                                                             | 1–1.5 weeks |
| 4   | **Make it findable.** Per-page "Try saying…" hints, a tour, a Help Centre guide, Hindi copy, and the usage review in §8. **Shipped: hints and guide in #1582 (CPL-017), Admin → Demand numbers in #1581 (CPL-018), the guided tour (CPL-019). The review in §8 is still to come.**                                                                                                                                                                            | 3–4 days    |

About **four weeks** for both surfaces. Slices 1 to 3 are independent after slice 0 and can
be reordered; scheduling is first because it has the most-used parser and the simplest write.

## 8. How we decide what comes next

Four weeks after slice 4 ships, read `copilot_events`:

| Question                         | Measure                                      | Go on to §11 if                   |
| -------------------------------- | -------------------------------------------- | --------------------------------- |
| Do people use it?                | Accounts with a confirmed command per week   | at least 5 of the active accounts |
| Is it right?                     | Confirmed ÷ proposed                         | 70 % or more                      |
| Is voice the draw, or typing?    | Commands that began with `voice_used`        | 30 % or more                      |
| Do people want it to keep going? | Sessions with 3 or more commands in a row    | a visible share                   |
| What is missing?                 | `copilot_unmet_requests` and cancelled cards | informs the tool list             |

If the first two fail, the fix is in the parsers or in discovery, not in a live agent.

## 9. Founder decisions (18 December 2026)

1. **Credits:** keep Helper commands free, with a monthly allowance per plan tier (§6).
2. **Auto-send after speaking:** yes. Send a clear transcript straight away and record transcript
   quality so it can be checked (`copilot_voice_transcripts`: language, clarity, what was heard
   and the English acted on). An unsure transcript, or another language, waits in the composer.
3. **Languages at launch:** English, Hindi, Kannada, Telugu and Tamil. Speech is translated to
   English before the Helper reads it; typed commands are recognised in English and Hinglish.
4. **The two rule changes in §4:** signed off.

Check transcript quality after launch with
`select language, clarity, count(*) from copilot_voice_transcripts group by 1, 2`, and read
the `heard` / `english` pairs for any language whose `unsure` share is high.

## 10. Feature manifest entries

As shipped, CPL-008 to CPL-012 in `FEATURE_MANIFEST.json` cover slice 1: the confirm card and
recognition (008), confirm safety and idempotency (009), the free monthly allowance (010),
refusals in words (011) and spoken instructions in five languages (012). The entries below were
the proposal for the whole plan. CPL-013 to CPL-015 cover slice 2, CPL-016 slice 3,
and CPL-017 to CPL-019 slice 4.

- **CPL-008** A staff instruction to schedule, update or add a record is answered with a card
  showing every field to be written; nothing is saved until Confirm is tapped, on web and
  mobile alike.
- **CPL-009** A command's target record is named by a `#`, `@` or `PROP-` reference or chosen
  in the picker; a model never selects the record, the action or the account.
- **CPL-010** An update command writes only whitelisted fields and records before and after
  state; Undo restores the earlier values only if the record has not changed since.
- **CPL-011** A viewer or read-only member receives guidance and never a command card; the
  actions route refuses them whatever the client sends.
- **CPL-012** A spoken instruction is transcribed and sent without a second tap, and no
  command sends a message to a client.
- **CPL-013** Command answers are never read from or stored in the shared answer cache.

## 11. Later phase: Copilot Live (only if §8 says so)

The real-time experience — keep talking, watch it work, interrupt it — builds on what this
step leaves behind:

- **The command set becomes the tool list.** Each proposal type is already a typed,
  validated, confirmable action with a ledger. A live session calls the same ones.
- **Drive the app, not the pixels.** ConvoReal is our own app, so a live agent navigates and
  acts through typed actions and structured page context, not screenshots.
- **Same confirm rules.** Reads and navigation act at once; reversible internal writes act
  with Undo; anything outbound, financial or destructive needs a tap every time.
- **New work at that point:** a streaming voice provider behind an adapter (Gemini Live,
  OpenAI Realtime or Sarvam, chosen by a measured spike), short-lived session tokens so the
  provider key never reaches the client, a live strip with captions and an always-visible Stop,
  session minute limits and pricing, and the provider host in the CSP.
- **Still out of scope until asked for:** operating third-party portals through the Chrome
  extension.

### 11.1 What shipped on 21 December 2026

The founder asked for the live experience ahead of the §8 usage gate. The first
version is **turn-based**: one utterance, one streamed HTTP response, using the
existing Gemini key and transcription route. It reads and navigates; every
write still goes through the confirm cards above. A full-duplex streaming voice
provider (interrupting mid-sentence, sub-second replies) remains future work
behind the same event protocol. See "Helper Live" in `src/lib/copilot/README.md`.

## 12. Alternatives considered

1. **Build Copilot Live now.** Rejected for now: no evidence of demand for the surface it
   sits on, a new cost class against a ₹799 entry plan, and two wrong assumptions about the
   forms and the tool catalog.
2. **Leave the Helper alone and improve WhatsApp intake.** That is where usage is, but it
   does nothing for staff working inside the app, and it does not test whether in-app voice
   is wanted.
3. **Point users at ChatGPT with the MCP server.** Already possible on the Agency plan, but
   it is desktop-only, outside our confirm and ledger rules, and no help on a phone.
