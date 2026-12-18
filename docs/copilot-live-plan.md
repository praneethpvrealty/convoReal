# Copilot Live ("Skydive-style" voice agent) — Design & Implementation Plan

> Status: **proposal**. Codename "Skydive" refers to OpenAI's Dec 2026 voice-driven computer-use
> agent (talk to it, it operates the screen in real time, you watch / steer / stop). Do **not**
> ship under that name — it is OpenAI's product name. Working product name: **Copilot Live**.
>
> For the implementing model: read `AGENTS.md`, `src/lib/copilot/README.md` and Engineering-OS
> `ADR-004-AI-Strategy.md` first. Write migration files only; never run DDL. After every phase:
> `npm run typecheck && npm run lint && npm test`.

---

## 1. Problem

A broker's day is spent between site visits, calls and WhatsApp — usually on a phone, often
driving. ConvoReal can do a lot, but every task is still *taps through screens*: add a listing
(50+ fields), find who enquired, move a deal, schedule a visit, draft a follow-up. The existing
Helper answers questions and runs tours, and accepts voice — but voice is only transcribed into
the composer, and the Helper can perform just two actions (complete an event, open share).

**Goal:** the broker *talks*, and ConvoReal *does the work on screen in front of them* —
navigating, filtering, filling forms, preparing messages — while they watch, interrupt, correct,
or stop it. Everything that reaches a client still waits for their tap.

## 2. Users affected

| Persona | Typical Live request |
| --- | --- |
| Individual broker (mobile, on the move) | "What's my next site visit? Tell Suresh I'm 10 minutes late." |
| Individual broker (desk) | "Add a 3 BHK in HSR Layout, 1.8 crore, owner Ramesh, east facing, 1450 sq ft." |
| Brokerage owner | "Show me deals stuck in Negotiation for more than two weeks, sorted by value." |
| Developer sales team | "Who enquired about Tower B this week? Shortlist the hot ones and prepare the brochure message." |
| Admin | "Walk me through connecting a new WhatsApp number" (tour, but voice-driven) |

Hindi, English and Kannada/Tamil/Telugu code-mixed speech must work from day one — this is
where voice beats typing most for Indian brokers.

## 3. Key design decision — drive the app, not the pixels

Skydive streams screen video to a model and clicks pixels because it must work on *any* app.
**We own the app**, so Copilot Live operates ConvoReal through **typed actions**, not
screenshots:

| | Pixel computer-use (Skydive) | Copilot Live (typed actions) |
| --- | --- | --- |
| "Seeing" the screen | Video frames | Structured **page context** (route, open entity, visible list + filters, form schema & values) |
| Acting | Mouse/keyboard events | `navigate`, `set_filters`, `fill_form`, `highlight`, data tools via `/api/v1` |
| Speed / cost | Heavy (video tokens) | Light: text + audio only |
| Reliability | Breaks on layout changes | Contract-tested, same as MCP tools |
| Security | Model can click anything | Only allow-listed tools, RLS on every call, confirm gate on writes |

This follows ADR-004 "determinism first" and Product Principle 10 (simplicity beats cleverness).
Pixel-level control is reserved for Phase E (outside ConvoReal, via the Chrome extension).

## 4. Experience

1. **Start** — hold the mic on the Helper launcher (web + mobile), or a hotkey (`Ctrl/⌘ + .`).
   A live strip appears: waveform, captions, and a **Stop** button that's always on screen.
2. **Talk naturally** — barge-in supported: speaking interrupts the agent mid-sentence or mid-step.
3. **Watch it work** — each step renders on a **live timeline** ("Opened Inventory → filtered HSR
   Layout, 3 BHK → opened PROP-1018") and the UI actually moves: page navigates, the field
   being filled is highlighted (reusing the `tour-overlay` spotlight and `data-tour` anchors).
4. **Steer** — "no, the other Ramesh", "make it 1.75" — corrections apply to the in-flight step.
5. **Confirm** — anything outbound or financial stops at a **confirm card** (reuses the existing
   Helper action proposal UI). Voice "yes, send it" is *not* sufficient for outbound messages
   to clients — a tap is required (see §6).
6. **Stop / Undo** — "stop", Esc, or the button halts immediately. Internal reversible writes show
   an Undo toast for 10 s.
7. **Recap** — session ends with a spoken + written summary of what was done, with links.

## 5. Architecture

```
 ┌──────────── Browser / Expo app ───────────────┐
 │  Live strip (mic, captions, timeline, Stop)   │
 │      │ audio ⇅  (WebRTC / WebSocket)           │──────► Realtime voice model
 │      │ tool calls ↓                            │        (Gemini Live; ephemeral token)
 │  Live Tool Router                              │
 │   ├─ UI tools  → executed locally:             │
 │   │    navigate, set_filters, fill_form,       │
 │   │    highlight, open_entity, scroll_to       │
 │   └─ Data tools → POST /api/copilot/live/tool ─┼──► v1-dispatch (in-process /api/v1,
 │                                                │     caller's RLS) ─► Supabase
 │  Page Context Registry (useCopilotPageContext) │
 └────────────────────────────────────────────────┘
          ▲ POST /api/copilot/live/session → mints ephemeral model token,
          │  system prompt, tool catalog, limits; opens ledger row
```

### 5.1 Components

| Piece | Location (new unless noted) | Notes |
| --- | --- | --- |
| Session endpoint | `src/app/api/copilot/live/session/route.ts` | Auth, plan/credit check, rate limit, mint **ephemeral** provider token (the long-lived key never reaches the client), return tool catalog + page-directory scaffold (`platform.ts`, existing). |
| Tool endpoint | `src/app/api/copilot/live/tool/route.ts` | Session-auth route (`requireRole`), validates tool name + zod args, executes reads via `src/lib/mcp/v1-dispatch.ts` (existing) under the caller's account, writes a ledger step. Writes return a **proposal**, never execute directly. WhatsApp sending stays off `/api/v1` by design (AGENTS.md §10), so outbound only ever goes through the existing inbox/share composers after a tap. |
| Tool catalog | `src/lib/copilot/live/tools.ts` | **Generated from `mcp/src/tools/*`** (properties, contacts, portfolio, workspace) + new UI tools. One catalog → MCP, text Helper and Live can't drift (Principle 4). |
| Page Context Registry | `src/components/copilot/live/page-context.tsx` | Hook each page calls: `useCopilotPageContext({ route, entity, list: {filters, visibleIds}, form: {schema, values, setValue} })`. Sent to the model as compact JSON on navigation, not per frame. |
| Form-fill bridge | same | Forms already use zod/react-hook-form; registry exposes `setValue` by field name so the agent fills *named fields*, then the user saves (or confirms). |
| Live UI | `src/components/copilot/live/live-strip.tsx`, `live-timeline.tsx` | Reuses `tour-overlay.tsx` spotlight. |
| Mobile | `mobile/components/copilot-live-*.tsx` | Same session/tool endpoints; native audio via the Expo audio module; page context from expo-router screens. |
| Ledger | migration `…_copilot_live_sessions` | `copilot_live_sessions` (account, user, platform, started/ended, minutes, cost, end reason) and append-only `copilot_live_steps` (tool, args hash, result status, proposal id, latency). Extends the existing confirmed-action execution ledger rather than duplicating it. |

### 5.2 Model / provider

- **Default: Gemini Live API.** ConvoReal is already Gemini-first (`src/lib/ai/gemini.ts`, key
  rotation in `gemini-keys.ts`, lifecycle in `model-lifecycle.ts` — note `NON_TEXT_MODEL`
  already excludes `live` models, so add a separate lifecycle entry for the Live model).
  Model id lives in one module (ADR-004).
- **Provider adapter interface** (`LiveVoiceProvider`) so OpenAI Realtime or Sarvam can be
  swapped in — Sarvam is the likely better choice for Kannada/Tamil/Telugu quality; it's
  already a vendor (`docs/voice-agent-integration-plan.md`).
- **Phase 0 spike decides** on measured latency + Indian-language accuracy, not assumption.

## 6. Autonomy ladder (ADR-004 applied)

| Class | Examples | Behaviour |
| --- | --- | --- |
| **Read / navigate** | search contacts, open property, filter inbox, read agenda | Acts immediately |
| **Prepare** | fill add-property form, draft WhatsApp reply, prefill share composer | Acts; nothing saved/sent until the user acts |
| **Internal reversible write** | create task, add note, tag contact, move deal stage, complete event | Acts, then **Undo** toast + ledger entry (agent+ role only) |
| **Outbound / financial / destructive** | send WhatsApp or broadcast, share docs, quote price, delete, change team/billing | **Confirm card + tap required**, every time. Never by voice alone. |
| **Never** | send unreviewed messages to clients, commit terms, change permissions | Not in the tool catalog at all |

Viewers get read/navigate only. Role is rechecked server-side on every tool call.

## 7. Safety, privacy, cost

- **Kill switches:** `NEXT_PUBLIC_COPILOT_LIVE_ENABLED` (client) + a server-side account
  setting checked by the session endpoint, so it can be switched off in seconds without a deploy.
- **Degrades to** the existing text Helper + push-to-talk transcription when the provider fails.
- **Prompt injection:** tool results containing customer-written text (WhatsApp messages,
  enquiry notes) are wrapped as data; the outbound confirm gate means an injected "send this to
  everyone" can at most *prepare* a message.
- **Data minimisation:** phone numbers masked in tool results unless the tool needs them;
  no full contact dumps; audio not stored; transcripts kept 30 days in the ledger (configurable).
- **Data residency:** check the provider region against `docs/region-migration-mumbai.md` before GA.
- **Limits:** max session 10 min, idle cutoff 30 s, per-user daily minutes, per-account
  monthly minutes by plan. Every session logged via `src/lib/ai/call-log.ts`.
- **Pricing:** follow the `credits-policy-voice-campaign-call.md` pattern — include N minutes in
  Pro/Agency, credits beyond. (Text Helper stays free.)

## 8. Phased rollout

| Phase | Scope | Est. |
| --- | --- | --- |
| **0 — Spike** | Gemini Live vs OpenAI Realtime vs Sarvam: latency (target < 800 ms speech→first action), Hindi/Kannada/code-mixed accuracy, ephemeral tokens, cost per minute. Throwaway branch. Decision memo. | 1 wk |
| **A — Talk & navigate** | Session + tool endpoints, Live strip, timeline, Stop, barge-in; read/navigate tools only (catalog generated from MCP tools); page context on Inventory, Contacts, Inbox, Pipelines, Calendar. Web **and** mobile together (AGENTS.md §2.8 parity). Internal beta flag. | 3 wk |
| **B — Prepare & write** | Form-fill bridge (Add Property, Add Contact, Schedule Visit), draft WhatsApp reply into inbox composer, prefill share composer; reversible writes with Undo; confirm cards for outbound; ledger migration. | 2–3 wk |
| **C — Hands-free mobile** | Driving mode: screen-off audio, larger confirm targets, optional voice-only confirm for *internal* actions (outbound still tap). CarPlay/Android Auto out of scope. | 1–2 wk |
| **D — Proactive** | Combine with existing nudges: "You have 3 unanswered hot leads — want me to open them?" Morning voice briefing from `task-digest`. | 1–2 wk |
| **E — Beyond the app (true Skydive)** | Chrome extension (`extension/portal-autofill` exists) lets Live post a listing to 99acres/MagicBricks/Housing by driving those pages, with the user watching. Only here do we use DOM/screenshot control. | TBD, after D |

## 9. Feature manifest rules (to add as `LIV-xxx`)

- **LIV-001** A Live session never sends an outbound message, broadcast or document share without a tap on a confirm card showing the exact recipients and content.
- **LIV-002** Every tool call is authorised server-side under the caller's RLS and role, and recorded as a `copilot_live_steps` row.
- **LIV-003** Stop (button, Esc, or the spoken word "stop") halts the in-flight step within 300 ms and ends model audio.
- **LIV-004** The provider API key never reaches the client; sessions use ephemeral tokens that expire in ≤ 10 min.
- **LIV-005** When the Live provider is unavailable or the kill switch is off, the Helper falls back to text + transcription with no error state.
- **LIV-006** Tool results sent to the model never include full phone numbers unless the tool's purpose requires one.

## 10. Success metrics

- Task completion rate per Live session (target ≥ 70 % in beta)
- Time-to-task vs manual for the top 5 tasks (add listing, find enquirers, schedule visit, reply, move deal)
- Stop / Undo / confirm-reject rates (quality signals: high = agent is wrong)
- Speech → first visible action latency p50 / p95
- Cost per session-minute and per completed task
- Weekly active Live users / Helper users

## 11. Alternatives considered

1. **Just improve push-to-talk on the existing Helper.** Cheap, but no live watch/steer loop — not the experience asked for.
2. **Pixel/screenshot computer-use inside our own app.** Slower, costlier, brittle and harder to secure than typed actions for an app we control.
3. **Point users at ChatGPT Skydive + our MCP server.** Already possible for Agency users via `/api/mcp`, but Mac-only, ChatGPT Pro-only, English-first, and outside our confirm/ledger guarantees. Worth documenting as a power-user path, not the product.

## 12. Open questions (need founder decision)

1. Which plans get Live, and how many included minutes?
2. Launch languages: Hindi + English only, or Kannada/Tamil/Telugu at GA (pushes toward Sarvam)?
3. Hands-free mobile: may internal writes be confirmed by voice while driving?
4. Is Phase E (operating third-party portals) wanted, given portal ToS risk?
5. Transcript retention default — 30 days, or off unless the account opts in?
