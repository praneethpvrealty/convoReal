# Changelog

User-visible changes in `convoreal`. Self-hosters: when pulling an update,
check this file for any **migration required** notes and apply the
matching SQL files from `supabase/migrations/` against your Supabase
project before restarting the app.

Versions follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Pre-1.0, `MINOR` bumps cover new modules; `PATCH` bumps cover bug fixes
and polish.

## [Unreleased]

### Merged 19 August – 19 September 2026 (#638–)

This file was unreadable from #614 until it was restored from the last clean
revision, so the pull requests merged in between carry their merge title rather
than a written entry. Newest first.

#### 2 January 2027

- **A merged contact no longer comes back as a second chat.** When someone you
  had merged asked for a location or documents, sent the requirements form or
  re-shared a listing from your public pages, it could land on the old,
  merged-away contact and open a second thread in the Inbox. It now goes to
  the contact you kept.
- **Tap a shortlist in Showcase Pulse to see every property that visitor
  saved.** Shortlists used to be one row per property, and tapping one opened
  the contact, which never showed the property. Each visitor now has one row
  for their shortlist; opening it lists the properties with photo, code, price
  and time, each opening the listing, along with any they later removed and a
  link to the contact. Properties from rows you archived are listed too. Pulse
  now opens on Enquiries & requests, with the list at the top and the 30-day
  counts and popup funnel below it, and the link statistics have moved to
  Visitor activity. Archiving a visitor's row archives all the shortlist rows
  it stands for. On the phone, Showcase Pulse is second under Daily work in
  the More menu. Web and mobile.

#### 1 January 2027

- **Choosing Jayanagar on a showcase no longer lists Vijayanagar.** The
  showcase's location filter, and its Deal Floor view, looked for the chosen
  place anywhere inside a listing's location, so "Jayanagar" also showed
  Vijayanagar and "Agara" showed every "-nagara". It now reads a place's name
  from the start of a word, as property matching does. Property matching also
  looked for a listing's own locality inside a buyer's written requirement the
  old way: a listing in HAL could be matched to a buyer who wrote only
  "Bommanahalli", or ruled out for one who wrote "not Halasuru". Both are
  fixed. The showcase part is web only (public showcase).
- **A listing in Vijaya Bank Layout is no longer matched to a buyer who asked
  for Vijayanagar or West Bengaluru.** Locality names are compared without
  words such as Nagar and Layout, which left "Vijayanagar" and "Vijaya Bank
  Layout" both as "Vijaya", so the layout off Bannerghatta Road was offered
  as a match for Vijayanagar, twelve kilometres away, and for West Bengaluru.
  Vijaya Bank Layout is now a South Bengaluru locality in its own right, and a
  listing whose text carries a locality's first word on into a longer known
  locality belongs to the longer one, also when either is spelt with a slip
  ("Vijay Nagar", "Vijay Bank layout"). Other names that share a first word
  are untouched: HSR Teachers Colony is still HSR Layout. A landmark is no
  longer read as the "-nagar" that shares its name either: a listing beside
  Vijaya College in Jayanagar is not in Vijayanagar, nor one at Ashoka Pillar
  in Ashok Nagar. This applies to
  property matching and Match Radar, inventory search near a place, the
  showcase's nearby search, the "other listings in your area" reply to a lead
  and Helper Live's part-of-city search.
- **The Deal Floor showcase introduces the business before the search.**
  The About text a workspace writes under Settings → Showcase → Public
  business profile now also appears above the search, and the specialities
  listed there appear as cards under it, each with the number of matching
  listings. Tapping a card searches for that speciality and shows exactly
  those listings. A workspace that has written neither sees no change. Web
  only (public showcase); the two fields are already editable on web and
  mobile.
- **A listing in Bommanahalli is no longer matched to a buyer who asked for
  East Bengaluru.** A buyer's part of the city is matched through the
  localities it covers, and a locality's name was looked for anywhere inside
  the listing's text. "HAL", a locality of East Bengaluru and the SBD, was
  therefore found inside every "-halli" name (Bommanahalli, Devanahalli,
  Kasavanahalli, Bilekahalli), so listings in the south and north were offered
  as East Bengaluru or SBD matches; "Jayanagar" was found inside Vijayanagar
  and "Agara" inside every "-nagara" the same way. A locality's name now has
  to start a word, and a name shorter than five letters has to end one as
  well. A longer name can still carry an ending, so "Sarjapur" keeps finding
  a listing stored as "Sarjapura". This applies to property matching and Match
  Radar, inventory search near a place, the showcase's nearby search and the
  "other listings in your area" reply to a lead. Helper Live already read
  localities this way.
- **A workspace's own services are listed with the standard ones.** A service
  added in Settings appeared under Our Services and on the other service
  pages, but not in the showcase's Property advisory block or on the location
  pages. All three now list the standard services followed by the
  workspace's own. The "Contact on WhatsApp" button on such a service page
  opened a broken link when the connected number was stored with a plus sign
  or spaces; it now opens the chat. Web only (public showcase).
- **Service and location pages now look and behave like the showcase they
  belong to.** A showcase's service pages and "Property consultant in …"
  pages were white pages with no header, and on a `name.convoreal.com`
  showcase they opened under the default workspace: the service page carried
  another business's name and every location link answered "not found". They
  now open in the workspace's own showcase design with its header (business
  name, Browse properties, Portal Login), list the other services, and end
  with the showcase footer. Every link keeps the visitor on the same
  workspace. The Property advisory block on the showcase is drawn in the
  showcase's colours and sits above the copyright line instead of below it.
  A custom service's page text is now shown as plain text with its line
  breaks; HTML typed there is no longer run as markup.
  Web only (public showcase). Self-hosters on the wildcard Worker can also pin
  `__tenant` on `/services/*` and `/property-consultants/*`, so a typed or
  search-result address opens the right workspace too; see
  `docs/domain-rehosting-guide.md`.
- **A Helper Live area list no longer links to an empty screen.** After a
  search such as "listings in North Bangalore", the card's link read "See all
  in Inventory" and opened Inventory searching for the words "North
  Bangalore", which no listing holds, so the screen was usually empty. The
  link now leaves the part of the city out, keeps the filters the screen can
  read, and says that not every filter carries over. Web and mobile.
- **Review invoice no longer runs edge to edge in the app.** The invoice
  review sheet's labels and fields touched both sides of the screen while its
  title sat inset. They now line up with the title, and the Buyer, Seller and
  Both choices keep their label centred when selected. The same fix applies to
  the New voice campaign and its property picker, New announcement, New, Edit
  and Send greeting, Report to owner, Ask for property details and
  confidential-listing access sheets. Mobile only; the web editor was not
  affected.
- **Helper Live now confirms a meeting, reminder or new record without
  leaving.** Asking Live to schedule a meeting, set a reminder, add a lead or
  a listing, or change a record used to close Live and open the Helper chat
  for the confirm card, so a spoken correction started over. The draft now
  shows on the Live bar with its own button, on web and mobile. Saying a
  correction while a meeting, to-do or new record waits ("make it 11 am", "no,
  it is with Mr Reddy") redrafts the card from everything said so far. Nothing
  is saved until the button is tapped: saying "confirm" only reminds you to
  tap it. "Add lead name Prajwal Kumar" with no phone number now asks for the
  number and joins your answer to the request, instead of asking for it all
  in one sentence. Several drafts at once and a question of which record still open the
  Helper chat.
- **Ask Helper Live about your invoices.** "Which invoices are unpaid",
  "invoices raised in December" and "show the invoice for Anand" now list the
  invoices with number, customer, status, amount and date, on web and mobile.
  Tap one to open it on its deal, where you send it or mark it paid. Live
  shows invoices; it never sends one or changes its status.
- **Call straight from a Helper Live list.** Every contact on a Live result
  card now has a Call button, on web and mobile. Ask "who should I call
  today" or "call Anand Rao", tap Call, and ConvoReal dials and then asks how
  the call went, exactly as from the contact's own page, so the outcome is
  logged. Live itself still never reads or speaks a phone number: the number
  is read only when you tap.
- **Helper Live understands a part of the city.** "Show commercial properties
  in North Bangalore", "which buyers are looking in East Bengaluru" or "office
  space on ORR" used to match only records that contained those exact words,
  so Live found almost nothing and then listed everything instead. Live now
  searches every locality the part covers (Hebbal, Yelahanka, Hennur and the
  rest for the north), for listings and for contacts, on web and mobile.
  A locality is read by the same stems as property matching, so "Indira
  Nagar" counts as Indiranagar.
  **Migrations required:** `20270101081804_copilot_live_area_search.sql`, then
  `20270101090516_copilot_live_area_search_candidates.sql`.
- **Add a note on a client by voice in Helper Live.** "Note that Anand Rao
  wants possession by March" or "Add a note for Kiran: budget is now 2 crore"
  drafts the note on the Live bar with the contact's name, on web and mobile.
  Say a change to reword it, then tap Save note: it is saved as your own note
  on that contact, and the card offers the contact. Nothing is written by
  voice alone, and Live asks who you mean when it cannot tell.
- **The Helper understands "Jan 4th 11:00 a.m." as a day and time.** After the
  Helper asked "When should I put this on the calendar?", answering "Schedule on
  Jan 4th 11:00 a.m." got "I have prepared the site visit… Please confirm the
  details on the card", with no card. Dates said month first ("Jan 4th", "January
  4"), with "of" ("4th of January") or with a dotted "a.m." or "p.m." are now read
  as the time, so the answer joins your instruction and the confirm card appears.
  An instruction that opens with "Sir," is read too. A written answer that points to
  a card it says it prepared is replaced with a plain statement that nothing was
  saved. In the Helper chat and Helper Live, on web and mobile.
- **Your GST certificate now has a home in ConvoReal.** Owners and admins can
  upload the agency's GST registration certificate as a PDF or photo, up to 4 MB.
  It is kept privately with the agency's invoice details, and ConvoReal reads the
  firm name, address, GSTIN, PAN and state from it. The details are shown for you
  to check: nothing prints on an invoice until you save them. Reading costs no
  credits. On the web it is in Settings → Profile → Invoicing; in the app, under
  More → GST certificate & agency details, where the firm name, address, GSTIN
  and PAN can now be edited too. The Helper points here when asked about a GST
  certificate. **Migration required:** `20270101073000_gst_certificate.sql`.
- **The Helper no longer says it noted or selected something it did not.** Telling
  the Helper chat "10 am to 5 pm available" got "I have noted your availability",
  and asking to message a listing's buyers got "I have selected that property for
  you", though nothing was saved or chosen. A written answer that claims to have
  noted, saved, recorded, stored, selected or set something is now replaced with a
  plain statement that nothing was sent, saved or changed, as one claiming a send
  or a change already was. On web and mobile.
- **A Helper Live result now sits on the mic bar.** The result card opens as
  the top of the Live bar on web and mobile instead of as a separate panel at
  the top of the screen, so the answer and the microphone are one surface. With
  a card open the bar reads "Tap the mic to continue" and says what to ask
  next, such as "add 18% GST" on an invoice draft. A long result scrolls inside
  the card, which never grows past the screen.
- **Buyer alerts keep to 7:30 AM – 9 PM (IST).** New-listing alerts, the daily
  match digest, the "did it match" question, showcase check-ins, deal status
  notices, scheduled post-call check-ins, Deal Mode alerts, sold and status
  updates and offer outcomes wait for those hours instead of going out at night,
  and go once. News that changes overnight is dropped rather than sent late.
  Contacts filed as Agent are not held: they still get these messages at any hour. Replies to someone who messages you are not affected, and neither are
  your own notifications.
- **Client quiet hours now end at 7:30 AM by default.** Workspaces on the old
  9 PM – 8 AM hours move to 9 PM – 7:30 AM; any other hours you set are kept, and
  stricter ones also hold buyer alerts. Switching client quiet hours off in
  Settings → Notifications switches the buyer alert hours off too.
- **Tell Helper Live the GST for an invoice.** Asking for "18% GST" on an invoice
  card did nothing: the card kept saying "No GST, as set in your invoice settings",
  and the Helper chat sent you to the desktop to change settings. Say "add 18% GST"
  or "without GST" and the card is worked out again with it, for that invoice only.
  If you already made the draft, Create draft invoice puts the GST on that draft
  instead of making a second one. A card with no GST now says how to add it, one
  with GST reminds you to add your GSTIN when it is missing, and the Helper knows
  the Charge GST switch on a draft works on the phone too.
- **A Stripe credit purchase cannot start until Stripe can confirm it.** Credits
  bought through Stripe are added when Stripe's webhook reports the payment.
  With a Stripe key set but no webhook secret, a buyer could pay and get
  nothing. Checkout now answers that international payments are not yet
  available until both `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are set.
  Razorpay purchases are unchanged.

- **Workspaces now say who they are billed as.** Settings → Billing has a Billing
  details section where the workspace owner enters a billing name, address, State
  and, if there is one, a GSTIN, or a country outside India. In the app it is under
  Billing & AI credits. ConvoReal asks for them the next time someone starts or
  upgrades a plan, buys credits or buys a flow; a team member is told to ask the
  owner. Renewals, downgrades and cancellations never ask. Nothing is filled in
  for you, and these are separate from the agency details on invoices you send
  your clients. ConvoReal does not issue its own invoices from them yet.
  **Migration required, before the app update:**
  `20270101103807_billing_details.sql`.

#### 31 December 2026

- **The message box in a mobile chat uses the full width.** The box shared one row
  with four tools and the mic, so on most phones it was a few letters wide and
  "Type a message" broke over three lines. It now has its own row and grows as you
  type, with the tools and Send in a row under it.

- **Ask Helper Live for a greeting card.** Say "Create a New Year card for my
  clients" and Live opens Greetings, starts composing by itself and shows the
  message and card, for the usual 10 credits. You still choose who gets it and press
  Send. It knows every occasion in Greetings and works in the languages Live
  understands. The Helper chat gives a link to the same place. On web and mobile.

- **Greeting cards carry your own banner.** The brand card from Settings → Showcase
  now sits under the festive artwork, or your agency's name when you have not added
  one. New Year cards and messages name the year being welcomed.

- **Match Radar folds extra targets into a stack you can open.** A card with more
  than six matching targets now shows the rest as a small stack of initials with a
  count. Tap or click it and they open as rows, one after another; Show fewer folds
  them back. This is new on mobile, where a long list used to push the Send button
  far down the card. Adding a contact by hand opens the list, so the new row is
  never hidden. Which targets are ticked does not change when the list opens or
  closes.

- **Figures roll and bars move when the numbers change.** The four headline figures
  on the web dashboard count up as they load and roll when they refresh, as they
  already did on mobile. In Team analytics and Lead sources, switching the range
  keeps the old figures on screen, dimmed, until the new ones arrive, then rolls the
  tiles and moves the bars to them.

- **Uploads show how far they have got.** Adding photos or documents to a listing
  now fills a bar file by file, and a walkthrough video fills it as it sends. When
  the upload finishes, a tick appears beside the number of files that went through,
  and each new photo springs into the list. On web and mobile.

- **Voice notes show a waveform.** A voice note in a chat now has a waveform that
  fills as it plays, on web and mobile. Click or tap anywhere on it to jump, and
  play it at 1.5× or 2×. The bars mark progress; they are drawn from the clip's
  address, not from its sound.

- **Switching views slides instead of jumping.** The highlight under a tab, the
  Pipeline / Journeys / Closing records switch on Deals and the selected day in the
  team calendar's week strip now glide to the option you pick and settle with a slight
  spring. On mobile the Deals switch is one control with a sliding pill, and the day
  you tap in the calendar springs into place. Nothing moves if your device asks for
  reduced motion.

- **Shared document links have stronger passwords.** The suggested password now
  has six digits, and a link takes 50 password attempts in all. After that it
  stays closed and you send a new one.

- **The send buttons on Share portal link are back in reach.** With a long invite
  the sheet ran past the bottom of the phone and would not scroll, so neither
  WhatsApp button could be tapped. The message now scrolls and the buttons stay
  on screen. The Portfolio invite, Check latest interest, Add a brief and lost
  deal reason sheets are fixed the same way, and so are these windows on the web
  when the browser is short.

- **Sign-ups opened from the mobile app no longer reach Meta.** The sign-up page
  can carry ConvoReal's Meta Pixel to measure ads. It now stays off when the page
  was opened from the app's login screen, directly or through the Help Centre, and
  for a day afterwards in that browser. Visits from ads and the website are still
  measured as before.

#### 30 December 2026

- **Every new payment is now saved with its amount and references.** Until now a
  plan payment could lose its amount, an add-on or a Stripe top-up was saved
  without one, and the currency and Razorpay's invoice ID were never kept. Each
  payment for a plan, credits or an add-on now has one record with what Razorpay
  or Stripe reported. Nothing on screen changes yet, and earlier payments are not
  filled in. Stripe refunds are now recorded and listed in Admin → Billing too,
  with the same notice to platform admins as Razorpay ones. A saved payment never
  moves to another workspace or changes: if it is reported again with different
  details, the first record stays and platform admins are told. A top-up whose
  payment could not be saved, or is saved with different details, still gets its
  credits, but its order stays open until that is put right. The privacy policy
  says what is kept.
  **Migration required, before the app update:**
  `20261230182500_billing_payments.sql`; then, after it,
  `20261230182600_refunded_credits_gateway.sql`.
  **Self-hosters using Stripe:** add `refund.created`, `refund.updated`,
  `refund.failed` and `checkout.session.async_payment_succeeded` to the Stripe
  webhook, on API version 2024-10-28 or later (Stripe Dashboard → Developers →
  Webhooks).

- **The public showcase no longer breaks when a visitor translates it.** With the
  page translated by the browser, scrolling down replaced the whole showcase with an
  error page.

- **You can archive enquiries in Showcase Pulse.** Archive one you have dealt with,
  or clear everything with no activity for 30 days in one step; requests still
  awaiting approval stay. Archived ones move to their own list, where you can restore
  them, and one returns by itself if the visitor does something new. Works on web and
  mobile. **Migration required:** `20261230141715_pulse_enquiry_archive.sql`.

- **Live Helper can prepare an invoice.** Say who it is for, the property, the
  sale value and your brokerage, for example "Raise an invoice to Ravi for site
  number 7, Lake Road, 1% of 8 Cr". The Helper shows the brokerage, GST and total,
  and Create draft invoice opens the draft on its deal. The property does not have
  to be in your inventory. Nothing is issued or sent until you do it. Works on web
  and mobile.

- **You can find a listing by its site or unit number.** Searches such as "site
  number 27 HBR Layout" now look at the number, both in the Helper and in Inventory,
  and the Helper says so when no listing has it.

- **Invoices have a new design and a discount.** New invoices show the property
  value, the brokerage rate and any discount on its own line, taken off before
  GST. Add the discount while editing a draft. Invoices you have already issued
  stay exactly as they are.

#### 29 December 2026

- **Pulse and enquiries now show who passed a listing on.** When someone opens
  the link you sent them and taps Share on a listing, the new link remembers
  them. Whoever opens it shows in Pulse as a guest via that person's link, and
  an enquiry names them as the referrer. If they are an agent, their guest's
  enquiry waits for their approval, as it already did for a forwarded link. The
  link never carries their identity or access to a private address.

- **You can now report and block people, and abusive text is refused.** Report a
  listing, a message, an offer or a shared requirement from its own screen.
  Block a contact to stop their WhatsApp messages and forms, or block an agency
  to stop its shares or offers. A short word list refuses abusive and sexual
  text in published listings, showcase pages, offers and shared requirements.
  ConvoReal staff review reports under Admin, Reports, and can hide a listing,
  which also closes its private, document and location links and its stored
  files. The hold and its private links change together or not at all, and a new
  private link cannot be made for a hidden listing.
  Buyers get no WhatsApp status update or offer reply about a hidden listing,
  even one that was waiting for the morning. Automatic check-ins about it stop,
  a buyer who asks about it hears that it is not actively listed, and you are
  told why it cannot be sent if you try to share it. A broadcast or Match Radar
  alert about it stops for everyone it has not reached yet, photos and details a
  buyer asked for and a share you started stop partway, and a lead who enquired
  about it gets no enquiry notice. A Deal Mode alert about it stops for the
  buyers it has not reached. The daily match digest, the replies that list
  matches in chat, "Show more properties" and the one-tap list after a shortlist
  leave it out and carry on with the other listings, and the question asking a
  buyer to turn on alerts does not count it. The private deal page says
  "Your property" instead of naming it. Visit reminders still go out.
  An archived workspace is now closed everywhere, including its showcase and the
  mobile app, and it sends no WhatsApp messages. The support email is on the Help
  page and in the app.
  **Migrations required:** apply `20261229150000_content_safety.sql` before this
  version is deployed, then `20261229150100_content_safety_guards.sql` and
  `20261229150200_archived_workspace_access.sql` after it.

- **Your last 5 live Helper results now stay after a restart.** The clock button
  on the live Helper is always there and opens them on your phone and on the web,
  with today's names and details. Only you can see them, they are deleted after
  30 days, and Clear history removes them sooner. The privacy policy says so.
- **Matching contacts now show right under the search box when you edit an event
  on your phone.** The new contact form sat between them and pushed them down.
  It is now a section below the matches that you open and close. The same goes
  for a new event and a deal, and the search says when nobody matches.

- **You can now send a failed broadcast message from your personal WhatsApp on
  the broadcast itself.** Next to Retry failed, Send from personal WhatsApp lists
  who the message did not reach and opens their chats one at a time with it
  written. Before, only the live Helper could do this. People under WhatsApp's
  marketing limit start unticked, with a reminder to write only to someone
  expecting it.

- **The log of AI requests is now deleted after 30 days.** The privacy policy
  says so, and also says that use of the Helper is recorded and which customer
  details an invoice stores. Admin → AI keys
  can therefore look back 30 days instead of 90.

- **See where your AI credits go, on your phone too.** Tap the credits chip on
  the inbox or AI credits in More to see credits used and the share each AI
  feature took, for this month, the last 30 days or the last 3 months. The web
  chart now names every feature and says when it could not load.

- **Retry failed on a broadcast now sends the whole message.** It used to send
  the template without the name and text that fill it, so WhatsApp refused it.
  A retry now goes out the way the broadcast first did, with its header image
  and the contact's language, and leaves out anyone who has since sent STOP.

- **Names written in decorative letters show proper initials.** An avatar for
  𝓢𝓱𝓸𝓫𝓱𝓪𝓻𝓪𝓳 𝓟𝓸𝓸𝓳𝓪𝓻𝔂 read as two question marks; it now reads SP.

#### 28 December 2026

- **The privacy policy now covers search, the Helper and AI.** It says what
  Google receives, which Helper questions, voice transcripts and visits to
  public listing pages are saved, and that a log of AI requests is kept after a
  workspace is deleted. It also corrects when the app uses your location and
  microphone.

- **The Android app asks only for your approximate location.** "Near me" no
  longer requests your precise position. It needs a new Android build, so it
  does not reach phones as an app update.

- **Every broadcast now warns you before you send, not just ones the Helper
  prepares.** The New Broadcast screen tells you how many people are under
  WhatsApp's marketing limit, who missed the last broadcast, and who was already
  sent one about the same project. People under the limit are left out unless
  you untick that, because the message would fail for them.

- **An owner who replies to a broadcast about another property is answered about
  that property.** An owner who answered a Hollywood Town broadcast with "Send me
  details" was told about their own IT park, because the broadcast named the
  listing in words rather than by code or title. The bot now reads the project
  and size a broadcast mentions, and a quoted message always decides which
  listing the reply is about.

- **The live Helper now understands “send it from my personal WhatsApp”.** After
  a broadcast it treats that as following up the people it missed, and never
  opens the business inbox instead. People under WhatsApp's marketing limit can
  now be messaged from your own number: they start unticked with a warning to
  write only to someone expecting it. If the business number is still retrying,
  or WhatsApp gave no reason for the failure, there is still no personal chat.

- **The live Helper warns you before a broadcast, not after.** People under
  WhatsApp's marketing limit start unticked, and it tells you who missed the
  last broadcast and who was already sent one about the same property. It also
  checks past broadcasts before saying nobody was told. A message about one
  listing now ends with its price, details and link.

- **You are told when a broadcast finishes.** You get a notification with how
  many were sent and how many failed, and the broadcast screen now shows each
  failure reason in full.

- **The live Helper gets in the way less.** Its bar shrinks to a small button
  when you move to another screen, your last answer stays while the next one is
  prepared, it no longer jumps between screens while it reads, and each person
  is listed once. It waits longer when you pause while speaking, and warns you
  before you share a list of clients.

- **Deleting a pipeline no longer leaves its deals' files and properties behind.**
  The deals' uploaded documents stayed in storage, and properties they had put
  under contract or sold kept that status. The files are now removed and those
  properties go back to Available, unless another deal holds them or you have
  since changed the status yourself. Buyers are not messaged about properties
  that reopen this way.

- **Deleting a pipeline now warns you that its deals go for good.** The warning
  said the deals would be archived, but they are permanently deleted along with
  their documents, payment schedules and history. It now says so, and tells you
  how many deals that is.

- **Trying to delete a deal that has an invoice now tells you why it can't go.**
  The website only said it had failed, and the phone app said to cancel the
  invoice, which does not help. Both now name the invoice, explain that it can
  only be opened from the deal's page, and suggest marking the deal lost if it
  fell through. Removing someone from the Journey says when a deal was kept for
  the same reason, and so does deleting a pipeline.

- **The app's background fills the whole screen on foldables and tablets.** On
  a screen wider than 720 dp the coloured background stopped short of the right
  edge, leaving a visible vertical seam. Mobile app only.

- **Save no longer spins forever on a listing in the mobile app.** If the
  connection dropped after the server had saved but before its reply finished,
  the button kept spinning. The save now finishes as soon as the server confirms
  it, and every other action in the app gives up on an unfinished reply after 20
  seconds and says so.

- **A property tag is suggested once, however it was capitalised.** "suryanagar"
  and "SURYANAGAR" were offered as two tags; they are now one, with their
  listings counted together, on web and mobile.

- **Somebody removed from a workspace is no longer alerted about it.** If they
  had connected WhatsApp, they went on getting many of its alerts, with client
  names and numbers. The WhatsApp connection, and the flows and automations
  they made, now pass to the workspace owner. Any alert that still names
  somebody outside the workspace goes to the owner, and appointment reminders
  leave them out.
  **Migration required:** `20261228123000_hand_over_departed_member_rows.sql`.

- **Deal documents, invoice signatures and call recordings open only for the
  workspace that owns the file.** The server now checks that the file is in the
  workspace's own folder before it opens, reads, prints or removes it. A deal
  document must also be in its own deal's folder, including when someone opens
  it from a share link. Photo uploads and e-Khata reads use the same check.
  Nothing changes for files added through the app. Deleting a deal or a
  pipeline now also removes a document whose file name has two dots in a row,
  which used to stay in storage.

- **A property on an issued invoice can be deleted, and so can a household.**
  Deleting a property, or unlinking two people who buy together, failed if any
  invoice that was no longer a draft was linked to them, and cancelling the
  invoice did not help. Both now work. The invoice stays on its deal exactly as
  it was, without that link. A deal with an issued invoice still cannot be
  deleted, because its page is where the invoice is found.
  **Migration required:** `20261228122139_property_household_delete_clears_invoices.sql`.

- **Alerts about a listing no longer go to someone you removed from the team.**
  If they had added the listing, they could still get alerts about its buyers:
  hot viewers, dropped or sold enquiries, and document and location requests.
  Those alerts now go to the workspace's default person instead. The listing no
  longer records who added it, and its last-edited date does not change.
  **Migration required:** `20261228114700_clear_departed_listing_creator.sql`.

- **A contact named on an old deal document or an invoice can be deleted.**
  Deleting a contact failed if a replaced deal document, or any invoice that
  was no longer a draft, was linked to them, and cancelling the invoice did not
  help. The contact now goes. The document and the invoice stay exactly as they
  were, without the link to the contact, and the invoice still prints the
  customer's details.
  **Migration required:** `20261228114212_contact_delete_clears_deal_papers.sql`.

- **Creating a team needs a plan with teams on the server too.** The app already
  asked a Starter or Solo Pro workspace to upgrade first, but the database
  accepted a new team from its owner or a leader on any plan. It now refuses
  one unless the plan includes teams (Team and Agency). Teams a workspace
  already has can still be opened, renamed and deleted after a downgrade.
  **Migration required:** `20261228110600_team_insert_requires_plan.sql`.

- **A renewal payment that fails is now noticed.** Before, the workspace kept
  its paid plan with no payment and nobody was told. Now the plan stays while
  Razorpay tries again, for about three days, and the owner gets a notice in
  the app. If every try fails, the workspace moves to Starter, and nothing in
  it is deleted. A later payment brings the plan back. Billing says what
  happened and what to do. Starting a plan again with a new checkout cancels
  the old subscription, so it cannot charge as well.
  **Self-hosters:** tick `subscription.pending` and `subscription.halted` on
  the Razorpay webhook (Razorpay Dashboard → Settings → Webhooks). Without them
  a failure is noticed about a day later, by the new hourly
  `/api/cron/failed-renewals`. No migration.

- **A workspace with recorded client payments can be deleted.** Deleting your
  account failed if any deal's payment schedule had money received against it,
  after your teammates had already been moved out. It now goes through. The
  payment records are deleted with the workspace and cannot be recovered, so
  keep your own copy of anything you must retain. In a workspace that is
  still in use nothing changes: a received payment cannot be removed, and
  neither can the deal it belongs to.
  **Migration required:** `20261227070500_tranche_guard_allows_account_delete.sql`.

- **The privacy page says what stays while a subscription is being cancelled.**
  When a workspace is deleted, its Razorpay subscription ID is kept until
  Razorpay confirms the subscription has ended, so that it cannot charge again.
  The page now says what that entry holds and that it is then erased. What is
  kept has not changed.

- **Deleting a workspace no longer fails on a database restored from a
  backup.** If the workspace held an approved, executed or replaced deal
  document, a deal timeline, a published update or a paid co-broker payout,
  the deletion stopped after the teammates had already been moved out. It now
  goes through. These records are still protected while the workspace is in
  use.
  **Migration required:** `20261228105000_deal_guards_allow_workspace_delete.sql`,
  after `20261227100200_login_delete_keeps_workspace_rows.sql`.

- **Only the owner can delete a team.** The app already offered this to the
  owner alone, but the server also accepted it from a leader, for any team in
  the workspace. Deleting a team leaves its members, contacts and conversations
  without one and deletes the routing rules that send to it. **Migration
  required:** `20261228095026_team_delete_owner_only.sql`.

- **A leader without a team can no longer change other teams.** A leader who
  was in no team, such as one who had just joined, could put any agent of the
  workspace in any team, and any leader could take agents out of teams that
  were not theirs or name themselves as another team's leader. A leader now
  changes only the team they lead or are in. In Settings → Teams, "Add member"
  offers a leader the agents who are in no team, and no longer those of another
  leader's team. The owner can still move anyone to any team. **Migration
  required:** `20261228093249_leader_manages_only_own_team.sql`.

- **A teammate who deletes their own login no longer takes the workspace's data
  with them.** The app said the workspace and its data stay, but the contacts,
  deals, conversations, pipelines, templates and other records that person had
  created were deleted too. They now pass to the workspace owner, along with
  the person's appointments and to-dos. Only what is personal goes: their
  profile, notifications, digest settings and calendar connections. Someone who
  had moved a deal, raised an invoice or added a client to the journey could
  not delete their login at all, and one failed attempt left a login with no
  workspace; both are fixed.
  A routing rule that named them stays without an agent; when several rules
  match one lead source, routing now uses the next one instead of stopping
  there. To use the emptied rule again, delete it and add it with a new agent.
  A login that owns a workspace can no longer be deleted ahead of it. An owner
  who deleted their Portfolio account with the same login could lose the whole
  workspace; that is now refused.
  **Migration required:** `20261227100200_login_delete_keeps_workspace_rows.sql`.
- **The bot no longer says "nothing fits" when a listing it already shared
  does.** A buyer who restated their areas was told nothing live fits, although
  the plot sent the day before still matched. The reply now names that listing
  again, with its price and link, and offers photos or a site visit. Listings
  the buyer rejected are never brought back.

- **Making an imported listing confidential no longer breaks the original.**
  Turning on the confidential switch for a listing imported from another
  workspace took the photos out of that workspace's storage, so its own listing
  showed broken images. The importing workspace now gets its own private copies
  and the original keeps its photos. Making your own listing confidential works
  as before: its photos also disappear from any workspace that imported it.
- **A photo added along with the confidential switch is no longer lost.**
  Adding a photo and turning the switch on or off in the same save dropped the
  new photo from the listing, and a photo removed in that save came back. The
  listing now keeps exactly the photos you saved, and turning the switch on
  makes all of them private. On web and mobile.
- **Private photos and document links are checked against the workspace that
  owns them.** Every time a private photo is opened, sent through a share link,
  or locked or unlocked, and every time a shared document link is opened,
  ConvoReal now confirms that everything involved belongs to the same workspace.
  Document requests are created only by the showcase form and your own share
  button. Links you have already sent keep working.
- **You can delete your account when your workspace is archived.** Delete my
  account in the mobile app was refused with a message to contact support. An
  owner can now delete their account and the archived workspace with it, and a
  member can delete their own login. Everything else in an archived workspace
  stays blocked.
- **Workspaces their owner deletes are now in the audit log.** Only deletions by
  a platform admin were recorded. When an owner deletes their account, the log
  now keeps the workspace's name and ID, the owner's user ID, the number of
  members and the date, and no email address. The privacy policy says so.
- **A full handbook for connecting WhatsApp.** The two-page "Connect WhatsApp
  Business" guide in the Help Centre is now a 16-page handbook: choosing a
  number, each screen of Meta's sign-up window, billing (including rupee
  billing for Indian businesses), templates, message limits, changing numbers,
  error codes and a checklist to print. It no longer says the WhatsApp Business
  app can stay on a connected number, which ConvoReal does not support yet.
- **Paid Marketplace flows are now actually paid.** The price typed when an item
  was created was dropped, so it was published free, and a paid flow could be
  turned on from the Flows page without buying it. The price and currency are
  now saved before any workspace gets a copy, and an unpaid copy cannot be
  turned on from anywhere. A workspace now gets a paid flow only when it buys
  it: until then it sees the name, description and price, not a draft on the
  Flows page. Flows that are already on keep running, no draft is removed, and
  a workspace that turned a flow on while it was free keeps it. A buyer who
  deletes their copy is no longer asked to pay again when it is re-created, and
  the admin screen no longer goes blank after publishing or refreshing an item.
  Items already saved with the wrong price need their price set by hand.
  Built-in templates can no longer be given a price, because every workspace
  can already copy them free; to sell a flow, publish one you built.
  **Migration required, after the deployment is live:**
  `20261227122254_marketplace_paid_flows.sql`. The payment webhook before this
  change ignores a payment from a workspace that has no copy yet.
- **WhatsApp's marketing limit no longer blocks a listing you share yourself.**
  Sharing a listing from your own WhatsApp used to stop with "Chat not opened"
  while WhatsApp was limiting marketing messages to that person. That limit is
  on your business number, so the app now tells you about it and lets you
  choose Open WhatsApp or Cancel. The chat also opens when the limit can't be
  checked, such as on a weak connection. Following up a whole broadcast from
  your own number still leaves out the people under a limit. On web and mobile.
- **A teammate who leaves no longer keeps their chats.** When someone was
  removed from the team or deleted their login, their conversations stayed
  assigned to them. Team leaders could not see those chats, new messages in
  them were not routed to anyone else, and alerts still went to the person who
  had left. The chats now become unassigned; one that belongs to a team stays
  with that team. An automation or flow that names someone who has left no
  longer assigns chats to them. **Migration required:**
  `20261228093500_unassign_departed_agent_conversations.sql`.
- **A teammate you remove no longer keeps their contacts.** Contacts assigned
  to someone removed from the team stayed assigned to them, so team leaders
  could not see those contacts and alerts about them still went to the person
  who had left. They now become unassigned; one that belongs to a team stays
  with that team. Chats already worked this way. **Migration required:**
  `20261228110410_unassign_departed_agent_contacts.sql`.
- **A teammate you remove no longer keeps their open to-dos, appointments and
  deals.** They stayed with the person who had left, who went on getting the
  reminders, with client names and numbers, while nobody still in the workspace
  did. Open work now goes back to the teammate who gave it to them, or to the
  workspace owner if they had created it themselves. Finished to-dos and
  appointments and closed deals keep their name, so past wins still count as
  theirs. A new one filed for somebody who has left goes to a current member
  too. **Migration required:** `20261228122000_open_work_stays_with_members.sql`.

- **Clear warning before you move a number off WhatsApp.** The guided setup
  and the "Do it for me" form used to say your phone chats were safe when you
  connected a number already on WhatsApp. They are not: the number's WhatsApp
  account has to be deleted first, which erases its chats. Both now say so and
  suggest a separate number. The two WhatsApp pages of the quick-start guide
  are rewritten too: they no longer say the WhatsApp Business app can stay on a
  connected number.

- **WhatsApp connects through Meta's sign-up window, not your own Meta app.**
  The guided setup used to walk you through creating a Meta app and pasting its
  access token. A number connected that way could send messages but never
  receive replies, while "Verify with Meta" said it was live. The setup page now
  offers Connect with Meta and Do it for me. An access token from another Meta
  app is refused with an explanation, and "Verify with Meta" says live only when
  ConvoReal's own app is receiving the messages. Self-hosters: keep
  `META_APP_SECRET` set to the secret of the app that issued your token.

- **Deleting your Portfolio no longer touches your ConvoReal workspace.** If
  you signed in to Portfolio with the number you use for your workspace,
  deleting the Portfolio account also deleted your workspace login, and a
  workspace owner got an error with the Portfolio already gone. Now only the
  Portfolio goes, and a login you also use for a workspace or as a buyer stays.
  If you have a workspace, the app keeps you signed in and opens it.
  If the login can't be deleted, nothing changes and you can try again.
  Deleting your ConvoReal account still deletes the whole login, a Portfolio on
  it included; the app now says so first, and that owner's WhatsApp updates
  stop.

- **Deleting a workspace from the admin screen keeps logins people still use.**
  It deleted the login of every member, so someone who also used Portfolio, as
  an owner or a buyer, lost that too. A login that is also used for Portfolio or
  another workspace now stays, and the admin screen says so before the deletion
  and how many were not deleted after it.

- **Buyers can delete their Portfolio account.** Settings in the buyer portal
  now has Delete my account. It deletes the Portfolio and shortlist for good,
  stops WhatsApp property alerts from the agencies the buyer was linked to and
  signs them out. The login goes too, unless it is also used for a ConvoReal
  workspace or as a property owner. Agencies keep their own contact record.

- **Staff and property owners can delete their account on the website.** Until
  now this was only in the mobile app. Staff will find Delete my account at the
  end of Settings → Profile, and on the phone verification, profile setup and
  archived workspace screens. Property owners will find it in Settings in the
  owner portal. It says what is deleted and what stays, asks you to type DELETE,
  and signs you out afterwards. As in the app, a workspace is deleted with its
  owner, and an owner portal login that is also used for a workspace or as a
  buyer is kept.

- **Refunds made in Razorpay now show in Admin → Billing.** Before, a refund
  was recorded nowhere here, so revenue still counted the money and the
  customer kept every credit it had bought. Each refund is now listed with its
  workspace, amount and status, and is taken off the month's revenue. Platform
  admins get a notice when one completes, and a WhatsApp message as well when
  one fails. A button takes back the credits that payment bought and the
  customer has not used, after a confirmation. A refund never ends a plan by
  itself, because it may be for a payment made twice.
  Refunds made before this update are not listed, nor are Stripe ones.
  **Migration required, before the app update:**
  `20261228121500_payment_refunds.sql`.
  **Self-hosters:** tick `refund.created`, `refund.processed`, `refund.failed`
  and `refund.speed_changed` on the Razorpay webhook (Razorpay Dashboard →
  Settings → Webhooks).

- **A credit top-up is retried when something fails on our side.** If the
  credits could not be added after a payment, Razorpay and Stripe were still
  told it had worked, so they did not try again. They are now asked to report
  the payment again, and its credits are only ever added once.
  A paid Razorpay top-up is also marked paid straight away: before, it was
  missing from revenue in Admin → Billing, and Verify Payments still listed it.
  Past top-ups are corrected too.
  **Migration required:** `20261228132040_topup_orders_server_writes.sql`. Apply
  it after this version is live, not before.

- **An appointment still reminds somebody when the person running it leaves.**
  If you booked it for a teammate with your own reminder off, and they were then
  removed from the team, nobody was reminded. Your reminder is now turned back
  on, and you can turn it off again.
  **Migration required:** `20261228132500_departed_assignee_reminds_creator.sql`.

- **Saving a property on the phone closes the form again.** After a save the Edit
  property screen stayed open and could freeze until the app was restarted, and
  saving a second time warned that someone else had changed the listing when it
  was your own first save. The changes had been saved each time. The same fault
  is fixed on the deal form and New appointment, and Discard now leaves the
  property, deal, appointment and contact screens as it should.

#### 27 December 2026

- **Signing out no longer waits for our sign-in service to answer.** When the
  service was too slow, the website went to the login page with the sign-in
  still in the browser, and could open the dashboard again. Signing out now
  removes it from the browser or phone within about two seconds, including when
  the sign-in had already expired. Other devices stay signed in when the
  service did not answer.
- **A slow answer after signing out no longer changes who is signed in.** An
  answer that arrived after someone else had signed in on the same phone could
  sign them out, and one that arrived late could bring back the sign-in that
  had just been removed. Both are now ignored, on the website and in the app.
- **The app signs out even when the phone won't read its saved sign-in.** It
  used to stop with an error and keep it. If the phone won't read it when the
  app opens, the app now shows the login page instead of staying on the
  opening screen.
- **Signing out works while our sign-in service is failing.** If the service
  answered with an error or could not be reached, the mobile app kept the
  sign-in on the phone and could open signed in again. Signing out now removes
  it from the phone, as the website already did. Other devices stay signed in
  when the service could not be reached.
- **Contact names are shown in full across the mobile app.** A name next to a
  name tag, call button or time was cut, sometimes to a few letters ("B…").
  The name now takes the room it needs, and the rest moves to the line below
  when it doesn't fit: on Contacts, Agents, Inbox, Calendar, Deals, Journey,
  Focus, Pulse, Match Radar, Requirements, the contact pickers and the
  approval lists. In a chat's title bar a long name takes two smaller lines.
- **Showcase Pulse no longer draws visitors over the listings.** On Android the
  visitor activity cards could appear on top of the viewed listings, leaving
  both unreadable. They now stay below. The same fix covers the other mobile
  lists that fade in, such as Contacts, Properties, Deals and Match Radar.
- **A viewer made a Leader in Teams can now make changes.** Settings → Teams
  showed the new role but the person stayed read-only, even after being changed
  back to Agent. A promotion there now works like one in Settings → Members.
  **Migration required:** `20261227120257_viewer_promoted_in_teams_can_write.sql`.
- **A workspace that can't be deleted keeps its subscription.** The Razorpay
  subscription was cancelled before the workspace was deleted, and a cancelled
  subscription can't be restarted. When the deletion then failed, as it still
  does for a workspace that has recorded a client payment, the workspace stayed
  and its subscription was gone. The workspace is now deleted first and the
  subscription cancelled right after. If Razorpay doesn't confirm it, the
  cancellation is retried until it does. If Razorpay can't be reached
  beforehand, nothing is deleted, as before. **Migration required:**
  `20261227113851_subscription_cancellation_queue.sql`, applied before this
  version. Until then this version refuses to delete workspaces.
- **Deleting a workspace now cancels its Razorpay subscription.** The
  subscription used to stay live with Razorpay, which could keep charging for
  a workspace that no longer existed. It is now cancelled at once, whether the
  owner deletes their account or a platform admin deletes the workspace. If
  Razorpay can't be reached beforehand, nothing is deleted and the message says
  so. Cancelling a plan also no longer shows it
  as cancelled when Razorpay did not take the cancellation.
- **Downgrading a plan now changes what is charged.** Choosing a lower plan
  only changed our own records, so Razorpay kept charging the old price, even
  after a move to Starter. The change is now scheduled in Razorpay for the end
  of the billing cycle, and is shown only once Razorpay has accepted it. "Cancel
  change", which always failed, now works for a move between paid plans. A move
  to Starter ends the autopay and can't be undone, and the screen says so before
  you confirm. Razorpay can't move a UPI or bank-mandate autopay to another
  plan; the screen now explains that and what to do instead. It also says so
  when a payment is due, since the plan can't change until that is cleared. If
  Razorpay doesn't answer, we check whether the change was made before saying
  so, and a renewal charged on the old plan keeps that plan. Only one plan
  change runs at a time: a second one, from another tab for example, waits until
  the first is settled, or five minutes when Razorpay didn't answer. An upgrade
  or cancellation we couldn't save no longer says it worked, a refusal no longer
  promises that your plan stays the same, and a plan that was started without
  Razorpay no longer warns that a move to Starter can't be undone. Deleting a
  workspace also withdraws its scheduled change if Razorpay won't cancel the
  subscription around it.
- **The website now describes the plans we actually sell.** Paid plans no
  longer offer a free trial that didn't exist, their prices say "+ 18% GST",
  and the custom domain answer no longer names plans we don't have or promises
  a customer's own domain. The website's chat assistant gives the same answers.
- **Deleting a workspace, a login or a listing now deletes its files too.**
  Until now only the records went; photos, videos, documents, chat media,
  recordings and invoices stayed in storage. They are now deleted in the
  background, usually within 15 minutes. If another agency added a shared
  listing to its own inventory, it gets its own copy of the photos and video
  first, so its listing, and the chats and adverts made from it, do not change.
  Private photos are never copied. A photo you still use in a chat or another
  listing is kept. Replacing a listing's video no longer breaks it for
  an agency that had imported the listing. A photo, video or document in a
  flow published to the marketplace also stays while the marketplace, another
  workspace's flow or a chat uses it, so flows people already have, and ones
  they buy later, keep working after the author's workspace is deleted. Files
  left behind by earlier deletions are not removed by this change.
  **Migration required:**
  `20261227064500_storage_deletion_jobs.sql`; without it nothing is queued and
  the files stay, as before.
- **Quarterly and annual plans now get their credits every month.** They
  received one month of credits when they paid and nothing more until the next
  payment, so a yearly Solo Pro plan got 500 credits for the year besides its
  bonus. The monthly amount now refills each month of the paid term, on web
  and mobile, for plans already paid for as well. Monthly plans still refill
  when the renewal is paid.
- **Team invitations can now be accepted.** Every new workspace starts with a
  few ready-made reminder templates, and the invitation check mistook them for
  the person's own data, so everyone who signed up by email was told their
  account already contained data. Someone whose workspace holds only what
  ConvoReal set up can now join the team that invited them. A workspace with
  anything of their own in it, such as a contact, a listing, a to-do, an edited
  template, a paid plan or a teammate, is still refused and left as it was.
  **Migration required:** `20261227061616_redeem_invitation_ignores_seeded_rows.sql`.
- **A removed viewer can use their own workspace.** Removing a viewer from a
  team gives them a workspace of their own, but they stayed read-only and could
  not change anything in it, and they were still read-only after joining another
  team as an agent or admin. They can now write in their own workspace, and
  accepting an invitation gives them exactly the access of the role they were
  invited as. **Migration required:**
  `20261227063020_read_only_status_on_account_move.sql`, after
  `20261227061616_redeem_invitation_ignores_seeded_rows.sql`.
- **A person who changes workspace no longer keeps their old team.** Someone
  removed from a team in one workspace stayed linked to it after joining
  another, so Settings → Teams there showed them neither in a team nor as
  unassigned, and chats routed to them were filed under the old team. They now
  arrive with no team and appear as unassigned. **Migration required:**
  `20261227092144_team_cleared_on_account_move.sql`, after
  `20261227063020_read_only_status_on_account_move.sql`.
- **Broadcast limits now apply.** Each plan is sold with a monthly number of
  broadcast messages (500 on Solo Pro, 2,000 on Team, 5,000 on Agency, none on
  Starter), but nothing checked it. The composer, occasion greetings and Retry
  failed now refuse a send that would pass the limit and say how many messages
  are left. On web and mobile the composer and the greeting screen say so before
  you send anything. Each recipient counts as one message in the month it is
  sent, failed ones don't count, and the count starts again on the 1st. Sharing
  a listing from its share sheet is not counted. **Migration required:**
  `20261227062000_agency_broadcast_cap.sql`, which puts the Agency limit back to
  5,000.
- **An admin with no team can only hand off contacts they can see.** Handing
  off a contact treated "no team" as a team, so an admin who was in no team
  could take a contact assigned to a colleague who had none either, although
  the contact was hidden from them. They can now hand off their own contacts
  and the unassigned ones. An owner or a coordinator can still reassign any
  contact, such as those of someone who has left. **Migration required:**
  `20261227121741_handoff_only_visible_contacts.sql`.
- **You can delete your account before verifying your phone.** The mobile app
  keeps you on the phone verification screen until your WhatsApp number is
  confirmed, and that screen only let you sign out. It now also has Delete my
  account, with the same two confirmations as the More tab. If your role hasn't
  loaded yet, the prompt explains what happens to the workspace for an owner
  and for a member. A login whose sign-up never finished can now be deleted
  too.
- **Contact photos.** Add, change or remove a photo on a contact's page on web
  and mobile, where the phone can also take one with the camera. Importing
  from the phone book brings the contact's photo along and never replaces one
  you chose. The photo shows in place of the initials in contact lists, chats,
  deals and pickers; a contact without one looks as before. Only your team can
  see it: photos sit in a private store, never appear on the showcase, the
  owner or buyer Portfolio or in a message, and are deleted with the contact.
  Merging keeps the surviving contact's photo, or takes the duplicate's when
  it has none. **Migration required:**
  `20261227054338_contact_photos_bucket.sql`.
- **Reading a sale deed schedule now works on mobile.** Uploading a PDF or
  photo on the Guidance value screen failed on the phone before anything was
  sent, and had since the screen shipped in September. No credits were taken
  for those attempts. A missing or empty file, or one over 4 MB, is now refused
  with a clear message before it is read.
- **A paid plan now starts when the payment goes through.** Opening the
  Razorpay checkout used to switch the workspace to the paid plan straight
  away, and it stayed there even if nobody paid. The workspace now keeps its
  current plan until Razorpay reports a charge. If Razorpay's notification is
  late or missing, opening Settings → Billing checks with Razorpay and starts
  the plan. The bonus credits for quarterly and annual plans are also granted
  once per payment instead of once per notification. **Migration required:**
  `20261227045243_subscriptions_server_writes_only.sql`, which stops an owner
  from changing their own plan directly in the database. The Razorpay webhook
  needs the `subscription.activated` and `subscription.charged` events.
- **A workspace that signed up through a referral can now be deleted.**
  Deleting it from the app would fail with "Could not delete your workspace",
  after its teammates had already been moved out, because the referrer's credit
  history still pointed at it. The deletion now goes through. Deleting the
  referrer's workspace works too, also when the referred workspace's credit
  history points at it. The workspace that stays keeps its credit history and
  the credits it can spend. If the referred workspace goes before its 7-day
  activation, the referrer's pending reward is cancelled with a line in the
  credit history, instead of showing as pending for ever.
  **Migration required:**
  `20261227063000_credit_tx_related_account_set_null.sql`.
- **The mobile login now links to sign-up.** Under the sign-in card, "New team
  member? Sign up on the web" opens the web sign-up page in the in-app
  browser. Anyone with an invite link from their team is told to open that
  link instead. Signing in works as before.
- **A listing shared from your own WhatsApp is recorded only once you say it
  was sent.** The listing share screen used to mark the listing as shared the
  moment WhatsApp opened, even if you closed the chat without sending. It now
  stays open and asks "Did you send it to …?". Sent records the share; I did
  not send it records nothing. The chat also stays closed while WhatsApp is
  limiting marketing messages to that person, because Meta warns against
  using another number to get around its limits. On web and mobile.
- **A promoted viewer can use their new role.** Changing a viewer to agent or
  admin in Settings → Members showed the new role, but they stayed read-only and
  every change they made was refused. The same happened to a viewer who was
  given ownership of the workspace. Both now get the access their role allows.
  **Migration required:** `20261227064048_promoted_viewer_can_write.sql`.
- **Referral credits can now be paid, but are not switched on yet.** A balance
  check in the database would have refused the welcome bonus for signing up
  through a referral link, the bonus when that workspace moves to a paid plan
  and the monthly earnings after it, and the app would have recorded them as
  given. Each one is now recorded and credited together, once, and a failed one
  is reported instead of marked as paid. Nobody receives any yet: the two jobs
  that record referral sign-ups and pay the monthly earnings are not scheduled.
  **Migration required:** `20261227071500_referral_grants_atomic.sql`, applied
  straight after this version is merged.

#### 26 December 2026

- **No personal WhatsApp follow-up when the failure has no known reason.**
  Some older broadcasts hold people WhatsApp blocked under its marketing limit
  without the reason saved next to their name, so Helper Live still offered
  their chat from your own number. Anyone whose message failed with no known
  reason is now left out and the server refuses their chat. Use Retry failed
  on the broadcast instead. On web and mobile.

#### 25 December 2026

- **The showcase popup now asks visitors who come back on their own.** A
  browser that had once opened a shared link was never asked again. It is now
  left alone only for that visit: returning later without a shared link brings
  up the popup, and opening a shared link still goes straight to the listing.
- **A personal WhatsApp follow-up no longer goes around a WhatsApp limit.**
  When WhatsApp held a broadcast message back, because the person had reached
  their marketing limit or the business number was rate limited, Helper Live
  used to offer their chat from your own number all the same. Those people are
  now listed as left out with the limit as the reason, cannot be ticked, and
  the server refuses to open their chat. Use Retry failed on the broadcast once
  the limit lifts or they reply. Opening a chat also no longer takes anyone out
  of an automatic retry, and only pressing Sent records a message as sent. On
  web and mobile.
- **Viewed listings in Showcase Pulse show what is getting attention now.**
  The list used to rank every listing by its all-time views, so a listing
  nobody had opened in months stayed on top and one visitor reopening a
  listing pushed it up. It now counts the last 30 days by default (switch to
  7 days or All time), ranks by unique visitors unless you pick another sort,
  and each row leads with the number the list is ranked by. A Hide / Show
  control on the heading collapses the list, and the app remembers the choice
  on that device. On web and mobile. **Migration required:**
  `20261225090445_pulse_viewed_listings_period.sql`.
- **"Send it to the buyers" now means buyers only.** When you ask Helper Live
  to message buyers, agents or owners, it picks only people with that role and
  tells you how many of the others it left out. People known only from a bulk
  portal import, where one person was logged against many unrelated listings
  within a minute, no longer count as interested.
- **See everyone before a broadcast goes out.** The card now lists every
  person with their role and the reason they were picked. Untick anyone you
  don't want. Weaker matches start unticked, and people who said Stop or Not
  interested, are marked Do not contact, or have no phone number are left out.
  The draft also no longer places the listing you are offering inside the
  project you used to pick the people.
- **Reach the people a broadcast missed, from your own WhatsApp.** Tell Helper
  Live "send this from my personal WhatsApp to the people it didn't reach". It
  finds the broadcast, shows who missed it and why, then opens their chats one
  at a time with the message and their own link to the listing ready. You press
  send in WhatsApp and come back for the next person. Each one is noted on the
  contact and shows in Pulse under Shared links, and the business number does
  not message them again when you retry the broadcast. On web and mobile.
  **Migration required:** `20261225083000_copilot_live_audience.sql`.
- **The mobile inbox scrolls smoothly again.** On the new Android build a
  scroll would stop after a short way and a chat row could slide sideways,
  showing Archive through it. Rows now move only on a sideways swipe, and
  Archive slides in beside the row instead of sitting behind it. Installed
  apps on the new build get this over the air.
- **The property map opens on your busiest city.** It used to zoom out until
  every listing fitted, so one listing pinned in the wrong country left you
  looking at the whole world. It now opens on the city with the most listings
  in your results. Other listings are still on the map when you move or zoom
  out, and searching a place still shows everything around it. Listings whose
  address or map link only names a place are now matched inside India, so
  "Meridian Park" no longer lands in Florida. On web and mobile.
- **A tighter Helper Live panel while it listens.** The panel that opens above
  the Live bar left an empty band over the voice wave. It is now only as tall
  as the wave needs, so less of the screen is covered. On web and mobile.
- **Helper Live no longer sits on top of the tabs.** In the mobile app the
  Live bar used to lie over the tab bar, with the tab names showing underneath
  it. It now sits just above the tab bar, so the tabs stay readable and
  tappable while Live is open, and a result card ends above the bar.
- **Say who a shared list is for, and see if they opened it.** Share on a
  Helper Live result now asks "Who is this for?". Pick or add a contact and
  their own WhatsApp chat opens with a greeting and links made for them, and
  the listings are added to their share history. Skip the step to share as
  before. Pulse has a new Shared links view: who each list was for, whether
  they opened it, how many times, and how long they spent on each listing. If
  the link is opened on a device we don't know as theirs, Pulse says so
  instead of counting it as them. On web and mobile. **Migration required:**
  `20261225040000_showcase_share_link_recipient.sql`.
- **One tap to talk to the Helper.** The Helper button now starts Helper Live
  straight away, listening, instead of opening a sheet where you tapped Helper
  Live again. Guides and chat, above the Live bar, opens the full Helper with
  its chat, examples and step-by-step guides, and Type instead is still on the
  bar for when you cannot speak. On web and mobile.
- **See who is viewing your listings from your phone's home screen.** A new
  Pulse widget shows how many times your showcase links were opened today and
  how many properties were viewed. Make it taller to see your latest visitors
  and what each one last did. Tap it to open Showcase Pulse. You can also add
  it to My widgets on the app's Overview screen. The home-screen widget needs
  the next app build; it cannot arrive as an over-the-air update.

#### 24 December 2026

- **Edit who gets a broadcast before you send it.** Edit send list opens the
  people behind the audience by name: untick anyone to leave them out, or
  search to add someone. It works on the people the Helper picked, on all
  contacts and on a tag, up to 1,000 people. Anyone your opt-in switch or
  skipped tags will leave out is marked on the list. Your edited list sits
  beside the Helper's original picks, so you can switch back. On web and
  mobile.
- **The bot fixes the faults your marked conversations showed.** A client sent
  several properties now gets one follow-up about all of them. After "Not
  interested" the reply names the property it removed. "Who's this" is
  answered with your name and agency. "Any commercials available" gets
  matching listings or your team, not facts about one property. A floor
  preference is saved, and "above 1 crore also fine" raises the budget instead
  of fixing it at 1 crore. A client already told a property is sold is not
  told again, and the "just circling back" reminder is skipped while the
  client is waiting for your answer.
- **The nightly bot review judges conversations more like you do.** It no
  longer blames the bot for an agent's messages or the normal welcome
  message, and reads owner updates as owner updates. A check-in counts as a
  fault when the client closed or rejected the property, is still waiting for
  an answer, or left two earlier check-ins unanswered.
- **Helper Live shows that it is listening, and opens up when you touch it.**
  While the mic is on, a ring pulses around it and a wave scrolls with your
  voice, so you can see it is picking you up. Touch the bar to make it bigger
  or smaller. The words it wrote down now wrap onto several lines and scroll,
  and the box grows when you touch it, instead of one cut-off line you had to
  drag through. While a task runs, touch it to read the whole task. You can
  also tap the words beside the mic to start speaking. On web and mobile.
- **Sharing a Helper Live result sends a clean list with a link for every
  listing, and you can see who opened it.** Share used to send the card as
  plain text, including notes meant for you ("Only the 100 most recent matches
  were checked…"). When the result lists listings, Share now sends each one as
  a numbered block with its details and the link to its own page on your
  showcase, then one link that opens all of them with photos. Listings that
  are sold or unpublished are left out, and if none of them is on your
  showcase nothing is shared and you are told why. The message opens with the
  number of listings, not the result's title, and never carries a client's
  name or what they viewed; a confidential listing goes out with only its
  neutral headline and price band. Each share is recorded under the result's title, and Pulse
  shows visits against it, for example: Guest via “Commercial properties in
  ₹5 Cr – ₹10 Cr range” shared 2h ago. The web card now has the Share button
  too. Copy is unchanged.
- **Clear any web form field in one tap.** Text fields and notes across the
  web app, the public pages and the owner and buyer portals now show a clear
  button while they hold text, as the mobile app already does.
- **The showcase popup now asks on the first listing.** With the viewing gate
  on, a visitor from search or a direct visit gives their name and WhatsApp
  number before any listing opens; one listing used to open freely first.
- **Clear any text field in one tap.** Every editable text field in the
  mobile app now shows a clear button while it holds text, including the
  search in Import from phone. Web search and lookup fields that lacked one
  have it too.
- **The showcase reacts faster to taps.** Filtering, searching, shortlisting
  and opening or closing a listing now respond in well under a fifth of a
  second on a mid-range phone; filtering was the slowest at about 0.3 seconds.
  A style rule that made the browser recheck the whole page on every change is
  gone from every screen.
- **Opening a listing on the showcase works again.** Since the evening of
  23 December, tapping a listing replaced the page with an error screen.
- **Showcase photos load at phone size.** A phone now downloads a listing
  photo at about the width it shows, typically around half the data, and
  falls back to the original if the smaller copy is unavailable. Hiding a
  photo or making a listing confidential also removes its smaller copies.
  Self-hosters outside Vercel: Next.js resizes the photos on your own server.
  Floor plan previews in the listing editor, which were blank, show again.
- **Security updates for the packages the site runs on.** Next.js moves from
  16.3.7 to 16.4.6, which closes two flaws rated critical, and thirteen smaller
  packages take their fixed versions. No screen changes.
- **The email and input-checking packages are up to date.** Resend moves from 3
  to 6 and Zod from 3 to 4, in the app and the MCP server, and shadcn takes its
  fixed version. This clears every known high-severity flaw in the packages the
  web app and MCP server ship. Emails keep the same content and reply address.
- **Security updates for the phone app's packages.** Seven packages take their
  fixed versions, which closes both flaws rated critical. No screen changes, and
  installed apps get it over the air.
- **The mobile app moves to Expo SDK 58** (React Native 0.88, React 19.3),
  which clears the last known flaw in the installed app. Installed apps need
  a new build before they get another over-the-air update. Android release
  builds stay unminified, as before.

#### 23 December 2026

- **Showcase links open faster on phones.** A showcase with many listings
  used to send every listing before showing anything. The page now appears
  first and the rest of the catalogue loads behind it, with the same totals,
  search and filters. The map, Quick Picks, property questions and similar
  listings load only when they are needed.
- **The WhatsApp assistant reads photos of deeds, khatas and adverts sent
  into a listing you have already started.** They used to be attached unread
  as listing photos. The assistant now fills the details still missing from
  the draft, never changes what you typed, and never takes a deed's old sale
  value as the asking price. Property papers and ID photos are kept in the
  listing's private documents instead of its public photos. This also works
  for pictures sent as files and in "List My Property". Reading a paper or
  advert uses the usual listing-read credits; ordinary photos do not. If the
  assistant can't tell what a photo is, it now asks.
- **New-lead alerts reach your WhatsApp even when you have not messaged the
  business number that day.** Outside the 24-hour window the showcase lead
  alert now goes as an approved template, `agent_new_lead_alert`, submitted
  to Meta the first time it is needed. Until Meta approves it as Utility,
  the alert arrives in the app and as a push only.
  **Migration required:** `20261223093000_deferred_notification_template.sql`
  (additive: one new column), before the deploy.
- **Notifications open the right chat on web.** Clicking a notification about a
  client, or the inbox link in a WhatsApp alert, opened the inbox without
  selecting that client's chat. It now opens the chat, including from
  notifications you already have.
- **The bot follows up when it comes back on.** If a client said "next week I
  will contact you" and you only acknowledged it, switching the bot back on (or
  its pause running out) adds a call to your calendar for that date and asks the
  client whether to schedule it. A visit, call, photo or property request you
  answered with just "Ok" is picked up too.
- **The bot asks what STOP means.** A buyer who sends only STOP is asked
  whether to stop updates on that property or all messages. Automated messages
  to them are held until they reply. Before, a buyer's STOP changed nothing.
  **Migration required:** `20261223070835_contact_stop_asked_at.sql` (additive:
  one new column), before the deploy, because every WhatsApp send reads it.
- **STOP to all messages survives a new portal enquiry.** A buyer who had
  stopped all messages was messaged again as soon as they enquired on a
  portal. The enquiry is now recorded with a note for the agent and nothing is
  sent until the buyer replies START ALERTS or an agent revives them. A buyer
  whose contact had been merged is also matched to that contact, where the
  enquiry used to create a second one and greet it.
- **Merging contacts keeps a STOP to all messages.** Merging a contact who had
  stopped all messages into an active one used to turn automated messages back
  on. The contact you keep now stays stopped, with a note saying why.
- **Merging contacts keeps an alerts opt-out too.** If the contact merged away
  had declined alerts, the one you keep has them off as well. A buyer who sent
  START ALERTS on the contact you keep after that opt-out stays opted in.
- **See how the showcase popup performs.** Pulse → Enquiries now has a popup
  funnel for the last 30 days: how many visitors saw the popup, started
  typing, submitted, typed and left, or left it blank, for the viewing popup
  and the Share dialog, on web and mobile. Counting starts from this release.
- **Say what the bot should have written.** Each message in Admin → Bot
  replies now takes a suggestion: change it, remove it, or add a reply after
  it. Suggestions are saved beside the good or bad mark and feed the lessons
  sheet; they do not change the bot by themselves.
  **Migration required:** `20261223065205_bot_thread_review_feedback.sql`
  (additive: one new column), before the deploy.
- **Offline trial of other models for the nightly bot review.** Developer
  tooling only: `npm run judge:trial` compares Gemini Flash-Lite, GPT-6.2 Sol
  and GPT-6.3 Astra on human-labelled threads and records quality and cost
  under a hard budget. Live replies and the nightly review are unchanged. See
  `docs/bot-review-judge-trial.md`.
- **Approve a lead from the Contacts list on web.** Each lead waiting for
  review now has an Approve button on its row, as on mobile. It sends the
  details of the listing they enquired about, or asks which listing it was
  when none is linked.
- **Adding a number no longer looks like the main step once one is live.** In
  Settings → WhatsApp, a workspace whose number is already connected sees a
  secondary "Add another number" action in place of "Connect with Meta", with a
  note that the new number becomes the live one and the current number is kept
  under Saved numbers. A workspace with no connected number keeps "Connect
  with Meta". Shown only where one-click connection is switched on.
- **The home page no longer logs a page error on every load.** Cloudflare was
  rewriting the email address in its sample enquiry before the page finished
  loading, so the sample no longer includes one. The support addresses on the
  privacy and refund pages are now left alone too, and still open your mail
  app.
- **Send the owner a report on their listing.** A property page now has
  "Send report to owner" under the owner on mobile, and on the Enquired
  Contacts tab on web. It shows how many people enquired, how many
  shortlisted and what buyers quoted, in a message you can edit before it
  goes from your own WhatsApp or the office number. Buyers are never named.
- **Record what a buyer quoted.** Each enquired contact has a Quote action for
  the amount they offered on that listing. It feeds the owner's report.
  **Migration required:** `20261223013000_owner_listing_report.sql` and
  `20261223020000_property_shortlist_count_active_and_portal.sql`.
- **A new showcase lead reaches you on WhatsApp.** When a visitor gives their
  details in the showcase popup or its Share dialog, the listing's agent gets
  an alert in the app and on WhatsApp with the visitor's name and number and
  the listing they opened. Switch it under Settings → Notifications → Showcase.
- **Flyers are about 85% lighter, and phone photos stay upright.** A flyer saved
  to a listing is now a high-quality JPEG of roughly 0.3 MB instead of a 2 MB
  PNG, at the same size and sharpness. A portrait photo uploaded from a phone
  browser no longer turns sideways when it is resized.

#### 22 December 2026

- **Helper Live shares a listing through the Share screen you already use.**
  Asked to "send the Nyanappanahalli property details to Chetan Kumar", Live
  wrote a text message of its own and left it as a draft in a chat, after
  asking two rounds of questions. It now finds the listing and the person and
  opens the Share screen with both already picked, on web and mobile, so the
  listing goes out with its photos, price and link the usual way. Nothing is
  sent until you press Send there. With no person named it opens Share for the
  listing; "everyone who enquired" opens it on the listing audience. Live also
  asks fewer questions: a full name that matches one contact is not asked
  about again, saying "agent" or "buyer" after a name narrows the search, and a
  tap on a choice keeps the whole request instead of only the last words
  spoken. People's names are now among the spelling hints for voice, so
  "Chetan Kumar" is not written down as "Kumar C Kumar". And on a listing's own
  screen, "send this to Chetan" now means that listing: Live no longer
  searches for it or asks which one.
- **The Helper no longer says it sent something when it did not.** One reply
  read "I have shared … with Chetan Kumar via WhatsApp" although nothing had
  been sent. The Helper's written answers can only guide; a reply that claims
  a finished action is now replaced with a plain statement that nothing was
  sent or changed.
- **Sidebar favourites only link inside the app.** A favourite read back
  from the browser is now dropped unless it is a ConvoReal page, closing two
  code-scanning alerts.
- **One-click WhatsApp connection is built, switched off.** An owner will be
  able to connect a new WhatsApp number from Meta's own pop-up instead of
  creating a Meta app and copying a token. It stays hidden until ConvoReal is
  approved as a Meta Tech Provider and `WHATSAPP_ESU_ENABLED`,
  `NEXT_PUBLIC_WHATSAPP_ESU_APP_ID` and `NEXT_PUBLIC_WHATSAPP_ESU_CONFIG_ID`
  are set. **Migrations required:**
  `20261222123500_whatsapp_embedded_signup.sql` and
  `20261222143500_whatsapp_number_profile_embedded_signup.sql`.
- **A showcase's Meta Pixel stops when the showcase closes.** A visitor who
  went from a showcase to another ConvoReal page without a reload kept sending
  that workspace's pixel a page view for each later page and, where the pixel
  has Meta's automatic events on, the text of each button they clicked there.
  The pixel now receives nothing once its showcase has closed. Inside the
  showcase it gets what it always did: a page view when the showcase opens and
  when a listing opens or closes, and every event. ConvoReal's sign-up pixel
  now also starts in a tab that opened on a showcase first. One limit: a
  showcase reopened in the same tab without a reload gets its page views and
  its own events, but not Meta's automatic ones until the page is reloaded.
- **The sign-up pixel and a showcase's pixel no longer overlap.** Opening a
  showcase in a tab that had been on the sign-up page sent the showcase's
  page view, enquiries and visitor registrations to ConvoReal's sign-up pixel
  as well. Every showcase event now goes only to that showcase's own Meta
  Pixel, and a showcase without a pixel sends nothing.
- **Gate leads have their own place in Pulse.** Leads captured by the showcase
  popup or its Share dialog now show under a Gate leads tile and filter in
  Pulse → Enquiries & requests, on web and mobile, apart from enquiries a
  visitor chose to send. Each says whether they gave their details to keep
  viewing or to share. **Migration required:**
  `20261222122200_pulse_gate_leads.sql`.
- **Showcase and home page open much faster on phones.** A showcase now adds
  its listings to the grid as you scroll instead of building every card before
  the page can be used; search, filters, counts and shared links still cover the
  whole catalogue. The page no longer downloads an unused icon library, a shared
  listing's main photo loads ahead of its thumbnails, and the ConvoReal home
  page is served ready-made without the showcase code.
- **Ads can now optimise for sign-ups.** The sign-up page can carry
  ConvoReal's own Meta Pixel, which tells Meta when the page is opened and
  when a sign-up completes. It is off until `NEXT_PUBLIC_META_PIXEL_ID` is
  set, never runs on an invitation link, and is not given your name, email or
  password.
- **Share asks agents to sign up.** With the visitor details switch on, the
  Share button on your showcase asks a search or direct visitor who they are.
  An agent is sent to sign up and share from their own inventory. A buyer adds
  a name and WhatsApp number once, becomes a contact, and forwards the listing
  as before. Visitors who came through a shared link share as before.
- **Turn search visitors into leads before they browse further.** A new
  switch in Settings → Showcase (and in the mobile app's Public business
  profile) asks a visitor who found your showcase on their own for a name and
  WhatsApp number once they open a second listing. They become a contact and
  Showcase Pulse names their whole visit. Anyone who came through a shared
  link, a seller page or an agent's personal link is never asked, and an agent
  is pointed to sign up and share from their own inventory. Off by default.
  **Migration required:** `20261222093000_showcase_visitor_gate.sql`.
- **Helper Live prepares a broadcast for you.** Say "send a message to
  everyone who showed interest in" a listing or project. The Helper finds the
  listing, finds the people, writes the message and shows it on a card. "Review
  and send" opens New Broadcast with the message and those people already
  filled in, on web and mobile. Nothing is sent until you press Send.
  **Migration required:** `20261222111500_copilot_property_interest_audience.sql`.
- **Helper Live no longer asks you to type "#".** When it is not sure which
  listing or contact you meant, it shows the closest ones to tap and carries on
  with your task. Written answers now appear in the Live card instead of
  closing Live. Voice input is given your project and listing names, so they
  are spelled the way you saved them, and it starts working on what you said
  sooner.
- **Helper Live no longer listens on its own.** The microphone opens when you
  open Live or tap the mic, for one thing at a time. It used to start again
  after every result and pick up other people talking, or turn noise into
  tasks. It now closes after eight silent seconds, and also when you open a
  result, type, change screen or leave the app. Speech that may not have been
  meant for the Helper waits for you to check it.
- **Do more with a Helper Live result.** "See all" opens the matching screen
  when a list is cut short. With a result open, ask a follow-up such as "only
  the ones from this week" or "message the first three", which opens each chat
  with your draft ready to send. Copy a result, send it to the Helper chat, or
  share it from mobile. Mobile now reads results aloud, with a mute button.

- **Helper Live keeps your results.** The last five results stay available
  while the app is open: tap the history button on the Live bar to reopen one,
  and step to earlier ones. Each card shows the full task you asked, a long
  task wraps on the bar instead of being cut off, and on mobile the card and
  bar are now solid, so the screen behind no longer shows through, and long
  results scroll.

#### 21 December 2026

- **The Helper asks "when?" instead of telling you to retype.** "Add a calendar
  event for following up with Varun Somani" has no day or time, and the Helper
  used to answer with a guide. It now asks when, and your next reply ("tomorrow
  at 5 pm") becomes the usual confirm card. Asking costs no command. Web,
  mobile and Helper Live.
- **Helper Live: say what you need and watch the Helper do it.** Tap **Live**
  in the Helper, then speak or type a task, such as "list the buyers of
  Meridian Park", "show deals above 2 crore" or "which hot buyers want a villa
  in Whitefield". The Helper names the task, opens the screens it reads
  (Contacts with the search filled in, Pipelines, Calendar and so on) and
  finishes with a card of the matching records to tap, the full count, and a
  plain note when a match is weak. It works across contacts, listings, deals,
  calendar, to-dos, chats, broadcasts, liaisons and automations, on web and in
  the mobile app. A request to change something still opens the usual confirm
  card. **Migration required:** `20261221151017_copilot_live_text_search.sql`
  (a new function; nothing existing changes).
- **The Helper lists a project's buyers.** "List me out all the buyers of the
  project Meridian Park. Thank you." now answers with the contacts who
  enquired about, viewed, shortlisted or visited the project's listings,
  instead of a general tip. The closing "thank you" and the word "project" are
  no longer read as part of the name, a project's listings are read together
  (up to twelve), and asking for all of them returns the ten latest contacts.
  (CPL-004)
- **Clearer AI key alerts.** The alert now says in plain words why a key
  stopped (for example, its prepaid credits are used up) instead of Google's
  cut-off error text, and says the next key is being tried only when there is
  one; on the last key it says AI features are failing. (AIK-005)
- **Environment AI keys now back up the managed keys.** When every key saved
  in Admin → AI keys is out of credits or rate-limited, AI calls move on to
  `GEMINI_API_KEY` and `GEMINI_FALLBACK_API_KEYS` instead of failing. Before,
  those were ignored as soon as one key was managed. (AIK-001)

#### 19 December 2026

- **"Try saying" hints in Kannada, Telugu and Tamil.** The Helper's example
  instructions and note now show in the member's language for Kannada, Telugu
  and Tamil as well as Hindi, on web and in the app. (CPL-017)

#### 18 December 2026

- **Rental income filter in the buyer portal.** My Matches has a "Rental
  income" toggle that narrows a buyer's matches to pre-leased and tenanted
  listings and those with a rental income or ROI, by the same rule as
  Inventory and the showcase. Direct-from-owner matches are hidden while it is
  on, because their masked details carry no rental income.
- **A guided tour for telling the Helper what to do.** Ask "how do I use
  voice commands" or "how can I talk to the helper", or pick "Tell the Helper
  what to do" from the Helper's Guides. On web the tour opens the Helper and
  points at the mic and the text box, with examples and the confirm card; in
  the app it points at the Helper button and opens it on the last tap. Hindi
  copy included. (CPL-019)
- **Ask the Helper who is interested in a listing by its name.** "Show
  contacts interested in Duo City South", "audience for Duo South County" or
  "buyers for the Duo City South property" now list who enquired about, viewed,
  shortlisted or visited that listing, with no # or PROP code needed. A misheard
  word still finds the closest listing, and "try again DO City South" re-asks
  your last question with the corrected name. "Contacts active on my portal for
  the last 24 hours" lists the contacts who viewed your showcase listings, with
  a link to Pulse for every visit.
- **Rental income filter on the public showcase.** Visitors can now tap
  "Rental income" in the showcase filter bar, or on the Deal Floor design, to
  see only pre-leased and tenanted listings and those with a rental income or
  ROI. It uses the same rule as Inventory, rent roll included, but only a
  yes/no reaches the browser: tenant names and floor rents stay private. The
  toggle appears only when at least one published listing earns rent. The
  public catalog API takes `rental_income_only=true`.
- **See what you can say to the Helper.** The Helper on web and mobile now
  opens with a "Try saying" box of three example commands for the screen you
  are on, in Hindi if that is your language. The Help Centre has a new guide,
  "Tell the Helper what to do", and asking the Helper "what can you do?"
  explains its commands.
- **See how the Helper's commands are used.** Admin → Demand now shows Helper
  commands for the last 30 days: instructions, cards, confirmed, cancelled and
  undone, how many were spoken or came from mobile, a breakdown by command,
  and spoken commands per language with the unclear ones. **Migration
  required:** `20261218110428_copilot_command_summary.sql`.
- **Add a listing or contact by telling the Helper.** Say or type "Add a 3 BHK
  flat in HSR Layout for 1.2 crore" or "Add contact Ramesh Kumar 98450 12345,
  buyer" on web or mobile. The Helper shows what it understood on an "Add this
  listing?" or "Add this contact?" card and saves only when you confirm, with
  the same checks as the Add forms; listings are saved unpublished. If
  something required is missing, or the number is already saved, it tells you
  and the command is not counted.
- **Change a buyer's budget and areas by voice or on WhatsApp.** "Set
  @Suresh budget to 2 crore" or "add BTM to @Suresh areas" now works in the
  Helper and in a WhatsApp correction, with the before and after shown and
  Undo available as for other fields.
- **Name a listing the way you say it.** The Helper no longer needs a
  PROP code: "BTM property is now sold", "Change the Bilekahalli property price
  to 85 lakh" or "Mark Ramesh as buyer" finds the listing by its locality,
  project or title, and the contact by name, even when a place name is slightly
  misheard. Words like residential, commercial, villa or 3 BHK pick between
  listings in one area, and a tag on a listing works as its nickname. When
  several match, the Helper shows them to tap, on web and in the mobile app,
  without using a command.
- **Rental income filter reads the rent roll.** A pre-leased building whose
  rent is entered only floor by floor in its rent roll now shows under
  Rental income on web and mobile, and for searches such as "pre-leased". A
  floor counts when it has a monthly rent or a tenant. **Migration required:**
  `20261218102042_property_earns_rent.sql`.
- **Show only listings with rental income.** Inventory has a "Rental income"
  filter on web and "Rental income only" in the mobile Filters sheet. It
  lists every listing with a monthly rental income or an ROI recorded, and
  works together with search and the other filters.
- **Land document types on the property page.** In the mobile app and the web
  listing view, a land listing's Land Documents section now starts with chips
  for the papers on file (E-Khata, Sale Deed, ...), the same list buyers see on
  the showcase.
- **Tell the Helper to change a listing or contact.** Say or type "Change
  PROP-1018 price to 1.75 crore and mark it east facing", or pick a contact
  with @ and say "set as a Buyer". The Helper shows each field before and after;
  nothing changes until you confirm, and Undo puts the earlier values back for
  24 hours if nobody has edited the record since. It changes the same fields a
  WhatsApp correction can, uses one command from the monthly allowance, and
  works the same on web and in the mobile app. **Migration required:**
  `20261218045455_copilot_commands_undo.sql`.
- **Buyers see which land papers a plot has.** On the public showcase and
  listing page, a land listing now shows Land Documents Available (for example
  E-Khata ✓ Sale Deed ✓) above Request Property Documents. Only the type names
  are public: the files, custom names and notes stay private until you approve
  a request. Web only, since these pages are public web pages.
- **Land Documents instead of Land Sketches.** On a land listing, the section
  in Edit property is now Land Documents: upload a PDF or photo and tag it as
  E-Khata, Sale Deed, Sketch, Tippan, Layout Plan, RTC / Pahani, Encumbrance
  Certificate, Mutation, Conversion Order, or Other with your own name. Area is
  asked only for sketches and plans. Existing sketches keep their names. Same
  on web and in the mobile app; no migration.
- **Tell the Helper to schedule something.** Type or speak an instruction such
  as "Site visit with Ramesh tomorrow at 5 pm" or "Remind me to call the owner
  on Friday" and the Helper shows a card with what it understood: what, when,
  who, which property. Nothing is saved until you tap confirm, and the card
  says when a name was not found in Contacts. Works the same on web and in the
  mobile app. It is free, with a monthly allowance per plan (Starter 20, Solo
  Pro 100, Team 300, Agency 1000); the Helper tells you how many are left and
  when the count resets. **Migrations required:**
  `20261218021536_copilot_commands.sql` and
  `20261218024329_reserve_copilot_command.sql`.
- **Speak to the Helper in English, Hindi, Kannada, Telugu or Tamil.** A clear
  spoken instruction is now sent straight away, with the words the Helper heard
  shown under your message. If it was not sure of a word, or you spoke another
  language, the text waits in the box for you to check and send. **Migration
  required:** `20261218040139_copilot_voice_transcripts.sql`.

#### 17 December 2026

- **A requirement is saved while the bot is paused.** When a buyer states
  what they want while an agent has the chat, such as "only property with
  rental income, commercial and semi commercial", it is added to their
  requirement and matching straight away, without a bot reply. A plot or
  built-up size in it is saved too.
- **A rental income question about a vacant plot is answered.** Asked for
  the rental income of a plot for sale that records none, the bot now says
  it is vacant and earns no rent, instead of handing the question to a
  person. Land parcels, farmland and buildings are not answered this way.
- **Find listings with nobody linked.** Inventory has a "No owner/agent
  contact" filter on web and in the mobile Filters sheet. It lists every
  listing whose owner or agent contact is empty, including one marked Direct
  by default, and works together with search and the other filters.
- **The bot answers what it missed while paused.** When the bot comes back
  on in a WhatsApp chat, because an agent switched it on or the four-hour
  pause after an agent's reply ran out, it answers the customer's messages
  that came in meanwhile and that nobody answered (the latest three, within
  WhatsApp's 24-hour window).
- **Owners can see how their listing is being worked.** An owner who listed
  directly with an agency now sees a Buyer activity card on each property in
  Portfolio, on web and in the mobile app: buyers reached, who viewed and for
  how long, who is interested, visits done and booked, and why buyers passed,
  in broad categories such as Price or Location. Each buyer appears only as a
  masked name and the last 3 digits of their number; no message, note or
  budget is ever shown, and agent-referred listings are left out. Agencies
  can turn it off under Settings. **Migration required:**
  `20261217054651_owner_buyer_activity.sql` and
  `20261217061208_owner_buyer_activity_full_totals.sql`.

#### 16 December 2026

- **A draft card can be confirmed for a day.** A WhatsApp property draft
  still treats the next message as its own for one hour only, but Confirm or
  Cancel on its card now works for 24 hours. A tap after that is told the
  draft is no longer open instead of getting no reply, and a new listing sent
  after the hour replaces the idle draft.
- **Logos stay out of a deck's photos.** A `.pptx` or `.docx` brochure's logo
  no longer joins the listing gallery: a picture that is mostly one flat
  colour, is not a line drawing, and sits on the cover or repeats through the
  file is left out.
- **PowerPoint brochures open a listing.** A `.pptx` (or `.docx`) brochure
  forwarded to the ConvoReal WhatsApp number was read correctly and then
  refused by document storage, so the reply was "Failed to parse listing".
  Storage now takes PowerPoint files, and the pictures on the slides join the
  draft the way a PDF brochure's do: photographs in the gallery, line drawings
  as floor plans. **Migration required:**
  `20261216072330_property_documents_allow_powerpoint.sql`.

#### 12 December 2026

- **A contact's journey, on the contact.** A contact's record on mobile now
  has a Journey section under Interested properties: each property the contact
  is on the journey for, its stage, and buttons to move it to another stage,
  drop it with a reason (or reactivate it) and add notes. An interested
  property that is not on the journey yet has an Add button. Web carries the same
  journey as a Journey tab on the contact. Changes made here are the same ones
  the Journey screen makes.
- **Connected apps on mobile.** More → Connected apps shows the connector URL
  to paste into Claude or another AI app, lists the apps connected to the
  workspace with when each was connected and last used, and disconnects one.
  It uses the same routes as Settings → API keys on web, so it is for owners
  and admins: the row is hidden from the More menu and the favourites bar for
  everyone else.
- **Progress notes for big photo batches on WhatsApp.** When you forward a
  large set of photos into a listing draft, the bot now says how far it has got
  after every tenth photo, for example "20 of 47 photos uploaded". The draft
  card still comes once at the end with the final count.

#### 11 December 2026

- **Choose what a broadcast matches on.** The recipient picker for a property
  broadcast, on web and mobile, now shows the match criteria as pills: Type,
  Area, Budget, Size and BHK. Unselect one to ignore it, so a listing where
  only the area matters can go to every buyer looking in that area whatever
  their budget. **Add buyers from other listings** selects every buyer
  suggested for up to 10 other listings in one step, and mobile gains
  **Select all** on the suggested buyers.
- **Connect ConvoReal to Claude without a key.** An owner or admin can add
  ConvoReal as a custom connector in Claude by pasting
  `https://www.convoreal.com/api/mcp`, signing in, and choosing what the app
  may do. It gets the same sixteen tools as the local MCP server (inventory,
  contacts, both directions of matching, Match Radar, deals, agenda, Portfolio)
  and can add contacts, notes and to-dos only if that was left switched on. It
  cannot send WhatsApp messages, touch billing or members, or delete anything.
  Connected apps are listed under **Settings → API keys**, where any of them
  can be disconnected; a connection also stops working when the member who
  approved it is no longer an owner or admin. Agency plan, as for API keys.
  **Migration required:** `20261211064744_oauth_connector.sql`.

#### 10 December 2026

- **Invite any consultant contact to ConvoReal.** A contact's record now has a
  **ConvoReal Invite** action on web and mobile that sends them a link to their
  own ConvoReal login from your personal WhatsApp, using one of your invite
  seats. It used to be offered only to contacts classified as Agent, inside
  Portfolio Invite; a consultant saved as Others, Developer, Buyer or Owner can
  now be invited too. It is disabled when their number already has a login, and
  it never adds them to your own workspace.
- **Faster photo batches on WhatsApp.** Photos forwarded into a listing draft
  used to be saved one after another, so a batch of 47 took about six minutes.
  They now upload six at a time and keep the order you sent them in. A
  correction, video or Confirm sent after the photos still waits for them, so
  nothing is left out of the listing. That wait holds across server instances, and
  a worker restarting mid-batch finishes the photos it has already picked up.

- **Share a project from a contact's record.** The share sheet on a contact
  (mobile) and the share dialog on a contact (web) now offer "A project" next to
  Whole showcase and Hand-picked. Pick one of your projects, read the message,
  and send it from the business number or your own WhatsApp; the share shows
  under the project's Shared with list with the contact's opens. It is offered
  for Clients only, since the public project page has no co-broker view.

- **A project share has its own WhatsApp template.** Sharing a project from the
  business number with a contact who has not messaged in the last 24 hours used
  to borrow the listings update template, whose wording is about a selection of
  properties. There is now a `property_project_share` template (Marketing, in
  every supported language): it names the project with its location, available
  listings, price range and configurations, and its button opens the contact's
  own tracked project page. Submit it once from Settings → Templates; until
  Meta approves it the share keeps using the listings update template.

#### 9 December 2026

- **A forwarded listing always ends with its draft card.** If the WhatsApp
  worker restarted in the seconds between the last photo being saved and the
  draft card going out, the card was lost and the chat stayed on "Analyzing
  listing details… Please wait." The card is now recorded as due before the
  bot waits, and the worker sends any card left behind within about a minute
  and a half. **Migration required:**
  `20261209140000_property_draft_preview_dues.sql`.

- **Share a project with saved contacts, and see who opened it.** Share on a
  project now lets you pick saved contacts and send from the business number
  or from your own WhatsApp, on the phone and on web. Each contact gets their
  own link, and the share screen lists who it went to, who opened the project
  page and how many listings they viewed. From the business number, a contact
  who has not messaged in the last 24 hours gets the approved listings update
  template. **Migration required:** `20261209100000_project_shares.sql`.

#### 8 December 2026

- **Several RERA numbers on one project.** A project's form, on web and on the
  phone, now takes a list of RERA numbers, each with what it covers (Phase 1,
  Towers A–D). Find details online offers every number it finds as its own
  unverified suggestion. A project saved with one number keeps it as the first
  entry. Requires migration `20261208043000_project_rera_registrations.sql`.
- **Share a whole project with its listings.** The project screen on the phone
  has a Share button, and each project card on web has Share. It sends the
  project's details, RERA numbers, highlights, its published available
  listings with prices, and a link to the project's public page.
- **Headings on the mobile project screen.** Project details sit under About
  this project with Overview and RERA headings, and the listings are headed
  Listings in this project with their count.

#### 7 December 2026

- **Projects on the mobile app.** The Properties screen has a new Projects
  button (also under More → Projects & units). It lists every project with its
  location, builder, starting price and rate, BHK range and how many units are
  sold, and a project opens its units in tower and floor order; tap a unit to
  open the listing. Creating a project is still done in the web app under
  Inventory → Projects.
- **Add a listing to a project from the phone.** A listing's More menu now has
  Add to project (Change project once it has one). Pick the project and the
  listing joins it; Remove from project takes it back out.
- **Edit a project from the phone.** A project's screen has an Edit button:
  change its name, builder, RERA number, units, towers, land area, possession
  date, clubhouse, amenities and highlights, or run Find details online again
  to fill what is still empty. Photos and the brochure are still added on web.
- **Create a project from a listing, with details found online.** Add to
  project now offers New project from this listing: the form starts with the
  listing's project name and location, and Find details online searches the web
  for the builder, total units, towers, floors, land area, possession date,
  clubhouse, amenities and highlights and fills the empty fields for you to
  check. A RERA number found online is shown as unverified and only used when
  you tap Use. The web project form has the same button and fields. Project
  photos are still uploaded, not fetched. **Migration required:**
  `20261207100500_project_detail_fields.sql`.

#### 4 December 2026

- **One draft card, after everything you sent is in.** Sending the Engine a
  batch of photos followed by the price or a video used to produce a "Photos
  added" card that still showed the price as missing, then a second card a few
  seconds later. The draft card now waits until every message already sent for
  the listing has been processed, so one card arrives at the end with the final
  photo count and all the details.

#### 3 December 2026

- **Rescue Stuck Conversations (optional).** A new switch under Settings →
  WhatsApp bot, off by default. When a lead repeats a message the bot already
  replied to, gets the same bot reply twice, says nobody is answering, or is
  still writing ten minutes after being promised a person, AI reads the recent
  thread with the listing facts and the lead's booked visits, judges how urgent
  it is, and either answers from those facts or tells the lead the agent has
  been alerted. An urgent thread (lead on the way or waiting, a visit today, an
  upset lead, money or paperwork) alerts the assigned agent in the app and on
  their WhatsApp and marks the conversation pending. It stays out of threads a
  person is already answering, runs at most once per conversation every 30
  minutes, and costs 5 credits per rescue, refunded when it produces nothing.
  Web setting only for now; the mobile app has no bot settings screen yet.
  **Migration required:** `20261203120000_stuck_thread_rescue.sql`.
- **The bot no longer answers "I'm coming for a visit" with an empty
  schedule.** Any lead message containing "visit", "schedule" or "booking"
  used to be read as a question about their appointments, so a lead who wrote
  "I am coming to site visit in another 1hr" was told they had no upcoming
  visits. A lead announcing a visit is now handled as one: an arrival stated
  as "in 1 hr" or "in 30 mins" books the site visit for the property they
  quoted or were last sent and tells the assigned agent they are coming; a
  lead who is on the way or already at the site with nothing booked is
  acknowledged and the agent is alerted in the app and on WhatsApp; and a
  repeat announcement confirms the visit already on the calendar instead of
  booking a second one. The schedule read-back now answers only a real
  question about the lead's own visits ("when is my visit", "my
  appointments").

#### 28 November 2026

- **Inventory opens faster.** The listing list no longer waits for the
  shared-inventory sync: web and mobile run it beside the list and reload
  only when it brought a new listing in. The list and map fetch the columns
  a card shows instead of every column, and anything opened from a row
  (view, edit, flyer, share, portals, promote) loads the whole listing
  first. Match counts on the web cards are worked out on the server, so the
  browser no longer downloads every buyer to count them, and the summary
  tiles, Needs attention and tab counts arrive in one call instead of three.
  The form, the map and the dialogs load after the list rather than with
  it. **Migration required:** `20261128043149_inventory_overview.sql`.

- **Calendar opens faster.** The calendar no longer reads every appointment
  and to-do an account ever created each time it opens. The Month, Week and
  Team views read the months around the one shown, the Agenda reads everything
  from today on and past events a page at a time (Load earlier events), and
  the Done to-dos group loads a page at a time with its full count. Coming
  back to the calendar shows the last result at once and refreshes behind it
  instead of a blank grid, and a calendar that remembers your view no longer
  waits on deal dates to draw. Every list is read to its end in pages, so the
  API's row cap can no longer cut a long calendar short. Web and mobile read
  the same named columns (CAL-025).

- **Contacts, Inventory and Calendar open from the last copy on web.** The
  lists you have already loaded are kept in the browser and shown at once on
  the next visit or reload, then refreshed in the background, as the mobile
  app already does. The copy is kept per signed-in user, is deleted when you
  sign out or your session ends, and is dropped after a day or a new release.
  Sidebar pages also start loading as soon as you point at, focus or touch
  their link.

- **Contacts list loads in one request.** The web Contacts list and the
  mobile Contacts tab used to make up to five requests one after another
  before showing a page (the team's phone numbers, the contacts on those
  numbers, the page itself, the tab counts, then the page's tags). The page,
  its count and its tags now arrive together, and the tab counts load beside
  the list instead of after it and are not recounted on every page turn or
  filter change. The tag filter is applied in the database, so a tag held by
  hundreds of contacts no longer travels as a list of ids. The mobile list
  now hides the team's own numbers by the same rule as its tab counts. On
  web, the contact form, contact view and import dialogs load separately
  from the list. **Migration required:**
  `20261128040725_contacts_listable.sql` (adds the functions
  `contacts_listable` and `contacts_listable_tagged`; nothing existing
  changes).

- **Overdue tasks say so in the morning schedule.** A task that was due
  before today shows its due date and how many days overdue it is, and an
  overdue "New Buyer Requirements" or "New Website Inquiry" task is no longer
  called new, in the WhatsApp message and the PDF.

- **Morning schedule on WhatsApp: links and a cleaner layout.** Each item in
  the morning digest and the "today" reply now carries a link that opens the
  record in the mobile app (or on the web): the buyer's contact, labelled
  Requirements, on a buyer-requirements task, and the listing on any task or
  appointment linked to a property. A linked property sits on its own line
  with its code instead of running on inside the task title, and the line
  under the date says how many tasks are high priority.

- **Faster API responses: the session is verified without a round trip.**
  Every dashboard request used to ask Supabase Auth who was calling twice,
  once in the proxy and once in the route. Both now verify the access token
  against the project's signing keys, which are cached in memory, so neither
  makes a network call for a live session. Membership, role, read-only and
  archived-account checks still read the database on every request. A session
  revoked in Supabase Auth (sign-out on another device, a password change)
  now stays usable until its access token expires, up to an hour by default;
  platform-admin, Portfolio owner and Portfolio buyer routes still ask
  Supabase Auth on every request. Requires asymmetric JWT signing keys on the
  Supabase project; a project still on the legacy shared secret keeps the old
  behaviour automatically (ACC-012).

- **Contacts counts no longer slow down as the contact list grows.** The
  database rule that decides which contacts a member may read checked their
  membership once for every contact; it now checks once per query. Counting
  one account's 864 contacts went from about 35 ms to under 2 ms, and every
  member sees exactly the contacts they saw before (ACC-013).
  **Migration required:** `20261128043424_contacts_select_member_initplan.sql`.

#### 27 November 2026

- **Do not contact.** Mark a contact Do not contact from the contact form on
  web or the contact screen on mobile, with an optional reason. Nothing is
  then sent to them: no WhatsApp message (the inbox composer is replaced by a
  notice, so not even a manual reply), no bot or flow reply to what they
  write, no digest, reminder, alert, broadcast, greeting, invoice or voice
  call. Their messages still arrive in the inbox, they still match
  properties, and they can still be assigned as a listing's owner; the
  owner/agent picker labels them. Every change leaves a note on the contact.
  **Migration required:** `20261127012430_contact_do_not_contact.sql`, then
  `20261127021215_broadcast_audience_do_not_contact.sql`.

#### 24 November 2026

- **Connect a calendar event to a deal, and put several people on a deal.**
  An event's panel, on web and mobile, now has Connect to a deal: pick a deal
  that already shares the event's property or contacts, search for any other,
  or create a new deal from the event, which opens the deal form with the
  event's contacts and property filled in. The deal form takes more than one
  contact, each marked Buyer, Seller or Agent; the first is the primary
  contact and all of them appear under the deal's Stakeholders.
  **Migration required:** `20261124101500_appointments_deal_link.sql`.

- **The WhatsApp bot no longer books a visit the lead did not ask for.** A lead
  who says what they are looking for, or who makes the visit depend on
  availability ("if you have a unit in that tower…"), is no longer answered with
  a booked site visit; the message goes on to requirement capture and the
  agent. "Tomorrow morning" is no longer turned into 10:00 am: the bot asks what
  time suits and books from the answer. And a reply to the bot's "I've noted
  your request" message that names a time or asks to move the visit now updates
  that appointment, tells the agent and answers the lead, instead of going
  unanswered.
- **Message a deal's contact for its stage.** Every deal card on the Deals
  board, on web and mobile, has a Message action that drafts the next step for
  the stage the deal is in: at Enquiry → Shortlist it asks whether to arrange a
  site visit, at Shortlisted → Visit it asks for a day and time, and later
  stages cover the owner's meeting, the offer, due diligence, the agreement
  date, the brokerage, a thank-you once closed and a re-engagement note when
  lost. Edit the draft, then open it in the contact's inbox thread or in
  WhatsApp.

#### 21 November 2026

- **Open a property from Showcase Pulse.** Each listing in the viewed listings
  panel, on web and mobile, has an Open property action that takes you to that
  property's details. Tapping the card still shows who viewed it.

- **Sort viewed listings by most visitors.** The viewed listings panel in
  Showcase Pulse, on web and mobile, gains a Most visitors sort next to most
  views, fewest views, latest viewed and earliest viewed, so a listing many
  different people opened ranks above one a few people reopened. **Migration
  required:** `20261121091841_pulse_viewed_properties_visitor_sort.sql`.

#### 18 November 2026

- **Show stated requirements only.** A new filter on the Requirements screen,
  on web and mobile, keeps only the cards that carry a requirement in words
  (what the client told you or what you wrote) and hides the ones built from
  extracted preferences alone. Share all follows it, so you can send just the
  stated ones.

- **Share every requirement at once, and a tighter message.** The
  Requirements screen on web and mobile has a Share all button that puts every
  requirement currently shown into one message; untick any you want to leave
  out before you send, copy or pass the buyer briefs to an agent in ConvoReal.
  The message no longer repeats itself: each location and project appears
  once, nothing the requirement text already says is listed again, and a
  second budget line is dropped when the text states one. The agent picker for
  an in-app share now lists only your saved agents who have a ConvoReal
  account, and tapping a client's name on a requirement opens their contact
  details. With two or more requirements in a masked share, **Merge
  duplicates with AI** folds requirements that ask for the same thing into
  one entry ("3 clients · 3 BHK in Meridian Park"); the AI is never shown a
  client's name, number, tags or notes, and the message stays editable
  before you send it. **Migration required:**
  `20261118052349_find_agent_profile_accounts_batch.sql`.

#### 17 November 2026

- **An agent's guest is held until the agent approves.** When someone opens
  a showcase link you shared with a contact classified as Agent and enquires,
  on the showcase form or through its WhatsApp button, you are notified at
  once that the agent's guest asked about the listing, with the name and
  number masked, and the guest stays out of your contacts. The agent gets
  Approve and Decline on WhatsApp. Approve files the guest as your lead with
  the agent as referrer; Decline, or two hours without an answer, points the
  guest back to the agent. A link forwarded by a buyer or owner has no
  approval step: the enquiry is filed with that contact as referrer and you
  are told whose guest it was. Settings → Notifications gains "Guest of a
  shared link enquires" on web and mobile. **Migration required:**
  `20261117043000_referred_enquiries.sql` (one new table).

#### 16 November 2026

- **Facing, tower and floor range are structured requirement fields.** A
  buyer who writes "East facing in tower 10, 8th to 28th floor" now has those
  saved as fields of their own, read from the requirement text at no AI cost.
  Matching compares them with the listing's facing, tower and floor: a fit
  ranks the listing higher, a difference ranks it lower, and a listing that
  does not record them is unaffected. The requirement summary and the match
  chips show them on web and mobile. **Migration required:**
  `20261116044500_contact_unit_preferences.sql` (four nullable columns on
  `contacts`).
- **A no-match "Update my preferences" reply no longer offers the lead their
  own enquiry back.** A lead on a live 3 BHK was told nothing fits "3 BHK at
  3 BHK Flat in …", shown that same flat as the one listing in its locality,
  and asked what to try next twice. The reply now says nothing else live fits
  beyond the listing they hold, the locality line skips that listing and
  everything already sent, the BHK is stated once, only the menu asks the
  question, the full form leads that menu, and the form's message mentions
  expected ROI only for an investment or commercial brief.
- **A typed requirement whose floor range says "above" is filed as a
  requirement.** "I need 1851 sft in Prestige meridian, East facing in tower
  10 above 8th to 28 floor" was read as pointing at the flat already shared,
  answered "It faces East." and never saved. "Above" before a figure is now a
  bound, not a pointer, so the brief reaches the qualification ladder.

#### 15 November 2026

- **Approving a lead with no linked listing asks which listing first.** A
  portal lead whose enquiry matched nothing in inventory used to be approved
  silently with nothing sent. Approve now asks which listing they enquired
  about, on web and mobile, quoting what the enquiry named; picking one links
  it and sends its details in the same step, and approving without one is
  still a tap away.

#### 16 November 2026

- **Saving a listing no longer silently overwrites someone else's edit.** The
  web property form and the mobile Edit property screen tell the server which
  version of the listing they opened; if its price, status, photos or other
  edited fields changed in the meantime, the save is held back with an
  explanation and a **Save anyway** choice. Background updates such as catalog
  sync and video status do not count as a change (PRP-062).

#### 14 November 2026

- **The mobile app waits on the database less.** Edit property opens from
  the listing already on screen instead of a full-screen loader, the contact
  picker keeps the previous results visible while the next search runs, and
  the inbox reads delivery ticks for a screenful of conversations in one call
  (`conversation_last_message_statuses`) instead of one request per row.
  **Migration required:** `20261114153000_conversation_last_message_statuses.sql`.

#### 13 November 2026

- **Property messages now say who is writing.** The share follow-up ("Did it
  match what you are looking for?"), the buyer match digest and real-time
  alerts, and every listing-share template sent from a share or Match Radar
  introduce the sender as "<agent> from <firm>" — the agent who shared, else
  the contact's assigned agent, else the account owner — instead of an
  unsigned message from an unknown number. The share follow-up template
  gains a `{{2}}` for this: Settings → WhatsApp templates offers the new
  wording as an update, and until an account adopts it and Meta re-approves
  it, sends keep matching the one-parameter body that is approved.

#### 12 November 2026

- **Listing videos play on the Showcase again.** A walkthrough attached to a
  listing, whether sent on WhatsApp, uploaded on web or mobile, or generated,
  was saved but never shown: the Showcase gallery plays a video only once it
  is marked ready, and the public listing payload left that flag out. The
  flag now travels with the video, so the gallery's last slide plays the
  stored file, or the unlisted YouTube copy when there is one.
- **The WhatsApp intake bot says why a video was refused.** A walkthrough is
  checked against the plan's limit (16 MB on Starter, 100 MB on paid plans)
  before upload, and a refusal names the file's size and that limit instead
  of a fixed "under 16MB". A video too large for a fresh listing no longer
  fails the whole listing; the draft is created and the card says the video
  was dropped.

#### 11 November 2026

- **Portfolio now shows owners what their properties are worth.** The
  Portfolio home on web and mobile carries a portfolio value, and each
  property shows where its figure comes from: the owner's own value, which
  only they can see and can set or clear, the guidance value on file, and a
  market range. The market range appears only when at least five comparable
  listings in the locality have a price and an area, and is labelled as
  asking prices; until then the screen says there is no range rather than
  showing a guess. A sold property leaves the total and a let one stays.
  **Migration required:** `20261111124700_portfolio_value.sql`.
- **Bangalore and Bengaluru are one city in market stats.** Listings typed
  with the older name were counted as a different city from the rest, which
  split the comparables in every locality. The stats job, the market range
  and the account's own medians now fold renamed cities into one.
  **Migration required:**
  `20261111124701_account_locality_medians_city_alias.sql`.
- **A Portfolio sign-in link can name the partner it came from.**
  `/den/login?ref=<partner>` records the partner on the owner's Portfolio
  identity when it is first created, so sign-ups from a partner can be
  counted.

- **A rental that closes now reads Rented, not Sold.** The edit form on web
  and mobile offered only Sold for a For Rent listing, and its card, its
  showcase badge and the WhatsApp update to interested contacts all said the
  flat had been sold. A For Rent listing now shows Rented and a Built to Suit
  listing Leased, the closing-price field asks for the final rent per month,
  and buyers are told the property has been rented out. The stored status is
  unchanged, so filters, deal sync and market stats behave as before.

#### 10 November 2026

- **A property owner who asks who they are talking to is now told.** An
  owner replied to an update with "Can I know your details please" and was
  answered as a buyer whose property could not be identified; asked again
  whether "the team" was a developer, a channel partner or a representative,
  the bot answered without naming anyone. The buyer property-interest step
  no longer runs for an owner writing about their own listings, and the
  owner reply now states the brokerage's name, the assigned agent's name and
  WhatsApp number, and the owner's listings.
- **An owner's "call me after 10" is now a to-do, not just a promise.** The
  bot confirmed the call and told nobody. A call request from an owner now
  files a high-priority to-do for the assigned agent, due at the time the
  owner named, and alerts that agent on WhatsApp before the reply goes out;
  the reply only confirms a call when one was logged.

#### 9 November 2026

- **The Find my property bubble no longer sits on the Enquire button.**
  On a phone the new listing footer and the floating assistant launcher
  shared the bottom edge, and the launcher covered Enquire. The launcher
  now steps aside while a listing is open (an open chat stays put) and
  returns when the panel closes.

- **The keyboard no longer hides, or fights, the field you tapped on mobile.**
  On a Samsung Fold, tapping Description on Edit property opened the keyboard
  over the field, then the keyboard closed and reopened on its own two or
  three times before settling, still covering what was being typed. The
  screen asked React Native to shrink itself by the keyboard's height, a mode
  that under SDK 57 edge-to-edge never allowed for the navigation header and
  re-laid the form out on every change. Edit property and the contact screen
  now pad for the keyboard under the header, as the chat screen already did,
  and scroll the focused field to sit just above it whenever the keyboard
  opens or grows.
- **Share Portal outside the 24-hour window now sends a portal invite, not
  an inventory digest.** The closed-window path borrowed the
  `property_selection_update` template, so a contact got "I've selected
  these properties based on what you're looking for" followed by 116
  residential, 111 commercial and 19 land options cut off mid-title, with no
  mention of the portal and the link hidden in a button neither chat bubble
  showed. Two Marketing templates, `property_portal_invite` and
  `property_portal_agent_invite`, now carry the same wording as the free-text
  invite — who is writing, what the portal opens on, and filter, shortlist
  and enquire from the portal (or agent view and your own share link for a
  co-broker) — with the attributed link in an "Open the portal" button, in
  every product language behind the usual translation review. Submit them
  from Settings → Templates. Until they are approved the old template still
  goes out, but its body names what the portal holds and points at the
  button instead of listing properties. A subdomain tenant's link now keeps
  its account ref through the button. Sent template bubbles on web and mobile
  show the template's buttons under the body, so the agent can see the link
  went out.

- **One place to see what showcase visitors asked for.** Showcase Pulse
  gains an Enquiries & requests view on web and mobile: every enquiry,
  exact-location and document request, fit rating with its miss reasons,
  shortlist, WhatsApp tap and check-in sent, newest first, with 30-day
  counts per kind that filter the list and a follow-up flag on what
  deserves a call today. Until now a form enquiry went to the Inbox, Today
  and a to-do, a location or document request to the approval panels, a
  rating nowhere, and a shortlist or WhatsApp tap nowhere at all. The
  activity feed also shows shortlists and WhatsApp taps, and the view
  check-in cron now reports how many qualifying views it held back and
  why (quiet hours, visitor still browsing, conversation busy, template
  awaiting approval), which its log never said. **Migration required:**
  `20261109101500_pulse_enquiries.sql`.

- **Shortlists and WhatsApp taps on the showcase reach the agent.** A
  visitor's shortlist lived only in their browser and a WhatsApp tap went
  only to the Meta Pixel, so neither ever showed in Pulse. Both are now
  recorded as showcase events, and for a visitor the showcase already
  knows each one is filed as an enquiry on the listing, where Today, the
  contact's enquiries and the journey already look. The shortlist bar can
  send the whole shortlist to the agency on WhatsApp as one message with
  every property code, and an approved exact-location request, the most
  common thing visitors actually asked for, is recorded as an enquiry on
  its listing. **Migrations required:**
  `20261109093000_showcase_event_types.sql` (drops and recreates the
  event type constraint, so apply it by hand) and
  `20261109093001_location_request_enquiry.sql`.

- **A showcase visitor can enquire without scrolling to the bottom of the
  listing.** The listing panel now keeps WhatsApp, Exact location and
  Enquire in a footer that stays on screen, and the "You may also like"
  strip sits below the enquiry form instead of above it, where it pulled
  visitors into the next listing before they reached the form. A visitor
  the showcase already knows enquires, or requests the exact location,
  with one tap and no form. An anonymous visitor is asked for a WhatsApp
  number at the two moments it is worth asking: when they open a second
  listing in one visit, and when they rate a listing 7 or higher; either
  answer reaches the Inbox, Today and the agent's to-dos as a Website
  Inquiry that says which moment produced it. On one brokerage's showcase
  121 sessions in the last 30 days produced two form enquiries.
- **Greetings and broadcasts go out in seconds, and the card says how far
  they got.** A Diwali greeting to 18 contacts took 28 minutes: the send
  route started the dispatch without anything keeping it alive, so it froze
  with the function and held the lease the sweep needed. It now runs through
  `after()` in chunks of 20 for up to four minutes, with the five-minute sweep
  still picking up anything left. A sent greeting reads Sending 3 of 18 until
  its broadcast finishes, then Sent or the failure count, on web and mobile,
  and Send again warns while the first send is still going out.

#### 8 November 2026

- **A closed lead who enquires again is a lead again.** A buyer who had
  closed their search from WhatsApp and later enquired on 99acres got the
  welcome template with its "Show Properties" button, and then silence: the
  lead webhook never read the closed state, while the reply to the button
  was refused for it. The webhook now revives the contact before any
  greeting goes out, notes which portal they came back on, and points the
  enquiry at the listing they asked about (or clears it when it matched
  nothing) instead of the one they had dropped. Only a close in the lead's
  own words is undone this way; a contact an agent took off automated
  sending stays that way, with the enquiry recorded and no greeting sent. A send the dispatcher
  refuses on policy inside the inbound chain now ends that chain with a
  warning instead of failing the webhook into retries. **Migration
  required:** `20261108073500_contact_notes_system_author.sql` lets a note
  the Engine writes on the lead's own action (the close, START ALERTS, the
  drop-off reason, this revival) land without an author; every such note
  had been failing a NOT NULL check since the column was created.
- **Broadcasting a listing starts with the buyers it suits.** The mobile
  broadcast picker opened on "Recently contacted", while the listing's 20
  ranked buyers sat one scroll below on the same screen. It now opens on
  "Suggested for this listing": up to 20 ranked buyers, those who have not
  had the listing first, each with its match score and when it was last
  shared, then the recent contacts. A contact marked "Not a fit" is no
  longer suggested on mobile or in the web share dialog. While the keyboard
  is up the picker hides its explanation, so a short screen shows more than
  two rows.
- **No more black map on Android builds without a Maps key.** The listing
  location and the full map showed a black box with only the Google logo
  when the build carried no `GOOGLE_MAPS_ANDROID_API_KEY`. They now show the
  "Open in Google Maps" fallback. Builds that have the key are unchanged and
  keep receiving updates.
- The mobile property screen no longer says sharing lives on the web; it
  names the two things that still do.

#### 5 November 2026

- **"Update my preferences" now answers with the listing the notice named,
  and ends on a menu instead of a dead end.** A lead whose record held no
  requirement tapped the button under a status notice for a sold 3,933
  sq.ft plot and was told nothing fits, asked "land/plot, apartment, villa
  or commercial?", then offered the same button again as a form. The tap
  is now anchored on the notice's listing (found the way "Close my enquiry"
  finds it), opens by naming it rather than "You're back on our radar", and
  seeds an empty record from it — type, intent, locality, price anchor and
  size band — before ranking. When nothing fits, one tappable menu follows:
  stretch the budget, the nearest fits from elsewhere in the city, a
  different area, a different type, a call back (a to-do and an alert for
  the agent), or the full form. The "Prefer to update everything at once?"
  bubble is gone (CNV-013).

#### 31 October 2026

- **A type-and-size brief now reaches Match Radar and the buyer.**
  "Residential plot 4000 sqft" with no area and no budget scored 55 against
  an exactly fitting plot, under the floor of 60 that Match Radar, buyer
  alerts, the buyer portal, digests and bot shortlists all share, so such a
  buyer never got a card or an alert even though the inventory had two dozen
  fits. An exact size fit now scores 15 instead of 10, which puts a
  type-plus-size brief at the floor on every surface; a near-miss size or a
  type-only brief still stays below it (RDR-003).

#### 30 October 2026

- **A bare plot size is the smallest the buyer will take.** "Residential
  plot 4000 sqft" used to be read as exactly 4,000 sq.ft., so Match Radar
  admitted sites up to about 5,400 sq.ft. and dropped every larger plot.
  The extractor now stores such a size as the floor with no cap, on web, in
  the app and in the WhatsApp qualification thread, and "around 4k sqft"
  is a floor too; site dimensions ("30x40"), a size qualified with
  "exactly", "only" or "up to", and built-up sizes keep the stated figure. A floor-only size reads
  "4,000 sq.ft.+" in the brief title and the structured summary. Existing
  contacts re-extract on their next requirement sync (CTM-016).

#### 27 October 2026

- **The Helper answers "interested buyers for #…" inline, with a Message
  link per contact.** Asking who showed interest in a listing typed as a `#`
  reference ("Get me all interested buyers for the #KHB Plot for sale in
  Suryanagar phase 2 property") used to fall through to the model and come
  back as directions to Match Radar when the picker's selected chip did not
  reach the server. The Helper now reads the typed `#` title (and a typed
  `@` name) itself, lists the contacts in the thread, and puts a Message link
  into each contact's WhatsApp thread beside their name on web and in the
  app, so the agent can act on them from the answer. **Migration required**
  (additive): `20261027110000_copilot_property_interest_thread.sql`
  (CPL-004).

- **Add to my inventory from the map side panel.** On a map-discovery
  showcase, a signed-in agent from another brokerage now sees the listings in
  the current map view listed under the map: the selected area's listings, or
  the pinned ones. Each row has its title, which opens the listing, and the
  "Add to my inventory" icon. Buyers, signed-out visitors and the brokerage's
  own team see the panel unchanged (PRP-053).

- **Add to my inventory in the Deal Floor Quick Picks deck.** A signed-in
  agent swiping through Quick Picks on another brokerage's Deal Floor showcase
  now sees "Add to my inventory" on the current card, under its locality. It
  works like the grid card and the open listing, and adding from any of them
  updates the others (PRP-053).

#### 26 October 2026

- **"Where in Whitefield?" is answered, not saved as a requirement.** A short
  question about where a shared listing is ("Where in Whitefield..?",
  "Where?", "Which part of HSR?") now gets that listing's location. Before
  this, the bot read the place name as the area the buyer wanted to buy in,
  re-saved their requirement and could reply with a "nothing live fits" card.
  A bare area name in reply to the bot's location question still counts as
  the buyer's preferred area (INB-048).
- **Add listings to your inventory straight from the showcase grid.** The
  "Add to my inventory" control now also sits among each listing card's
  actions on another brokerage's showcase, so a signed-in agent can collect
  several listings without opening each one. A card turns into an "In your
  inventory" link once the listing is copied, and so does the open listing's
  control. The showcase checks every listing on the page in one request, so a
  buyer or signed-out visitor still costs a single request (PRP-053).
- **A bot reply already in progress waits once you reply too.** When you
  reply in a chat while the bot is still working out its answer to the
  buyer's last message, the bot now checks the four-hour hold again just
  before sending. Its requirement card, shortlist, next question or "more
  listings" reply is held back. What the buyer said is still saved
  (INB-047).
- **Add a listing from another brokerage's showcase to your own inventory.**
  A signed-in agent who opens a listing on another brokerage's public showcase
  now sees "Add to my inventory" beside Share. One tap copies the listing into
  their inventory the way the Import shared dialog does: unpublished,
  agent-referred, credited to the sharing brokerage and linked to the source
  listing; the control then links to the copy. The showcase checks who is
  signed in through the app's own origin, so the control works on a
  brokerage's subdomain as well as on the shared site, and only ever for the
  app's own showcase origins. Buyers, signed-out visitors, the listing's own
  team and read-only members see nothing. A confidential (teaser) listing
  cannot be imported this way, and a location-guarded listing is copied with
  its locality only, never its exact address or map pin (PRP-053).
- **A buyer's written brief is filed as a requirement, not answered as a
  rejection.** A message laid out as a brief, under a "requirement" heading or
  as a list naming a type, budget or size, now always goes to the
  qualification ladder. Before this, a brief containing "Not interested in
  investment" and "this all property purchase" got the "what didn't fit?"
  menu, and the shared listing was recorded as rejected. "Not interested in"
  a purpose (investment, renting) is no longer read as a rejection. A brief
  with "COMMERCIAL:" and "RESIDENTIAL:" sections is saved as two
  requirements, each with its own budget. While an agent is handling a
  thread, a listing the bot links in passing no longer replaces the listing
  the agent is discussing, so the buyer's questions are answered about the
  right property (INB-045).

#### 25 October 2026

- **An owner is no longer asked why they rejected their own listing, and a
  merged duplicate stops collecting messages.** A send addressed to a contact
  that was merged away on the same number now goes to the surviving contact's
  thread, so a share and its "Did it match?" follow-up land in the one
  conversation the person replies from. A "Not interested" tap on that follow-up names the shared
  listing, and a "Not interested" never names, records or asks about a listing
  the contact owns (INB-022, INB-040). Merging two records with different
  WhatsApp numbers now asks the agent to confirm both numbers belong to the
  same person, on web and mobile (CTM-001). **Migration required:**
  `20261025165201_consolidate_legacy_merged_conversations.sql` folds the
  threads of contacts merged before 19 September into the surviving contact.
- **Sync your ConvoReal calendar straight into Google Calendar.** The
  calendar's Sync button on web, and the share icon on mobile, now offer
  Connect Google Calendar. ConvoReal adds its own "ConvoReal" calendar to your
  Google account and keeps your appointments and dated open to-dos up to date
  every 15 minutes, including changes, cancellations and completed to-dos. It
  can only see and change that one calendar (CAL-015). **Migration required:**
  `20261025131500_google_calendar_sync.sql`. Operators enable the Google
  Calendar API and add the callback URL in Google Cloud; see
  `docs/google-calendar-sync-setup.md`.

- **Subscribe to your ConvoReal calendar from Google, Apple or Outlook.** The
  calendar has a Subscribe button on web and a share icon on mobile that
  creates a private iCalendar link. Your own appointments and dated open
  to-dos appear in your calendar app and refresh about hourly; resetting the
  link stops the old one at once (CAL-014). **Migration required:**
  `20261025090000_calendar_feed_tokens.sql`.

#### 24 October 2026

- **The Journey tab now lists the leads who said yes.** A lead who tapped
  👍 Interested on a bot listing card, ⭐ Shortlist, or Book a visit / Call
  me back on a showcase check-in was filed on `listing_feedback` and
  `property_likes`, pinged the agent once, and appeared nowhere as a list:
  the Journey's Captured tray showed the bot's share with no sign the lead
  answered, and the Helper's "who showed interest in …" never read the
  Interested taps at all. Every such yes, a typed or portal enquiry about a
  listing included, now stamps the contact×property journey item (Interested
  outranks Shortlisted; a yes never creates a pair, a pair captured later
  carries the yes from the start, and a later "None of these fit", "Not for
  me" or "Close my enquiry" clears it), the Captured tray lists
  those items first with a "Said interested" or "Shortlisted" badge on web
  and mobile, the item carries the badge, each journey's overview row shows
  an "N interested" chip, and the Helper counts the Interested answers as
  "Said interested" and answers "who tapped interested on Adithi's plot".
  JRN-026, CPL-004. **Migration required:** `20261024163000_journey_lead_interest.sql`,
  `20261024163200_copilot_property_interest_said_interested.sql` (the Helper's
  new `copilot_property_interest_v2`) and
  `20261024163300_journey_lead_interest_only_hidden.sql` (all additive), and
  `20261024163100_journey_lead_interest_signals.sql` (gives `journey_items` an
  updated_at trigger that ignores stamp-only updates and an insert trigger that
  seeds the stamp, backfills existing rows from the answers already on file,
  replaces `journey_overview_groups`).
- **A lead discussing their shortlisted plot is no longer pitched a different
  one.** A buyer tapped Interested on a 1,500 sq.ft Suryanagar plot, asked its
  dimensions, and replied "based on the location you've sent, it doesn't seem
  to be a 30-50 plot". The word "plot" made that a requirement, so the
  qualification ladder asked buy-or-rent, read "Ik" as Chikkaballapur (two
  letters inside the name) and, finding nothing there, offered a ₹1.8 Cr
  Chikkaballapur house, twice. A statement disputing the shared listing now
  stands the ladder down and is handed to a person with the agent notified;
  "plot number and block" is a question about the listing; an Interested tap
  pins the thread to that listing; a bare locality reply must name a stem of
  the place, never a substring, and a two-letter acknowledgement is never one;
  and the no-match playback card is not repeated for an unchanged brief
  (CNV-011).
- **A shortlist outside the locality a lead named now says so.** "I'm
  looking near horamavu" was answered with two Koramangala houses as
  "matching residential house options", and the lead replied "Stop alerts".
  The matcher already keeps a reply's listings within a tight radius of the
  named area, but their neighbours were still called matches. The
  qualification shortlist and the post-call matches pack now open with
  "nothing new in Horamavu itself right now, but here are 2 … close by" when no
  listing shown is in the named locality, and the preference-tap reply says
  it searched elsewhere when its tight radius found nothing. A market zone or
  an "any location" placeholder is never named this way. INB-039.
- **The bot no longer answers a rent question about a sale listing with
  the asking price.** A buyer sent a ₹20 Cr commercial building's card
  asked "Rent per month ?" and "Rentals received on bank account?" and was
  told "The asking price is ₹20 Cr." both times, because "rent" sat in the
  price matcher. On a sale or JV listing a rent or lease question is now
  answered from the recorded rental income and yield, or handed to the
  model when none is recorded; deposit, advance and maintenance questions
  are answered from the listing's maintenance or handed over the same way;
  only price, cost and rate questions quote the asking price. "How old is
  the building?" is answered from the year built, "What is the plot
  measurement?" from the dimensions rather than with the listing type, and
  a question about how the rent is paid (bank account, cheque, cash,
  payment terms) is never given a canned reply. And every bot reply about
  one live listing now ends with the listing's showcase link until the
  thread holds one — the photo template that opened this thread carries
  its link only as a button, so the buyer had nowhere to read on.
- **Six more ways a lead's message was misread, found by reading every
  lead thread of the last thirty days.** "Hi ji / Which old building" and
  "if I get a buyer, will I get commission" were not read as questions and
  went unanswered for days; a bare "Call ?" and "Can you arrange a meeting
  with the owner" were not read as asking for a person, so one was answered
  by the model asking for the lead's own number and the other with "take
  your time"; "Location road width" fell to the qualification ladder, which
  replied with a fresh shortlist; "what all are available", asked about a
  sold listing, got that listing's regret; "the plot at Jayanagar 7th block
  50x70" could not be told apart from the other plot in the block; and a
  model reply asking for the lead's contact number went out as an answer.
  Each now reaches the handler it asked for.

#### 23 October 2026

- **Marking a listing Sold now reaches its buyers, and a regret never asks
  for a requirement already on file.** The sold notice went out only on a
  template Meta had filed as Marketing, so five Vijaya Bank Layout plots
  marked Sold notified nobody; outside the 24-hour window it now falls
  back to the approved Utility listing status notice, with its Update my
  preferences and Close my enquiry buttons. And when the bot tells a buyer
  a listing is gone — on a direct enquiry, a shared-listing tap, a photo
  request, a showcase check-in or the "is it sold?" answer — a buyer whose
  type, size, areas and budget are already saved is no longer asked to
  "share your requirements and budget" again: the regret says the
  requirement is on file, plays it back with one-tap corrections, and
  _All correct_ sends the closest live options straight away.

#### 22 October 2026

- **The bot no longer asks when to check back on a listing the buyer
  says is sold.** A typed answer to an enquiry check-in is now read before
  anything is sent. "You said its already sold" closes the buyer's
  enquiry on that listing with an apology and hands over to their other
  enquiries or matches; if inventory still shows it Available, the agent
  gets a high-priority to-do and an alert to confirm it. A typed "close my
  enquiry" does what the button does, "not interested" gets the
  what-didn't-fit question, and a reply the bot cannot read is left for
  the agent with a "needs a reply" alert instead of an automatic answer.
  The radar's Check in button now refuses to send when the listing is no
  longer Available or the team messaged the lead in the last 48 hours.
  Replies no longer quote the buyer's words back or show the internal
  property code, and the English check-in template asks whether the
  listing is still on the buyer's list instead of saying they sent no
  update (accounts that already have the template are offered the new
  wording; other languages keep their current text).

- **New users get the same help on the phone as on the web, and can find
  it.** The owner's setup checklist (connect WhatsApp, add a property,
  add buyers, portal leads) now sits at the top of the mobile inbox until
  every step is done, each open step opening where it is finished; the
  helper's proactive tips (setup gaps, chats about to close, quiet hot
  leads, stalled journeys, new matches, weekly views) appear above the
  mobile helper button under the same one-a-day rule the web uses. The
  public Help Centre, which only the landing page footer linked to, is
  now reachable from the dashboard sidebar, the helper's guides list, the
  mobile More menu and helper sheet, and the sign-in, sign-up, phone
  verification and profile setup pages. Four new guided tours cover the
  questions real users asked the helper: replying in the Inbox, tracking
  a deal on the board, scheduling a site visit (all three run natively in
  the app too) and inviting a teammate. Tour steps, guide titles and
  proactive tips render in Hindi for an agent whose UI language is Hindi,
  on web and mobile; English remains the source and other languages fall
  back to it for now. No migration.

#### 19 October 2026

- **A search-results share link no longer spells out every listing.**
  Sharing "Search results" or a hand-picked set from the Properties tab,
  on web or mobile, used to put each matching property code into the
  link, so a search like "Commer" went out as a sixty-code URL that
  filled the message. The listings are now recorded on the share token
  the link already carried for Showcase Pulse, and the link goes out as
  `?s=<token>`; the showcase opens exactly the same listings as before.
  A token that could not be minted falls back to the spelled-out link
  rather than blocking the share. The mobile sheet also scrolls now: its
  body grew past the sheet's height cap and was clipped, so the message
  and share buttons below a long link could not be reached.
  **Migration required:**
  `supabase/migrations/20261019140000_showcase_share_link_pinned_ids.sql`
  (additive).

#### 18 October 2026

- **A lead who asks for a number to call is given one, once.** "Could you
  share me an appropriate number to discuss over a call" was not read as
  a request for a person, so the bot answered it as a question about each
  of the three listings last sent: one listing got a model reply that
  only promised to "confirm our direct contact number and get back to
  you", the other two got "let me check that with the team", all in one
  message under three titles. Asking for our number, whom to call, or
  whether they can call us now counts as asking for a person, whatever
  listings were sent. The thread gets one reply, which gives the
  account's showcase contact phone when one is set ("Of course — you can
  reach the team on +91 …. I'll also have someone call you shortly.") and
  otherwise the usual callback promise, and the agent is notified either
  way. A model reply that only defers ("I will confirm … and get back to
  you") is now treated as a handover rather than sent as an answer.

#### 16 October 2026

- **A broadcast no longer asks which WhatsApp template to use.** The
  New broadcast screen on web and mobile opened on a list of every
  approved template, including the ones the Engine sends on its own
  (digests, appointment reminders, number-change notices), and asked the
  agent to pick one and map its `{{1}}`, `{{2}}` placeholders by hand.
  Now the agent writes the message and chooses who gets it. ConvoReal
  carries it on one shared `agency_update_notice` template, greets each
  recipient by name, signs it with the agency, and previews exactly what
  the recipient will read. The template is submitted to Meta once per
  account the first time the composer opens; until it is approved, both
  surfaces say why sends are held (WhatsApp still reviewing, Meta's
  rejection reason, or WhatsApp not connected) and unlock the moment it
  is approved. The web wizard is three steps (Message, Audience, Send)
  instead of four.

- **A numbered pick from the inventory list survives a trailing comma.**
  The inventory update asks the buyer to reply with the category and
  numbers, and phone keyboards often leave a comma or semicolon after the
  last number. "Commercial 1,2," was refused by the pick parser and fell
  through to the qualification bot, which read it as a ₹1–2 Cr budget
  and asked about areas instead of sending the two listings. The parser
  now ignores trailing punctuation after the numbers.

#### 15 October 2026

- **The broadcast composer asks again before an off-market listing goes
  out from the business number.** The share dialog's Engine steps
  (template, greeting, catalog card) and the mobile sheet's ConvoReal
  WhatsApp send, to one buyer or many, open on the same question as the
  dialog itself. With the note, a template or product broadcast is
  followed by the availability note as free text for every recipient who
  has written in the last 24 hours, and the results say for whom the
  window was closed and the template went alone; a greeting's details
  message always carries it. The mobile send puts the note in the
  message, which the template fallback outside the window cannot carry.

- **The share dialog asks before an off-market listing goes out by hand.**
  Every bot path already refuses to detail a listing that has left the
  market, but an agent could still share one from the web share dialog or
  the mobile share sheet without a word about its status. Both now open on
  a question for a listing that is Under Contract, Sold, Off Market,
  Archived, Rejected or Pending Review: share it with the availability
  note the buyer would otherwise get from the bot, share it without the
  note, or don't share. The note is shown in full before choosing, the
  choice can be switched while composing, and the composer says that an
  approved template or catalog card cannot carry it. The wording moved to
  `src/lib/inventory/listing-availability.ts`, an import-free module the
  mobile app bundles through `@shared/`.

#### 14 October 2026

- **Nobody is asked why they dropped a listing that had already left the
  market.** A lead told "this transaction will not be proceeding" who then
  tapped "Close my enquiry" was asked, in a second bubble, what made them
  drop the listing, after being told how many other enquiries they had
  open and sold the listing engine ("it sometimes catches a real steal
  deal, reply START ALERTS"). The drop-off question now goes out only for a
  listing that is still live; one the agency ended gets the acknowledgement
  alone. The acknowledgement no longer counts the other enquiries or
  praises the engine: one plain line names START ALERTS for a lead who has
  not granted alerts, and the search-level goodbye does the same. The
  nightly transcript review flags the old pitch as self-praise. INB-009,
  INB-010.

- **Approving a lead whose enquired listing has left the market sends the
  regret, not the listing's details.** The Approve action on a pending-review
  contact sent the listing's photos and price whatever its status, so a lead
  the bot had told "no longer available" at import got the full details of a
  plot under contract a few hours later. Approving now tells them it is not
  available and points them to the showcase — free-form with their showcase
  link inside the 24-hour window, the approved status notice template outside
  it — and says it once: a lead who already holds the reply, or the notice for
  that listing while their window is still closed, is approved with nothing
  sent again. The web contact sheet approves through the same route as the
  mobile app, so both surfaces behave alike and the agent is told which
  happened. CNV-008.
- **No bot path details a listing that has left the market.** A lead who
  tapped "Send more details" on the photos template, picked the listing from
  a shortlist, or asked for its photos was sent the full details, the
  showcase image and a "does this one work for you?" check of a plot under
  contract. Every one of those paths now sends the same regret — status,
  a request for requirements and budget, the showcase link — once per
  thread, a photo request covering a live and a sold listing photographs
  only the live one, and the Browse and Show more lists offer only
  available listings. CNV-009.
- **A listing that has left the market is never volunteered.** The Match
  Radar raised a card for a listing whatever its status and sent its alert
  even once the listing had gone under contract, and the WhatsApp catalog
  sync kept such a listing on the storefront as in stock. A radar event is
  now generated only for a published, available listing, the send refuses
  one that has since left the market (web and mobile show the refusal from
  the shared mapping), and the catalog sync removes the product instead.
  RDR-002, PRP-044.
- **Closing a deal now closes its follow-up tasks, and the counterpart
  hears about it.** The morning task digest kept listing follow-ups for
  transactions that had already fallen through, because a to-do knew its
  contact and property but nothing watched the deal. Database triggers now
  complete every open to-do for a buyer and property when their journey
  branch is dropped, their deal is marked won or lost, or the property is
  marked Sold, Off Market or Archived (every buyer's to-dos, for a
  property), leave an audit note on each, record a `tasks_auto_closed`
  note on the deal timeline, and, for a dropped branch or a closed deal,
  queue one neutral notice per counterpart in `deal_status_notifications`.
  A Sold listing keeps its existing buyer update from the listing status
  sender. The property owner and a contact who closed their enquiry are
  never messaged, and the internal reason stays on the row. A new cron,
  `/api/cron/deal-status-notices`, runs every 15 minutes: it first sweeps
  open to-dos the triggers predate, then sends each notice as free-form
  text inside an open session or, for a buyer whose listing is gone,
  through the approved enquiry status template; a won-deal buyer or a
  buyer-side stakeholder waits up to 48 hours for a session instead. A
  drop and the lost deal it becomes now produce one notice rather than
  two. **Migration required**: `20261014023548_…` (already on production),
  `20261014081351_deal_status_notice_sweep.sql` (additive),
  `20261014093259_deal_status_notifications_updated_at.sql` (additive),
  `20261014123016_deal_status_notice_dedupe_null_property.sql` (additive:
  a counterpart on a deal with no listing is deduplicated too),
  `20261014102450_deal_closed_insert_trigger.sql` (additive: a deal
  created straight into a won or lost stage is handled like one marked
  so later),
  `20261014095244_deal_status_notice_retire_on_change.sql` (additive:
  a deal reopened or corrected, or a journey branch revived, before its
  notice went out retires that notice),
  `20261014082622_deal_closed_trigger_event_type.sql` (hotfix, already
  applied: the trigger's timeline entry used an event type the
  `deal_events` check rejects, which made every won or lost status change
  fail) and, after the merge,
  `20261014120000_deal_status_notice_policies_and_brand.sql`,
  which repoints the queue's policies at the account helpers and signs
  the won notice with the account's own name.

#### 13 October 2026

- **A personal-WhatsApp share from the mobile app is recorded even when
  the app has not loaded the agent's profile.** The share sheet's hand-off
  to WhatsApp waited on a profile held in memory before it would touch the
  share ledger, and a session whose launch-time profile fetch had failed
  kept none for the rest of the session: the listing went out and the app
  said "Not recorded" without making a single request. The ledger is now
  posted first and on its own, the profile is fetched on demand with
  retries, and the timeline note follows once it arrives. JRN-021.
- **A product card sent moments after a catalog sync no longer fails with
  Meta's "product not found".** Meta confirms a catalog item in its product
  list before the WhatsApp product store that messages read has caught up,
  so a send inside that gap came back as "Sent to 0 of 1" with error 131009.
  The product broadcast now reads that refusal as the listing still being
  listed, stops after the first recipient, says so in plain words on web and
  mobile, and restarts the 90-second indexing countdown so the card is not
  offered again at once. PRP-044.
- **Every mobile dialog follows the app's theme.** The last eighteen
  prompts that still used the operating system's alert — the unrecorded
  share notice, deleting the account, clearing done tasks, the to-do
  check-in, choosing a WhatsApp number, the seller-page and portal-expiry
  confirmations, bot rule and calendar errors, a failed undo — now use the
  same glass dialog as the rest of the app, and a lint rule keeps the OS
  alert out.

- **A listing can be kept from co-brokers on the portal.** A new
  **Buyers only** switch beside Confidential listing, in the web and
  mobile editors, withholds the listing from the portal's agent view
  (`mode=view`, the clean view an Agent-classified contact is sent) and
  from that contact opening the plain portal link; a deep link or
  listing page for it opens the grid without it, its link preview shows
  the agency instead, nearby and similar lookups skip it in agent view,
  and sharing it from a contact's record to an Agent contact is refused.
  Buyers, strangers and search engines see it as before. The inventory
  list badges it on both surfaces. PRP-046. **Migration required:**
  `supabase/migrations/20261013041500_showcase_audience.sql` (additive).

- **A milestone tick shows at once.** Ticking or reopening a milestone on
  the closing checklist used to wait for the server and two refetches
  before the circle changed — up to seven seconds on a cold function, with
  nothing on screen to say the tap had landed, so a second tap would undo
  the first. On web and mobile the tick now flips the moment it is tapped,
  the row stays locked until the save settles, and a failed save puts the
  row back and says why; the list is refetched in the background so the
  server's row replaces the local one. The milestone route also runs its
  deal, milestone, rate-limit and actor lookups together instead of one
  after another. Skipping a step that does not apply is unchanged: choose
  **Skipped** from the row's options. TXW-033.
- **Document access approvals no longer present a two-month-old request as
  a live decision, and say what approving will actually send.** The dashboard
  card and the mobile Home widget showed every pending request with the same
  "Your decision" chip, however old, and "Approve & send" on a listing with
  no documents sent the requester a "still being prepared" note without
  saying so. A request older than seven days now reads "Timed out · N days"
  with "Send anyway" and "Dismiss" instead of approve and reject, and sorts
  after fresh ones; every card shows the listing's document count, and a
  listing with none says so, relabels the action "Approve without documents"
  and links to the listing to upload them. One requester is one card: their
  requests for several listings sit together with "Approve all" and "Reject
  all" alongside the per-listing decisions, the actions sit compact at the
  right instead of a full-width bar, the listing title opens the listing, and
  the last fourteen days of decisions sit under a collapsed "Recently
  decided" disclosure with "Link sent", "Approved · follow up" or
  "Rejected". An approval that only sent a "being prepared" note no longer
  counts as a sent link. The stage, the wording and the document count come
  from one shared rule that web and mobile both read, and
  `GET /api/document-requests` now returns the document count and the recent
  decisions. **Migration required:**
  `supabase/migrations/20261010153000_document_request_decided_at.sql` adds
  `property_document_requests.decided_at`, the decision time the list is
  built from, since `updated_at` moves every time the shared link is opened.
- **The Helper now answers "which buyers showed interest in Adithi's
  property?" from the listing's own interest.** Asked that, it used to read
  "Adithi's property" as a locality and reply that no contact was looking for
  property there. A property-interest intent now runs ahead of the
  preference search: the listing is named by `#`, a PROP code, its owner
  ("Adithi's property", "property where Adithi is the owner", `@Adithi`), a
  quoted or described title, or a window alone ("who enquired today"), and
  the answer lists, latest first, who enquired, viewed the showcase, was
  shortlisted, had a site visit, liked it or sits on the journey — each a
  link to the contact card, plus the listing and its audience picker. The
  reverse question works too: "what has Ramesh enquired about?" lists the
  listings with a link to each. "Who viewed", "who shortlisted", "this week"
  and "last 7 days" narrow it. No phone numbers, no model call, never
  cached. **Migration required:** `20261010114941_copilot_property_interest.sql`
  (additive; applied to the project).

#### 9 October 2026

- **A second question after two cards is still answered for both, and a
  correction is read against those cards first.** Replaying shirish's
  7 October thread showed two gaps left after the first fix: "Is this
  available?" counted as the buyer having spoken, so "Can u share the exact
  location?" collapsed to the latest card again; and "No this 40,000 sqft
  one" fitted two of the last six shares, because an earlier Hosur Road plot
  is also 40,000 sq.ft., so it named nothing. A batch now holds until the
  buyer names, numbers, quotes or describes a card, and a description is read
  against the batch before the wider thread. The dev simulator's lead reply
  can now replay a saved contact's real thread: give their phone and the
  message, and it shows the listings resolved and the exact reply, with
  nothing sent and no credits charged.

#### 8 October 2026

- **Showcase check-ins resubmitted as a Utility template.** Meta approved
  `showcase_view_checkin` as Marketing, so outside the 24-hour window the
  check-in reached only contacts who had opted into alerts. The template now
  reads as a follow-up on the listing the brokerage shared, names the
  brokerage and the property, and drops the opt-out footer, under the new name
  `showcase_view_followup`, auto-submitted once per account. A Utility row is
  used ahead of the old one; until it is approved, the old Marketing template
  still serves opted-in contacts.
- **Buyers who linger on a listing get a WhatsApp check-in.** A known contact
  who spends 30 seconds or more on a property in the showcase is asked, half an
  hour after they stop browsing, whether they want to **Book a visit**, get a
  **Call me back**, or say it is **Not for me**. Visit and call-back answers go
  straight to the assigned agent as an alert and a high-priority to-do; "Not
  for me" asks what didn't fit and tunes their matches. At most one check-in per
  contact every three days, never during client quiet hours, and never to
  anyone who opted out of alerts or is already talking to the team. The agent
  alert can be switched off under Settings → Notifications → Showcase.
  **Migration required:** `20261008032901_showcase_view_nudges.sql` and
  `20261008043556_showcase_view_nudge_fair_batches.sql`.
- **Agents hear about hot viewers.** When a known contact spends 2+ minutes on
  one listing, or comes back to it on separate days, their agent gets a "🔥 Hot
  viewer" alert naming the listing and how long they looked, so the call happens
  while the interest is fresh. Once a week per contact and listing, once a day
  per contact, and WhatsApp and push wait out the agent's quiet hours.
  **Migration required:** `20261008034526_showcase_hot_viewer_alerts.sql` and
  `20261008063957_showcase_hot_viewer_dwell_cap.sql`.
- **A location question after two cards is answered for both, and a
  correction for the one it names.** Two cards went to a buyer forty-eight
  seconds apart; "Can u share the exact location?" was answered from the
  second, and the correction "No this 40,000 sqft one" carried a size, read
  as a requirement, and went unanswered. The lead Q&A now answers a question
  that follows two listings shared within five minutes of each other for each
  of them under its title, where the single-listing readers still hand over.
  A message that names one of the recent shares by its area, price, bedrooms
  or a word only its title carries is answered for that listing alone, and
  when it only points, the question asked just before it is the one answered.

- **"Is this available?" is answered about the listing the buyer means.** On
  7 October a buyer asked it under a showcase enquiry for Akshay Nagar and was
  told the listing was under contract: the bot answered from an older
  under-contract share, because the enquiry had not reached the share ledger.
  Later the same buyer quoted the 40,000 sq.ft. share and was answered about
  the listing shared a minute after it. The bot now reads the quoted message
  first, then a listing the buyer just enquired about, then an agent's pitch,
  then the share ledger; a question that follows two listings shared back to
  back, with nothing quoted, goes to the agent. The disinterest flow's quote
  lookup, which read a column that does not exist, now uses the same reading.

#### 7 October 2026

- **A shared map link is always a pin, never a route.** A buyer who opened
  the Map line on a 40,000 sq ft plot in Chikkathoguru saw two locations: the
  lister had shared the listing's Google Maps link while navigating, so the
  stored link opened a drive from wherever they stood to the destination, and
  every surface passed it on as pasted. A link that opens a route or a Street
  View panorama is now reduced to a plain pin at the route's destination or
  the camera point when a listing is created or its map link edited, through
  WhatsApp intake and parked pins, while listings self-heal and in the
  pin-repair script, and the web form names a pasted route or Street View
  link for what it is. Run `npx tsx src/scripts/reconcile-property-pins.ts`
  to rewrite the links already stored.
- **The bot no longer calls an under-contract listing available.** A buyer
  asked "Is this available for sale?" about a plot that had been Under Contract
  for nine days and was told yes: the listing Q&A never passed the status to
  the model. Availability is now answered from the listing's status before any
  matcher or model call — confirmed for an Available listing, an apology with
  the status and a request for requirements and budget otherwise — and every
  other answer about an unavailable listing carries its status. The model
  grounding names the availability too, and the post-approval "complete
  details" message of an under-contract listing goes out with its status note.
- **A question about the shared listing is never met with silence.** "Is it
  this pink house or house next to it?" was read as a requirement on the word
  "house", paid for a preference extraction that filed nothing, and never
  reached the answerer. A question that refers to the listing in the thread and
  states no budget, size or search intent now goes straight to the listing
  Q&A; a question that asks which house is in the photo is handed to the agent
  without a credit being spent, on WhatsApp and on the showcase alike.
- **Q&A prices read the way the listing message wrote them.** ₹8.40 Cr, not
  ₹8,40,00,000, and a locality is no longer repeated when the location line
  already carries it.
- **Every bot thread is reviewed the next morning.** A nightly job (05:00
  IST) reads each conversation the bot wrote in during the last day as one
  thread, runs the transcript rules and then a model judge over it, and
  records a pass, fail or unscored verdict with the issues beside the
  bubbles. Admin → Bot replies lists the threads worth a look, takes a good
  or bad verdict, and copies a bad thread out as a fixture so the rules keep
  catching it. **Migration required:**
  `20261007122307_bot_thread_reviews.sql` (additive: one new table) and
  `20261007145237_bot_thread_review_candidates.sql` (additive: one new
  service-role function), `20261007151500_bot_thread_review_judged_at.sql`
  (additive: one nullable column) and
  `20261007151600_bot_thread_review_windows.sql` (additive: the function
  that succeeds it, returning where each thread's next window starts, so a
  claim a dead run left behind is taken over, the oldest due thread is
  reviewed first and nothing after the first review on record ages out) and
  `20261007155000_bot_thread_review_messages_index.sql` (additive: a partial
  index over delivered bot messages for that scan).

- **Buyer conversations are now tested as threads, not sentences.** A replay
  harness runs a portal lead's arrival and their "Update my preferences" and
  "Show Properties" taps through the real reply code against an in-memory
  inventory and reads the whole thread back: one arrival message, at most
  two bot bubbles per reply, the live listing shown before any "nothing
  fits", and on a dead end the locality's stock at another price plus the
  showcase link. Seven transcript rules define a bad thread once, for the
  harness, for pinned real threads (the 7 October JP Nagar thread is on
  record with its violations) and for the nightly review that follows. The
  near-miss search now also looks at a phase's parent locality, and the
  on-demand brief says "a commercial property … around ₹8.4 Cr" when the
  budget was only read off the enquired listing. No migration is required.

- **The bot shows a buyer what is live before it says nothing fits, and
  every dead end hands them the showcase.** A tap on "Update my preferences"
  now runs the ordinary search when the tight one is empty, and a budget
  read off the enquired listing's price admits listings up to 15% above it
  (a stated budget keeps the 10% rule); a lead filed under "JP Nagar 4th
  Phase" is placed at JP Nagar for the radius. The reply no longer tells an
  hour-old lead they are "back on our radar" or praises the matching engine,
  and when nothing fits it names the listings in their own locality at
  another price. "Show Properties" and "MATCHES" do the same beside an
  unavailable enquiry, and no longer repeat a status the thread already
  told the lead. Every no-match and unavailable-listing reply, on WhatsApp
  enquiries too, ends with the buyer's own showcase link. No migration is
  required.

- **A portal lead on a listing that has left the market hears one message,
  not two.** The welcome ("tell me your requirement and I'll share
  properties") and, two seconds later, the status notice ("the listing is no
  longer available") used to go out together and contradict each other. The
  notice is now the greeting whenever it is sent; the welcome goes out only
  when there is no notice to send. The notice names the listing once (no
  repeated locality, no trailing full stop inside the bold) and the free-form
  reply ends with the lead's own showcase link. A lead matched exactly to a
  portal ad now also records the listing's own locality, type and price, so
  "Dollars Colony" from the portal no longer hides every JP Nagar listing
  from the match. No migration is required.

- **Follow-up cards act in one tap.** The "Follow-up due" WhatsApp card now
  carries 💬 Check in, 🤔 Still considering and ❄️ Mark cold as buttons on the
  message itself, instead of an "Update lead" list that had to be opened
  first. Snooze 3 days is gone from new cards (Still considering already
  holds the lead for a week); taps on older cards still work.

- **Read-only members can no longer manage the team.** Changing a member's
  role, org role or team, removing a member, transferring ownership and
  deleting a workspace with teammates in it are refused for a read-only member
  by the API and by the database functions behind them, so their own sign-in
  cannot do it through the database API either. The bot-instruction hit
  counter is now callable by the server only. **Migration required:**
  `20261007081838_member_management_read_only.sql`.

#### 6 October 2026

- **Twelve internal database functions can no longer be called from outside
  the server.** The functions that keep broadcast counts, dispatch leases and
  recipient claims, Copilot's answer cache and demand log, budget-band tags and
  the default reminder templates write to whatever row or account id they are
  handed and never checked the caller, yet seven were callable by anyone
  holding the public key and five by any signed-in user of any account. They now run only for the
  server and the database triggers that already used them. **Migration
  required:** `20261006033422_internal_definer_functions_service_role_only.sql`.

- **Read-only members can no longer hand off a contact or issue a beta
  invitation.** Both actions are refused for a read-only member by the API and
  by the database functions behind them, so calling the function directly with
  the member's own sign-in is refused too. **Migration required:**
  `20261006035538_handoff_beta_invite_read_only.sql`. Invariant ACC-006.

- **Two more "call me" replies take the right path.** "I'll check and call back
  tomorrow" is read as the client's own call again, not a request for the
  team to ring, so the callback promise is no longer sent. "Not interested,
  please call me" still records the rejection on the listing, but skips the
  factor menu and goes to the callback handover, which promises a call and
  alerts the agent. Invariant JRN-015.

- **A note typed in reply to a closing card is filed on that deal.** Replying
  "Legal done → Agreement" to a "Closing in progress" card used to be read as
  a forwarded client reply, so the bot asked who the client was and offered
  unrelated contacts. The card already names the buyer and the plot, so the
  note is now logged on that journey item and the buyer's contact notes, the
  card is held back for its re-nudge period, and the agent gets a "Noted"
  confirmation. Nothing is sent to the buyer. Invariant JRN-020.

#### 5 October 2026

- **Read-only members can no longer change anything in the workspace through
  the database.** Row-level security used to stop a read-only member only on
  automations, flows, appointments, portal listings and contact deletion; every
  other table accepted their writes if they called the database directly. Now
  169 write policies across 108 tables refuse them, at every role level. They
  can still read everything they could before, and can still edit their own
  profile, notification devices, notification read state and task-digest
  preference, and file a support ticket or bug report. A read-only member who
  opens a conversation no longer clears its shared unread count. Listing
  photos and property documents in storage get the same rule, and the
  property-documents bucket, which accepted an upload, overwrite or delete
  from anyone holding the public key, now takes them only from a member who
  can write to the account the file is filed under. Flow media gets the same rule on its `account-<id>` folder, which also lets the flow builder's media upload through: production still had the older per-user policies, which refused the account folder it uploads to. **Migration required:**
  `20261005083357_workspace_write_read_only_rls.sql`,
  `20261007051025_flow_automation_write_policies_alter.sql`, which lands the
  flow and automation policies of `20261004155516` that never reached
  production, and `20261007054244_property_storage_write_read_only.sql`. All
  three change policies in place with `ALTER POLICY`. Invariant ACC-003.

- **Read-only members can no longer write through database functions.**
  Eleven functions that write on a member's behalf (issuing an invoice and
  allocating its number, attaching or removing a deal invoice, showing captured
  journey items, syncing a listing's status from its deals, resyncing a
  pipeline stage, unmapping a portal ad, bulk-tagging listings, revoking or
  resending a beta invite) checked
  membership only, so a read-only member could call them directly with their
  own session. They now refuse read-only members. **Migration required:**
  `20261005114500_definer_write_functions_read_only.sql`. Invariant ACC-004.
- **A new requirement typed in reply to a check-in now gets matching listings.**
  A client who answered an enquiry check-in with what they want instead, such
  as "Hsr layout 30x40 north and east facing only", had it logged as an update
  on the listing the check-in was about and was asked when to check back. The
  reply now goes to requirement matching: it is filed on the contact and the
  client is sent listings that fit (or, when an agent sent the check-in, the
  agent gets a Match Radar alert). A reply that asks to be checked back on at a
  date is still filed as one. Invariant JRN-019.
- **Listing photos load straight from storage instead of Supabase's image
  resizer.** Every photo the resizer touched counted against the Pro plan's 100
  origin images per billing cycle, and the showcase, ads and promote screens
  had pushed it to 375. Web, WhatsApp and portal uploads are already shrunk to
  1200px JPEG, and the mobile photo editor now hands each upload to the new
  `POST /api/properties/images`, which applies the same resize and removes
  the camera original. A test fails if anything requests the resizer
  again.

#### 4 October 2026

- **Read-only members can no longer create or change automations and flows.**
  Creating an automation, running one by hand, and creating, editing,
  activating or deleting a flow (marketplace flows included) are refused for a
  read-only member by the API and by the database's row-level security, and
  the Automations and Flows screens hide or disable those actions; the flow
  editor opens read-only. **Migration required:**
  `20261004155516_flow_automation_write_read_only_rls.sql`. Invariant ACC-002.
- **A Match Radar alert can no longer reach the same recipient twice.** The
  send route now claims the event before sending, refuses a second send while
  the first is still going out, and records each recipient before their alert
  goes out, so a resubmit from a stale screen or a retry after a crash reaches
  only the recipients who do not have it yet. Web and mobile say "This alert is already being sent" and
  refresh the feed instead of resending. **Migration required:**
  `20261004140649_match_event_send_claim.sql`. Invariant RDR-001.
- **A failed reminder voice note or reminder call returns only its own
  charge.** The voice note's charge was keyed to the reminder rather than to the
  one run, so a replayed job, or a reminder re-armed after a call had gone out,
  could reverse an earlier charge that was kept. Each run now has its own key
  and a refund reverses that key alone. Invariant CRD-004.
- **A voice note that fails to render, or cannot be queued, is refunded
  exactly once.** The charge for an audio announcement now carries its own key,
  stored on the announcement, and every failure returns that charge and no
  other; an announcement the queue could not take is marked failed instead of
  staying in "generating" with the credits gone. Invariant CRD-005.
  **Migration required:** `20261004190000_voice_announcements_burn_key.sql`.
- **A failed AI call returns exactly the credits it took, and a refund that
  fails is retried.** Ad copy, photo enhancement, listing descriptions,
  greetings, event and call analysis, share emails, deal document reads,
  guidance value lookups and e-Khata reads each refunded by feature and amount
  before; each now reverses the charge it made, and a refund that still fails
  is queued for the hourly retry instead of turning the route into an error.
  Invariant CRD-003.
- **A voice call that never connects, and a listing video that fails to
  render, are refunded exactly once, and a refund that fails is retried.** They
  used to be returned by feature and amount, which takes the most recent
  matching charge and could not be retried safely. Each now reverses the
  charge it made, and a refund that still fails is queued for the hourly
  retry. Invariant CRD-002.
- **The credits history says what each charge and refund was for.** Rows
  read "Refund — Photo enhancement" or "Daily conversation review" instead of
  `refund:<id>`, `retry:<key>` or `chatbot_classify burn`, on web (including the
  CSV export) and mobile alike; a description a person wrote is kept as written.
  Invariant CRD-001.
- **Roles can no longer be self-edited.** A signed-in member's own profile
  update could change their account, role, team, platform role or read-only
  status directly, which every role-based permission reads, and a Portfolio
  owner or buyer login could create a profile row of its own, or ask the
  profile-setup step to create a brokerage account for it. The database now
  refuses those columns and that insert from a client, and profile setup
  creates an account only for a login holding a live invitation, exactly as
  sign-up does and claiming each seat once; the member management screens and invitations keep
  working through their server functions.
- **Deals screens lead with what matters.** The stat strip above the board
  shows Pipeline value, Weighted revenue and Won this month, with the other
  three tiles one **More** away, remembered per device. The Journeys tab
  holds its layout while it loads instead of flashing a full-page loader.
  On a closing record, Stakeholders and Timeline show their list first,
  with **Add stakeholder** and **Add a note** in the header; empty Tasks
  and Documents tabs say what happens next and offer the first step; the
  timeline names the member who made each change, or System when nobody
  did; and the stage in the record header reads as a control. The
  journeys you hid now say **hidden by you** and why. Same on mobile for
  the record tabs and timeline names; mobile Journeys load behind skeleton
  rows, and a bundle's linked deals print in each deal's own currency.
- **Reply quotes no longer show raw WhatsApp markers.** When a contact
  replies to a digest, the quoted original above their reply now shows
  its header in bold instead of `*Your Property Update*`, on web and
  mobile alike. Invariant INB-027.
- **Only agents and above can change portal ad records.** Marking a portal
  ad posted or removed, or changing its expiry date, is now refused by the
  database for viewers and read-only members on web and mobile alike; every
  member can still read the records.
- **One badge per idea on listing cards.** An available listing shows "For
  Sale" or "For Rent" alone; the status badge appears only when it says
  something — Under Contract, Sold, Off Market, Pending Review or Archived.
  Mobile cards gain the same status chip, so an unavailable listing no
  longer looks like an available one when unavailable listings are shown.
- **Project cards show progress and open with one click.** Each card on the
  Projects tab now reads "3 of 12 units sold" with a bar at the sold share,
  the whole card opens its units, and **Manage units** and **Edit** are
  proper buttons instead of plain text.
- **The inventory sort says what it is.** The control reads "Sort: Recently
  added" rather than a bare "Recently added".
- **Ads loads into its table, not a splash screen.** The campaigns page
  shows the table's header and placeholder rows while it loads, so nothing
  jumps when the campaigns arrive.
- **The AI Assistant button stays off the Help button.** Dragging the
  launcher can no longer park it on top of Help & feedback; it now rests at
  least a button's height above it.
- **Fix a portal-ad mismatch from the phone.** Each finding in the portal
  drift banner on mobile now has **Update portal listing**, which opens the
  listing's portal ads to change an expiry date or **Mark removed** once the
  ad is down, and the banner refreshes on its own. Viewers and read-only
  members see the findings without those actions. Posting to a portal stays
  on desktop, where the Chrome extension runs.
- **Anyone on the team can open, edit and switch a colleague's automation.**
  Opening an automation someone else created, from the Automations list or
  from Analytics, showed "Failed to load (404)", and switching it on or off
  in the mobile app answered "Not found". An automation now belongs to the
  account: every member can read it, and an agent or above can edit, toggle
  or delete it. Read-only members can look but not change: the builder and
  the list's switches, Edit, Duplicate and Delete on web and the switches
  on mobile are locked or hidden for them. An automation in another account
  still answers "Not found".

#### 3 October 2026

- **The showcase share message reads like the message the client gets.**
  Share Showcase Portal shows the pitch with the contact's first name and
  the real portal link filled in and highlighted, instead of `{name}` and
  `{portalUrl}`; **Edit message** opens the template. The link button is
  now **Copy link**, so **Copy Message** is the one primary action. Same on
  mobile.
- **Faint text is easier to read.** Secondary grey text in dark mode now
  meets the WCAG AA contrast ratio on every surface, and the helper text
  under the listing form's switches and on Projects cards is a size larger.
  Mobile's faint text is darker in light mode and lighter in dark mode to
  match.
- **The Deals board reads as one funnel again.** Every stage sits in one
  horizontal row, with the won and lost stages at the right edge, so an
  agent can scan the pipeline without turning a carousel; a stage with no
  deals folds to a narrow rail that still accepts a drop and opens on a
  tap. The rotating wheel is still there behind a Flat / Wheel switch next
  to Focus / All, and each device remembers the choice. Cards name the
  property once and the buyer once instead of three times, every amount on
  the board, the stat tiles and the records list prints the same way
  (₹8.16 Cr, ₹75.05 L, ₹95,000), a deal with no brokerage recorded says
  "Fee not set" instead of "Fee: ₹0", a stage header leads with the deals'
  value and shows fees only once some are recorded, and the first stat
  tile counts the deals the Focus / All switch is showing. Same on mobile,
  where Flat is one scrolling list of every stage's cards with a chip row
  to jump between them.
- **A deal's closing record opens on where it stands, not on a form.**
  Overview now shows the next milestone with a tick, the open tasks, the
  latest timeline entry, the people on each side and a money summary
  (deal value, brokerage, collected, outstanding, token, payment
  schedule); the financial forms, payment schedule and co-broking moved
  to a Money tab, and every amount field says what it means as you type
  ("Equivalent to: ₹8.16 Crore"). The header's third tile shows what has
  been collected and what is outstanding instead of a hypothetical half
  share. Milestones are a checklist: tick the circle, and open a row's
  options only when you need its status, visibility or due date. The
  three Deals views are Pipeline, Journeys and Closing records on both
  surfaces, the back link says Closing records, and a stakeholder's
  number prints one plus sign.
- **The inbox's contact panel no longer shows the last contact's deals
  and notes under the next contact's name.** Switching conversations
  swapped the header at once but left the previous contact's Active
  Deals, Notes and Tags in place until the new rows arrived. Those
  sections now show placeholders until the new contact's own rows load,
  and a slow response for the contact you just left is dropped instead
  of landing under the new name.
- **Switching a Contacts quick filter no longer shows the previous
  list's rows under the new filter's count.** Choosing Transacted, for
  example, could show "2 contacts" above the rows of the filter you had
  just left. The rows clear the moment you switch, and the count and
  rows now update together.
- **Coming back to the Inbox is instant.** The conversation list is now
  kept in the app's query cache, so returning from another page shows
  the last list immediately and refreshes it in the background instead
  of loading from scratch every time.
- **The inbox list loads behind placeholder rows instead of a logo
  splash.** Opening the Inbox used to show a centred ConvoReal logo and
  "Loading conversations" for the first second, then swap to the list in
  one jump. The column now shows eight grey rows shaped like
  conversations until the real ones arrive, so nothing moves when they
  do.
- **The inbox keeps its full height, and its contact panel scrolls clear
  of the AI Assistant button.** The bottom padding that lets every other
  page scroll past the floating buttons is cancelled on the inbox, so the
  thread and composer are as tall as before, and the contact panel's
  notes can be scrolled above the button.
- **Inventory counts match the list they sit over.** The All / Direct /
  Agent referred pills showed the account's active totals on every tab, so
  Archived read "All (223)" over three cards and Review read "All (223)"
  over an empty list. They now count the listings on the tab and summary
  tile in force, the Archived tab shows its own count, and owner listings
  made over WhatsApp or the web count as Direct, so Direct and Agent
  referred add up to All. The Direct filter on web and mobile now lists
  those self-listings too. **Migration required:**
  `20261003124400_inventory_source_breakdown.sql`.
- **An empty inventory list says why.** Instead of "No listings found —
  create property records", a filtered list names the tab and the filters
  that match nothing and offers Clear filters, and an empty Review or
  Archived tab explains what lands there.
- **Portal-ad mismatches are easier to read and fix.** The banner on
  Inventory is now an amber warning that says how many portal ads don't
  match your listings, and **Review** lists each one with **Update portal
  listing** and **Open listing**, so you can fix it in one step instead of
  hunting for the property. Mobile gets the same banner with **Open
  listing**; updating the portal listing itself stays on web, where Post to
  Portals lives.
- **Ads has one home.** Meta ad campaigns live on the Ads page in the
  sidebar; the Ads Campaigns tab inside Inventory is gone, and old links to
  it open Ads. A listing with a campaign shows **Ad live** or **Ad paused**
  on its card, linking to Ads.
- **The listing form is easier to work through.** On a wide screen the
  add/edit form is wider and has a section index (Basics, Location, Area &
  specs, Photos & documents, Description, Owner & inquiries, Publish) that
  jumps to each section and ticks the ones filled in. The Publish switch now
  sits beside Create Listing in a footer that stays in view, and the
  Matching and Enquired Contacts tabs appear once the listing is saved.
- **One Add Property button instead of five.** Import Owner Leads, Portal
  Sync and Import Shared now sit in the menu beside **Add Property** (Add
  manually, Import a shared link, Sync from portals, Import owner leads),
  next to Share Showcase Portal.
- **A Needs attention tile shows which listings need work.** It counts
  available listings missing photos, a price or a map pin (its hint breaks
  the number down), and clicking it lists only those. The tile you have
  selected now says it is filtering the list. On mobile, the same filter is
  in the Filters sheet. **Migration required:**
  `20261003133000_inventory_attention_counts.sql`.
- **An expired Meta connection is impossible to miss on Ads.** The warning
  was dark red on near-black; it is now an amber banner with a **Reconnect
  Meta** button, and Spend, Reach, Chats started and Cost/lead are marked as
  last-sync figures so a ₹0 there is not read as current.
- **Calendar actions undo instead of asking.** Deleting a to-do, from
  its row or its edit dialog, no longer pops a confirm; the row goes and
  the toast offers Undo for a few seconds, which puts it back as it was.
  Cancelling an appointment offers the same Undo, which reopens it. Same
  on mobile, through a bar at the foot of the Calendar tab. The to-do
  row's edit and delete controls are now visible without hovering, chip
  and row text is 11px and badges 10px rather than 10 and 8, and a deal
  date chip on the month grid names the deal ("Registration · Sidharth…")
  so two on one day can be told apart. The Calendar opens in the view you
  last used on that browser; on a first visit a month with fewer than
  five items opens in the Agenda, where a near-empty grid would show
  less. Every empty day cell shows a + on hover to say it can be
  scheduled on.
- **One loading pattern across the inbox, Contacts, Requirements, Groups
  and Sources.** Each screen used its own idiom: a logo splash, a bare
  "Loading…" sentence, a spinner, or a session badge that literally read
  "Loading...". Every one of them now shows grey placeholders shaped like
  the content about to appear, so nothing jumps when the data arrives.
  The Contacts list no longer shows its page footer while the rows are
  still loading, the duplicate-check line keeps the height of the banner
  that replaces it, the Requirements tiles show placeholders instead of
  four zeros while the list loads, and the Archived filter's empty state
  says "No archived contacts" rather than "No contacts yet".
- **Inbox bubbles render WhatsApp formatting, and previews start at the
  message.** Bold, italic, strikethrough and monospace now show the way
  WhatsApp shows them, on web and in the mobile app, instead of as raw
  asterisks and underscores. The conversation list's preview skips a
  bold-only header line such as "Your Property Update" and shows the
  first line of the body, so twelve digests no longer read identically.
  The small purple dot that sat on every open conversation is gone; a
  dot now appears only for pending, closed or archived conversations.
- **The Contacts table scans in one rhythm.** Every row is one line
  tall: the Areas, Categories and Tags columns show at most two chips
  and fold the rest into a "+N" whose tooltip names them, the HOT and
  COLD badge sits beside the name instead of under it, and the two
  WhatsApp buttons next to a phone number no longer look identical (the
  filled one opens a chat, the outlined one sends the welcome message).
  The page also drops its repeated "Contacts" heading, since the top bar
  already carries it, so the first row of the table starts higher.
- **The Calendar loads once and fits the screen.** Opening it showed a
  property-card skeleton, then a spinner, before the month appeared; it
  now shows one calendar-shaped skeleton and fetches appointments and
  to-dos together, loading contacts and properties only when the
  Schedule dialog opens. The page-level title and subtitle are gone (the
  top bar already says Calendar; the smart-add bar carries the hint), so
  the whole month fits a laptop screen. The month toolbar and filter
  chips stay pinned while you scroll, a busy day shows two chips and a
  "+N more" that opens the whole day instead of scrolling inside its
  cell, and the list beneath the grid, now called **Schedule** (it was
  Tasks), scrolls with the page rather than in its own box.
- **The To-dos rail is about open work.** Renamed from To-Do Task List,
  it shows one "Add a to-do" field until you type, when the date and
  priority appear. Done to-dos collapse into a **Done (N)** group with a
  **Clear completed** action that deletes them after a confirmation, and
  long titles clamp to two lines. Same on mobile, where the Done group
  and Clear completed share the web rule (`src/lib/calendar/todo-groups.ts`).
- **Re-engagement sorts the whole list, not the page you are on.** The
  Matches and Last reply headers sort every lead in the batch before the
  list is split into pages, so "most matches first" is the best of the
  batch rather than the best of the hundred rows already loaded. Click a
  header for largest or newest first, again for the reverse, and a third
  time for the standing order; leads that never replied stay at the
  bottom either way, and changing the order returns to the first page.
  **Migration required:** `20261003124115_reengagement_leads_sort.sql`.
- **The dashboard no longer hides its own rows or reloads itself on
  every tab.** The AI Assistant button shrinks to an icon once you scroll
  and the Help pill is an icon, so the last rows of Re-engagement,
  approvals and Pulse are no longer covered. Switching between Focus,
  Overview, Match Radar, Pulse, Gaps, Re-engagement, Market and Team keeps
  the heading in place and fills the body in, instead of a full-screen
  logo each time; Radar and Pulse remember what they loaded for a minute.
  The title, tabs and favourite control share one row, tabs scroll on a
  phone and answer the arrow keys, and Match Radar and Gaps show how many
  items are waiting.
- **Focus shows each piece of work once.** The three tiles, the filter
  chips and the sections underneath repeated the same windows, hot leads
  and replies; the sections now carry the counts, empty ones collapse to a
  line and move last, and the deal deadline list is left to the Deal
  Deadlines card. Deadlines list one row per deal with its milestones,
  so two deals for the same buyer no longer look like duplicates.
  "Requests to act on" headlines the ones that need an answer now and
  shows how long an old one has waited ("81 d") instead of "Soon". Same
  on mobile.
- **Overview puts decisions first.** Location reveal requests waiting on
  you come before the approved ones, which sit under "Recently approved".
  Reject is a quiet button beside Approve & send. Metric deltas read
  "2 fewer than yesterday", and fewer active conversations is no longer
  painted red. A failed automation stands out in Recent Activity and
  links to it. Partner-reach rows with nothing in them are hidden, Active
  Users separates your team from clients, response times read in seconds,
  minutes or hours as the numbers warrant, and the unassigned count opens
  the inbox. Mobile mirrors the approval order and button weights.
- **Match Radar pre-selects only strong matches.** Targets at 80% or
  better are ticked by default, with Select all one tap away; the list
  shows six and expands in place rather than scrolling inside the card;
  Dismiss is an X that hides the alert; and a sale listing priced under a
  lakh gets a note to check the listing before alerting. Same on mobile.
- **Gaps are one tap to act on, and the conversation link works.** The
  suggested next step is the button, the quoted message folds to two
  lines, resolve and dismiss are labelled, and "Open the conversation"
  now opens the thread (it used a query parameter the inbox never read).
  Re-engagement sizes its batch picker to its label, shows the last four
  digits of each lead's phone, sorts by matches or last reply, and hides
  "Show matched only" when everything is matched.
- **Dates read the same everywhere on the dashboard**: "3 Oct, 11:33 am",
  "10 Oct", and relative times that become a real date after 30 days.
  The credit balance says "credits", not "cr", so it no longer looks like
  crore. A one-person Team tab invites you to add your team.

#### 2 October 2026

- **A deal you create shows up on the Deals board straight away.** The
  board opens on Focus, which shows only deals whose buyer or listing
  journey is in Focus, and a new deal's buyer usually was not, so the deal
  was saved but hidden until you switched to All. Creating a deal on web or
  mobile now puts its buyer's journey (or its listing's, when there is no
  buyer) into Focus, for the whole team or just you depending on your
  Focus setting. A journey you paused, closed or archived stays that way,
  so a deal on it still sits under All. Saving, editing, moving or
  deleting a deal also refreshes the Dashboard and Records at once instead
  of up to 30 seconds later.
- **A deal you are typing no longer vanishes when you switch tabs.**
  Coming back to the Deals board from another tab or app, or the session
  quietly refreshing, sent the board back to its "Loading pipeline"
  screen, which threw away a half-filled New Deal or Edit Deal form while
  the panel stayed open. Those refreshes no longer bring the loading
  screen back or reload the pipeline list.
- **The Deals board's stage wheel now turns full circle and fills the
  screen.** The focused stage sits in the centre with the stages before
  and after it fanned out on both sides, so the last stage stands left of
  the first instead of leaving half the board empty. Each stage's heading
  chip rides directly above its own column and turns with it. Turn the
  wheel by grabbing it anywhere and dragging left or right, with a
  horizontal trackpad or shift-scroll, by tapping a chip, with the arrows,
  or with the arrow keys on the chip row; it settles on the nearest stage,
  further after a flick. Dragging a deal still flattens the wheel so the
  drop lands where you see it, and holding the deal at either edge keeps
  turning it a stage at a time. The mobile strip keeps its ends for now
  (see `FEATURE_ROADMAP.md`).
- **Google Maps lookups are no longer bought twice.** Address geocodes,
  map-pin reverse geocodes and showcase area searches are now answered from
  a shared 30-day cache before Google is called, so the same locality costs
  one Maps API call a month across every account and no longer costs one
  per cold start. A property whose address Google cannot place is left alone
  by the radius-search self-heal for 30 days instead of being re-geocoded on
  every search. **Migration required:**
  `20261002073439_maps_lookup_cache.sql`.
- **A shorter reply after Mark cold on a follow-up card.** When the lead
  stays hot because another enquiry is still open, the agent's WhatsApp now
  gets one line — the closed listing's code, then the still-open listings
  it stays hot through — instead of a multi-line paragraph repeating every
  title.

#### 1 October 2026

- **The archived setting is remembered for each user.** Whichever of
  **Grey out archived**, **Hide archived** or **List archived** you pick is
  saved to your profile and applies on every browser and on the mobile app.
  **Migration required:** `20261001060000_profiles_calendar_archived_view.sql`.

- **Archived events are greyed out on the calendar, with an option to hide
  them.** An archived event now stays on its day in the month grid, the Week
  and Team views and mobile's month dots, dimmed and greyed, instead of
  disappearing. A three-way setting in the web calendar's filter row, and as
  chips on mobile, chooses **Grey out archived** (the default), **Hide
  archived**, or **List archived**, which also brings archived events back into
  Tasks and the Agenda.

- **Archived events leave the calendar grid too.** Archiving a done or
  cancelled event now hides it from the month grid, the Week and Team views
  and mobile's month dots, as well as from Tasks and the Agenda. One
  **Show archived** chip in the calendar's filter row brings archived events
  back across every view on web; mobile keeps its **Show archived** chip.

#### 29 September 2026

- **Archive finished tasks, and sort Tasks by date and time.** A done or
  cancelled event gets an **Archive** action in the Calendar's Tasks list,
  the Agenda and the mobile event sheet, and **Archive done** clears every
  finished event in view at once. Archived events leave the lists but stay
  on their day in the calendar grid; **Show archived** brings them back and
  **Unarchive** or **Reopen** lists them again. Tasks now sort **Upcoming
  first** by default — today at the top, then the days ahead, then past
  days — with **Earliest first** and **Latest first** as options, on web
  and mobile. **Migration required:**
  `20260929150000_appointments_archived_at.sql`.
- **Tasks under the Calendar, and a lighter To-Do list.** A **Tasks**
  section beneath the month and week views lists everything pinned on the
  days in view — appointments with their status and deal dates — in date
  order. An appointment is marked **Done** or **Cancelled** in place and
  reopened later — reopening re-arms its client reminders, as a
  reschedule does; a cancelled one stays on its day, struck through. A
  milestone date is ticked **Done** from there through the deal's own
  milestone route (the stage never moves). Mobile offers the same
  Done / Cancel / Reopen in the event sheet and a tick on milestone rows.
  The **To-Do Task List** now holds to-dos alone — appointments no longer
  appear in it — and the quick-add is a title, a due date and a priority;
  the `@contact` / `#property` tagging is gone. A task added from a deal's
  Tasks tab shows a **Deal** link back to the record. CAL-009, CAL-010.
- **Deal dates are pinned on the Calendar.** A registration slot, an
  agreement date, a payment tranche's due date or a deal's expected close
  used to live only on the deal record and on Focus/Today. The calendar
  now reads the same `deal_deadlines` rule (TXW-020) — every open date,
  however far out, paged past the PostgREST row cap — and pins each on
  its day — a teal **Deal dates** chip on the month
  grid, an all-day row at the top of the day in the Week and Agenda views,
  a card on the selected day and in Upcoming on mobile — labelled
  Milestone, Payment due or Expected close and opening the deal. A
  **Deal dates** filter chip shows them alone. The calendar never writes
  or moves a deal date; change it on the record. Its one write is the
  milestone tick in the Tasks list (CAL-010). CAL-008.

#### 28 September 2026

- **Generic Sales Pipelines moved to the standard stages.** Pipelines still on
  New Lead / Qualified / Proposal Sent / Negotiation / Won now carry the same
  nine "done → next" stages, including Closed Lost, with any deals kept on
  their stage (a Won deal lands on Registered → Brokerage and stays won).
  **Migration required:** `20260928123000_generic_pipelines_to_standard_stages.sql`.
- **Pipeline stages now read as "what's done → what's next".** The standard
  pipeline is now Enquiry → Shortlist, Shortlisted → Visit, Finalised →
  Owner's meeting, Owner's meeting → Negotiation, Deal confirmed → Due
  diligence, Legal done → Agreement/Registration, Registered → Brokerage,
  Brokerage paid / Closed, and Closed Lost. Every account on the old
  standard stages was moved over with its deals in place. A listing now
  becomes Under Contract only once the deal is confirmed, not while the
  price is still being negotiated. Each stage stores what it means (set in
  Manage Pipeline), so renaming a stage no longer changes how the listing,
  brokerage prompt or journey behaves. **Migration required:**
  `20260928093000_pipeline_stage_type.sql`,
  `20260928093100_deal_lost_reason.sql` and
  `20260928094000_pipeline_stages_by_type.sql`, in that order.
- **Marking a deal lost asks why.** Price or terms disagreement, owner or
  buyer backed out, legal issue, financing, bought elsewhere or other, with
  an optional note. The reason shows on the lost deal and its journey, on
  web and mobile.
- **The Successful section turns like a wheel too,** the same as the active
  pipeline.
- **Mark cold can no longer race a new enquiry.** Tapping ❄️ Mark cold on
  a follow-up card checks for another open enquiry and marks the lead COLD
  in one locked database step. An enquiry that arrives in the same moment
  now keeps the lead hot and is named as still tracked, instead of the
  lead going cold with a live enquiry. **Migrations required:**
  `20260928081502_mark_party_cold_unless_open.sql`, then
  `20260928082716_mark_party_cold_lock_stages.sql`.
- **Co-broking on deals.** When you sit between a buyer's agent and a
  seller's agent, collect the commission and pay them their share, the
  deal now records it. Overview → Co-broking (web and mobile): set your
  position (direct, buyer's side, seller's side, in the middle), add each
  broker you pay (pick them from the deal's Broker stakeholders or type a
  name, with an optional % of the deal value), and mark each one paid
  with a date and UTR. The deal's brokerage stays what you collect; the
  dashboard, pipeline totals, deal cards, team and lead-source analytics
  now count only your share (collected less payouts). Nothing changes for
  a deal with no payouts. Internal only: never shown on a stakeholder
  link, `/api/v1` or a public page. **Migration required:**
  `20260928042711_deal_co_broking.sql`,
  `20260928054500_deal_co_broking_hardening.sql` and
  `20260928055000_co_broker_paid_within_amount.sql`. The dashboard
  functions subtract payouts through
  `20260928042712_co_broking_net_brokerage.sql`, shipped first in #1088.
- **The active pipeline turns like a wheel.** On the Deals board the
  active stages now sit on a horizontal wheel: the focused stage faces
  you and its neighbours turn away on either side. Swipe or scroll to
  turn it, tap a stage in the dial above to bring it to the centre, or
  use the arrows, which wrap from the last stage back to the first. The
  board opens on the first stage holding deals, and dragging a deal
  flattens the wheel so it drops where you see it. The mobile Deals
  board's stage strip is the same wheel.
- **Mark cold on a follow-up card now applies to that listing only.**
  Tapping ❄️ Mark cold used to set the whole lead COLD, so the radar
  stopped following every other property they had enquired on. It now
  closes the enquiry on the listing the card named (for everyone buying
  together), keeps the lead HOT while any other enquiry is open, points
  the next card at one of those, and tells the agent which enquiries
  are still tracked. The lead goes COLD only when that listing was their
  last open enquiry, or the card named none.
- **Missing public pages now answer with a real 404.** An unknown or
  retired listing, project, farmland, article, service, city or seller
  URL showed the not-found page but sent HTTP 200, because the root
  loading skeleton started the response before the page could say the
  URL did not exist. The skeleton now covers only the showcase home and
  the signed-in app (login, dashboard, owner and buyer Portfolio), which
  look exactly as before. Public content pages render in full before
  they respond, so search engines and link checkers see 404 for a dead
  link and 200 for a live one. No migration.

#### 27 September 2026

- **New agents start on the company showcase design.** A member's
  personal showcase link used to open on Gallery until they picked
  something, whatever the company had chosen. A personal design is now
  optional: until an agent picks one, their link shows the company's
  design and 3D setting, and the personal picker says so and offers
  "Use the company design instead" to go back — on web (Settings →
  Profile) and on mobile (More → Edit profile), which gains the personal
  design picker. Agents who already picked a design keep it. **Migration
  required:** `20260927094500_profile_showcase_inherits_company.sql`
  drops the Gallery default so new members start unset, and clears a
  member's personal design whenever they move to another account, so
  someone accepting an invite follows their new company's design.
- **Seller pages: one link with all of a seller's live listings.** From a
  contact record on web or mobile, an agent can turn on a seller page at
  `/seller/<link>` on the agency's showcase. It shows only that seller's
  published listings, never agent-referred stock, and every call and
  WhatsApp enquiry on it goes to the agency's own number. Nothing about the
  seller appears on the page. The seller sees the link in Portfolio on web
  and mobile with copy and share buttons. Visits count in Pulse as guests
  via the seller, and enquiries record the seller as referrer. "New link"
  retires the old URL at once, and "Turn off" takes the page down.
  **Migration required:** `20260927142814_contact_seller_page_slug.sql`.
- **A WhatsApp template that promises an update on an unavailable listing.**
  New engine template `listing_availability_notice` (Utility, all seven
  languages), submitted from Settings → Templates. It tells a portal lead
  outside WhatsApp's 24-hour window that the listing they enquired about is
  under contract, off the market or not listed right now, names that status,
  promises an update if it becomes available again, and asks for their
  requirements and budget. Until Meta approves it as Utility, and always for
  a Sold listing, those leads keep getting the listing status notice.
- **"We'll update you" is now kept when a deal falls through.** Losing,
  reopening or deleting a deal on the pipeline puts its listing back to
  Available, and that now tells everyone who enquired about it or was sent
  it, just as editing the listing's status does. Before, only an edit on the
  listing itself sent the update. Closing or reopening a journey, and
  converting a journey branch to a deal, now keep the listings of their deals
  in step too, and the sync runs in the database under a lock so two deal
  changes at once cannot leave a stale status. **Migration:**
  `20260927080000_listing_status_from_deals.sql` (additive: two new
  functions) and `20260927083000_listing_status_functions_search_path.sql`
  (pins their search path; apply after the first). A listing always takes the strongest
  status its open and won deals hold, so one deal can no longer release or
  overwrite a listing another deal holds, and no status update goes to anyone
  who closed their enquiry on the listing. Outside WhatsApp's 24-hour window
  a status update is sent only on a Utility template, never a Marketing one.
- **Removing a journey branch removes its deal.** Remove a branch from
  the Journey, or a whole journey from the overview, on web or mobile,
  and any deal opened from it is deleted from the Board and Records the
  same way as from the Board itself: its documents are removed from
  storage and the property is released. The overview now asks before
  removing a journey and says the deals go with it. Neither surface
  deletes journey branches directly any more; both go through
  `POST /api/journey/remove`.
- **Enquiries on an unavailable listing get an honest, kind answer.** A
  buyer who enquires on WhatsApp about a listing that is Under Contract, Off
  Market, Archived or Sold now hears an apology and its status instead of
  its photos and details, and is asked for their requirements and budget.
  Unless it is Sold, they are told we will come back and update them if it
  becomes available again. A 99acres, MagicBricks or Housing lead matched to
  such a listing gets the same message right after the auto-reply, or the
  approved listing status notice when WhatsApp's 24-hour window is closed.
- **Closing a journey closes its deals; deleting a deal closes its
  branch.** Closing a journey as completed or not proceeding now drops its
  live branches (a won branch survives completion) and marks their deals
  lost on the Board, so a search the agent has closed stops counting as
  open anywhere. Reopening reactivates exactly the branches the close
  dropped and restores their deals, and a branch that comes back to life
  (its card moved off Lost on the Board, or reactivated on the Journey)
  reopens a closed journey the same way. Pausing and archiving change
  nothing. Deleting a deal drops its branch with "Deal deleted" on record
  instead of leaving it live at Negotiation offering the deal again.
  **Migration required:**
  `20260927030000_journey_close_and_deal_delete_sync.sql`.

#### 26 September 2026

- **Journey, Board, Records and the Dashboard now describe the same
  deals.** A deal created on the Board never reached the buyer's journey
  (7 of one account's 9 deals), a branch dropped on the Journey left its
  deal open everywhere else, and a deal marked lost left its branch live.
  Every deal with a contact and a property is now linked to that pair's
  journey branch the moment it is created, and stage and outcome follow
  both ways: open, won and lost on the Board become active or dropped on
  the Journey, and a move, drop or reactivation on the Journey moves the
  deal. A conversion opens its deal on the stage the branch already
  mirrors instead of the first stage, Focus stops counting closed or
  archived journeys as live, and a Board move refreshes the Dashboard
  tiles. **Migration required:**
  `20260926123000_journey_deal_link_sync.sql`, then
  `20260926123100_journey_deal_link_backfill.sql`, which links the
  existing deals and aligns their branches.
- **The share ledger captures the journey itself.** A trigger on
  `property_shares` now puts the contact×property pair on the journey for
  any row that reaches the table, whatever wrote it, so no future share
  surface can record a share and skip the journey the way every surface
  but one did from mid-August. The ledger row carries the visibility the
  writer asked for. **Migration required:**
  `20260926121500_journey_capture_share_trigger.sql`.
- **Deal Floor has one set of filters, not two.** The showcase's shared
  filter bar still rendered under the new hero, so the page asked for the
  locality twice and a search term left from an earlier visit could narrow
  the grid with nothing in the hero to show it. Deal Floor now drops that
  bar: deal type, bedrooms and sort sit as pills beside the listing count,
  "a place not listed…" in the Locality blank searches within 5 km, and any
  active search, nearby place or new-this-week filter shows as a chip you
  can remove. The other designs keep the full filter bar.
- **Deal Floor's hero blanks open a styled menu.** The three blanks in the
  "Show me … in … at any budget" sentence were native selects, and Chrome
  on Android drew their options in the system font at the headline's
  size. They now open the app's own menu, in the design's body face at
  reading size, on every browser.
- **A fourth agency showcase design, Deal Floor.** Warm charcoal with a
  saffron accent, chosen like the other designs under Settings → Public
  profile on web and mobile. Its hero is a sentence with blanks — "Show me
  _any property_ in _any locality_ _at any budget_" — and each blank
  narrows the catalogue live, with the match count on the button. The
  category chip cloud becomes kind tiles with counts, a board surfaces the
  featured listing, what is new this week, the busiest localities, a
  catalogue search and a match-report meter, and a Quick Picks mode deals
  listings one at a time to skip or shortlist, then sums up the visitor's
  taste and hands the shortlist to the WhatsApp enquiry. A listing without
  photos gets a plot drawn from its dimensions, facing and road width
  instead of a grey "No Photos Available" box. **Migration required:**
  `20260926120000_deal_floor_showcase_design.sql` admits the new value in
  both showcase-style checks.
- **A forwarded showcase link no longer shows up in Pulse as the person you
  sent it to.** A personalized link (`?v=`) now belongs to the first browser
  that opens it. Any other device opening the same link is recorded as
  "Guest via Ravi's link" on web and mobile — a guest referred by that
  contact, never the contact — until the visitor identifies themselves by
  sending an inquiry or a phone number in Ask chat, at which point their
  session is stitched to the real contact and their browser becomes one of
  that contact's known devices. A known device is also attributed on later
  visits even when it arrives on the bare link. Contacts already seen in
  Pulse keep the device they were first seen on. **Migration required:**
  `20260926130000_showcase_visitor_devices.sql` (new table, new
  `showcase_events.via_contact_id`, new function, backfill).
- **Every property share now lands on the buyer's journey.** For six
  weeks nearly every share reached the share ledger and never the journey:
  the browser wrote the two as separate requests behind only the share
  dialog's broadcast paths, and every other surface — the share sheet on
  web and mobile, a contact's hand-picked listings, Radar sends, the bot's
  own listing sends — recorded the ledger from a server route that never
  captured the pair. One server-side writer now does both, so a share
  the agent composed for one contact appears on the journey at once and a
  broadcast or bot batch waits in the Captured tray. **Migration
  required:** `20260926115400_journey_backfill_share_captures.sql` puts the
  shares already on the ledger into each contact's Captured tray.
- **A visit request moves the journey.** "I want to visit on Sunday" was
  consumed by the scheduler before the check-in handler saw it, so the
  reply left no trace on the journey, and a booked site visit never moved
  the branch. The words are now logged as a client response on the
  listing's branch, and once the visit is on the calendar the branch
  advances to Site Visit Scheduled — forward only.
- **Sharing a listing from the phone no longer holds you on a spinner.**
  Picking a buyer in "Broadcast this property" now opens their chat at
  once, with the photo and the message drawn as sending, and the send
  finishes behind them — the same way the composer's own messages appear.
  A refusal (past the 24-hour window with no approved template, or a
  WhatsApp error) is explained in that chat instead. Only a first-ever
  message to a contact still waits, since its thread does not exist until
  the send creates it.
- **Every API call runs next to the database.** The Vercel functions were
  in Washington (`iad1`) while Supabase is in Mumbai; each of a route's
  database round trips crossed that distance. Functions now run in Mumbai
  (`bom1`, via `regions` in `vercel.json`) — the step the region migration
  guide called for and the one that was never applied. A property share,
  which makes two dozen such round trips, spent most of its ten seconds
  there.
- **A WhatsApp send makes fewer trips to the database.** The share route
  hands the thread it already looked up to both sends instead of resolving
  it again for each; the dispatcher reads the configuration, the
  duplicate guard and the 24-hour window in one wave before calling Meta,
  and writes the thread bookkeeping in one wave after. This applies to
  every outbound message, not only shares.

- **Retired Gemini models are replaced without a deploy.** A daily check
  (`/api/cron/gemini-model-lifecycle`, 02:20 UTC) sends one tiny request to
  every model the app uses. When Google reports a model retired and no key
  can still call it, the model is dropped from every chain and the successor
  Google names takes its place, but only after that successor answers.
  Super admins get a notification naming the change. The record lives in
  `system_settings.ai_model_lifecycle`; the chains in `gemini.ts` stay the
  default.
- **Full Flash now starts on `gemini-3.8-flash`** (then 3.6, then 3.5).
  Google prices 3.8 and 3.6 at $0.75/M input and $3.75/M output until
  31 December 2026 ($1.50/$7.50 after), against $1.50/$9.00 for 3.5.
- **Spend estimates use Google's current prices.** Default price rows added
  for `gemini-3.6-flash`, `gemini-3.8-flash` and `gemini-3.5-flash-lite`,
  and corrected for `gemini-3.5-flash` ($1.50/$9.00, was $0.30/$2.50) and
  `gemini-3.1-flash-lite` ($0.25/$1.50). A price saved in Admin → AI keys
  still overrides the default.

- **Gemini calls no longer start on a model Google stopped serving.** The
  managed key now gets "no longer available to new users" for
  `gemini-2.5-flash`, so every full-Flash call spent a failed request on it
  before falling back (1,809 of 1,843 such calls in three days). Both
  chains drop it: full Flash runs `gemini-3.5-flash` → `gemini-3.6-flash` →
  `gemini-3.8-flash`, and the lite tier falls back up to that same chain.
  Unpriced full-Flash models are costed at the `gemini-3.5-flash` rate.

- **Guidance value pages without a column header keep the table's
  columns.** Ramanagara's village pages print dry, wet and garden land
  (lakhs per acre) and a site rate under a header on the first page only;
  continuation pages were read as site, apartment and commercial rates.
  Each read now tells Gemini the columns of the page before, and a site
  figure written into a lakh row keeps its own unit instead of being
  multiplied.

- **Guidance values printed in lakhs are stored in rupees.** Village
  tables in Ramanagara, Mysuru and Bengaluru print land rates "in lakhs
  per acre", and the reader stored 55 lakh as ₹55; on some pages it also
  filed the dry, wet and garden columns as site and apartment rates. The
  reader now marks lakh and crore columns and stores full rupees, and
  affected notifications are re-read.

- **Guidance value lookups find villages printed with a suffix.** A
  notification often prints a village as "Addoor Village (Gurupura Hobli)",
  and the spelling-tolerant lookup compared the whole name, so an RTC's
  Adduru found nothing once Mangaluru Taluk was re-read. Bracketed text and
  the words village and grama are now ignored on both sides. **Migration
  required:** `20260926031500_guidance_place_key.sql`.

#### 25 September 2026

- **Guidance value units come from the notification's header, as a hint.**
  The unit correction added below relabelled stored rates whenever a
  notification's text mentioned only one of sq m / sq ft, but such a
  mention is often a project's measured area, a site-size category or the
  carpet-area note, and some rates stored as sq ft are really per acre. It
  no longer changes rates: a unit stated in a rate header ("per Sq.Mtr") is
  now passed to Gemini as the default for tables that print none.

- **Guidance values say which land class an agricultural rate is for, and
  site rates keep the notification's own unit.** An agricultural village
  row carries four figures (dry, wet, garden, plantation) that were all
  saved as plain "Agricultural"; they now keep their class, shown on web
  and mobile. And the per-square-metre header is printed once near the
  front of a notification, so later pages were often saved per square
  foot, making values about 10.8× too high (Ramanagara Taluk: 911 of
  1,000 site rates). When a notification prints only one of sq m / sq ft,
  every rate is now stored in that unit. **Migration required:**
  `20260925180000_guidance_rate_land_class.sql` and
  `20260925180100_guidance_search_land_class.sql`.

- **Guidance value reading skips the pages that hold no rates.** Every
  notification opens with a gazette header, instructions, an amenities list
  and an apartment ready reckoner, and Gemini was paid to read them and
  return nothing (or, worse, construction-cost rows saved as rates). The
  reader now reads each page's text locally first and skips pages it can
  positively identify as non-rate content, about 2% of pages across ten
  sampled notifications with no real rate page lost; anything blank,
  garbled or carrying rate words is still read.

- **Guidance value reads stop paying for runaway output.** Twelve batch
  requests today ran to Gemini's 65,000-token ceiling on two pages each,
  produced nothing readable, and were resubmitted every 15 minutes. Output
  is now capped at 8,192 tokens; a range that hits the cap is read one page
  at a time, and a page that still overflows is marked instead of retried.
  Thinking tokens are now logged per call. **Migration required:**
  `20260925143000_guidance_output_cap.sql`.

- **Guidance value reading no longer stalls on one range.** The Mangaluru
  Taluk notification stopped at page 66: every request for pages 67–68 ran
  for five minutes and failed, while each page alone read in three seconds.
  A range read now has an 80-second deadline across all fallback models, and
  a two-page range that misses it is read one page at a time.

- **Listing access approvals get their own WhatsApp template.** An approved
  listing-access request went out on `location_reveal`, which told the
  requester their "exact location" request was approved and the link lasts
  48 hours. A listing approval actually opens the full listing, photos,
  address and map pin for 7 days. The new `listing_access_approved` Utility
  template (all seven languages, submitted from Settings → Templates) says
  that, and is used as soon as Meta approves it. Until then listing
  approvals keep going out on `location_reveal`, so nothing stops sending.

- **Internal notes no longer look sent on mobile.** Inbox notes the Engine
  writes for the team, such as "Listing Access Request", are never sent to
  WhatsApp, but the mobile app drew them as outgoing green bubbles with
  delivery ticks. They now show as a dashed "Internal note · not sent" chip,
  as they already did on web.

- **One district name per guidance value rate.** Rates had been saved under
  Bellary and Ballari, Bagalkot and Bagalkote, taluk names such as Anekal
  and Devanahalli, and placeholders such as "Not specified". A rate now
  keeps its printed district only when it is a real district (old spellings
  included) and otherwise takes the notification's district, and uploaded
  notifications are filed under their district too. Existing rows were
  rewritten the same way.

- **A failed guidance value batch is no longer resubmitted every 15
  minutes.** When Gemini reports a batch failed, cancelled or expired, its
  notifications drop their background queue request, so they wait for an
  admin to queue them again. The cron now gives its queue step only the
  time polling left over, and skips queuing when too little is left.

- **Guidance value from an RTC.** Upload a Karnataka RTC (Pahani) on web or
  mobile and its taluk, hobli, village, survey/hissa and extent are read; the
  Kannada village and the extent are shown as printed, and village names match
  the notification's spelling (Adduru finds Addur, never Adyar).

- **Address fragments are no longer saved as a buyer's area.** Contacts
  were filed under "#365", "#650", "Block", "Sector", "24th Main" and
  survey numbers, and the bot read them back ("listings near #365"). A
  portal lead email took the first comma segment of the listing address
  — the door number — as the area; it now takes the first segment that
  is a locality. Areas from AI requirement extraction, the contacts API,
  the public requirements form and the buyer portal pass the same check:
  door, survey and plot numbers, bare numbers and a lone block, sector,
  phase or numbered main/cross road are dropped, a list pasted as one
  entry is split, and repeats are kept once.

- **Guidance batch queuing continues in the background.** Clicking Queue now
  marks every waiting notification, and the 15-minute cron keeps queuing any
  that one request could not reach, so leaving the page no longer stops the
  import. **Migration required:**
  `20260925100121_guidance_value_batch_requested.sql`.
- **A map link that names a place now pins the listing there.** Links
  such as `maps.app.goo.gl/…` that open a named place, or
  `google.com/maps?q=<address>`, carry no coordinates, so the listing fell
  back to a guess from its address text. The place the link names is now
  geocoded when the listing is saved (and by the pin-repair script), so it
  gets a pin from the place the lister chose. Links that open
  nothing stay unpinned.

- **Showcase "Search near" now looks 5 km around the place, down from
  10 km.** In central Bengaluru 10 km covered most of a brokerage's
  catalog, so "near Basavanagudi" listed around a hundred homes. The
  dashboard's own locality search keeps its 10 km radius.

- **A buyer's locality is saved as they spelt it, not as a listing
  misspells it.** A lead who typed "Vijaya Bank Layout" was told the
  engine was matching "near Vijayanbank layout" and had "4 listings in
  Vijayanbank layout", because the reply was mapped to the first listing
  whose sublocality fuzzily matched — and three listings carry the typo.
  The resolver now keeps an inventory spelling identical to what the buyer
  typed, then prefers the curated locality, and only then falls back to
  the nearest variant.

- **Showcase "Search near" sends the typed text as the visitor wrote it.**
  With the area-only filter on, "basavan, Bengaluru" matched no area at
  all, so "basavan" found nothing. The lookup now tries the bare text
  first, which is what the dashboard sends, and adds the city only if
  that finds no area. A failed lookup is logged and no longer cached,
  so one bad call can't keep a place unsearchable.

- **Showcase "Search near" now asks Google for areas only, near the
  brokerage's own listings.** With autocomplete open to every kind of
  place, "basavan" matched a temple in central Bengaluru before the
  Basavanagudi neighbourhood, so the search was centred on the temple.
  The lookup is now limited to localities and neighbourhoods and
  weighted toward the middle of the showcase's inventory, so a partly
  typed area lands on the area. The dashboard's own place search is
  unchanged.

- **Showcase "Search near" now understands a partly typed area.** The
  first version sent the text to Google's address geocoder, which could
  not place a fragment like "basavan" and fell back to the middle of
  Bengaluru, so the "nearby" list was centred on the wrong spot. The
  lookup now uses the same Places autocomplete the dashboard uses, which
  resolves "basavan" to Basavanagudi, then reads that place's position.
  It is still one billed lookup per new search, cached, and capped as
  before.

- **The showcase location box now finds listings near a place none of
  them name.** Typing an area the catalog has no listing in (say
  "basavan") used to empty the suggestions and leave every listing on
  screen. The box now offers _Search near "basavan"_, and Enter runs
  it. The place is geocoded in the city most of the inventory is in,
  and the result lists the listings that name it first, then the other
  published, available listings within 10 km, closest first, each
  marked "X km away". That matches the 10 km locality radius the
  dashboard uses. Distances are rounded to half a kilometre and no
  coordinates reach the page. Google is only called when the visitor
  asks, results are cached, and the lookups are capped per visitor and
  per showcase per day. Enter on a typed area that the catalog does
  name now applies the first suggestion, and a short entry with no
  match says so instead of showing nothing. The suggestion list also
  no longer slides under the listing cards.

- **The mobile typecheck no longer compiles the server-only web code.**
  One type-only import, from the requirement-profile helper to the AI
  preference extractor, pulled Gemini, the notification dispatcher and
  every WhatsApp template module into the Expo app's type program — for
  a type that names none of them. The shape now lives in a leaf module
  the extractor re-exports, so no caller changed, and the web files
  mobile compiles drop from 81 to 22 with the WhatsApp and notification
  subtrees gone entirely. A test walks the import graph and fails if any
  of it comes back. Nothing changes for anyone using the app.

- **Cheaper guidance value imports.** Gemini now writes each notification's
  district, taluk, hobli and village once per table instead of on every
  rate, and one line carries all of its rate columns, so a page costs a
  fraction of the output tokens it did. Admin → Guidance values and the
  import extension can also queue every unfinished notification as a
  Gemini batch at half price; results are saved in the background by a
  new 15-minute cron, usually within a few hours. **Migration required:**
  `20260925024645_guidance_value_batches.sql`.
- **Batch import fixes.** A notification is claimed before its batch is sent,
  so two queue runs at once never pay for it twice; a page range that opens a
  new district no longer inherits the previous area's hobli or village; and
  the import extension re-uploads a notification whose earlier upload was
  interrupted instead of skipping it forever.
  It only does so when the PDF is really missing and nothing was read yet: a
  storage hiccup leaves the notification and its rates alone for the next run.
- **Guidance value accuracy.** Gemini no longer guesses a hobli or taluk from a
  place name it recognises; a heading printed earlier in the notification is
  carried forward instead. Construction-cost, floor-rise, parking and
  ready-reckoner tables are no longer stored as rates, and queuing loads each
  PDF once, so a single run queues far more notifications.

#### 24 September 2026

- **Forwarded e-Khata fixes.** An owner the listing read picked up from an
  e-Khata no longer lands on the draft or becomes a contact; an apartment
  no longer takes the plot's site area and dimensions (nor a plot the
  building's built-up area); and the ePID, khata form and year built are
  no longer lost when another message updates the draft at the same moment.
  An e-Khata that opens a draft also clears what the listing read took
  from it that doesn't fit the property type, and a plot never keeps a
  construction year from a concurrent merge.
- **Forward an e-Khata on WhatsApp.** Send the e-Khata PDF to the
  ConvoReal number (with "e-Khata" or "Khata" in the file name or caption)
  and the listing draft is filled from it: address, city, map pin, site
  area and dimensions, built-up area, year built, ePID and khata form.
  Sent while a draft is already open, it only fills what the draft is
  missing. The draft preview shows the khata and year built, and the
  confirmed listing keeps them. No photo is taken from an e-Khata, since it
  carries the owner's photograph.
- **Fill a listing from its e-Khata.** On the web property form (Property
  Documents → Read e-Khata) and in the mobile property editor, upload a
  Karnataka e-Khata PDF or photo and ConvoReal proposes the address, city,
  map pin, site area and dimensions, built-up area, year built, ePID and
  khata form (A or B). Tick what to copy — values that would overwrite
  something already entered start unticked — and the owner, property tax,
  liabilities and boundaries are shown for reference. The e-Khata is kept
  with the listing's documents. It costs the same credits as reading a
  listing and is refunded when the file cannot be read. Listings gain
  ePID, Khata and Year built fields on both surfaces. **Migration
  required:** `20260924142702_property_khata_fields.sql`.
- **Expected close on the Records index.** Each record shows its
  expected close date, marked when it is within a week or has passed,
  and Closed with the actual date once the deal is done, on web and
  mobile. A Recent / Close date switch orders the list by soonest
  expected close, undated after dated, closed deals last. **Migration
  required:** `20260924150000_transaction_index_expected_close.sql`
  (recreates `transaction_workspace_index`).
- **Payment schedule per tranche.** The Overview tab of a transaction now
  carries a payment schedule under the financials, on web and mobile: one
  row per tranche with a label, amount and due date, a receipt recorded
  as a date with an optional part amount and instrument reference, and
  scheduled, received and outstanding totals summed on the server. A
  tranche with money against it is corrected rather than removed. An
  unpaid tranche's due date joins the deal deadline watch on Focus, Today
  and the agent digest. **Migration required:**
  `20260924140000_deal_payment_tranches.sql` (new table, additive) and
  `20260924140100_deal_deadlines_payment_tranches.sql` (replaces
  `deal_deadlines_for_account`).
- **More Gemini fallbacks, and no browser autofill on the key form.** Google
  sets a separate quota per model, so a key over quota on
  `gemini-3.5-flash` or `gemini-3.1-flash-lite` now carries on with
  `gemini-3.6-flash` or `gemini-3.5-flash-lite` instead of failing. In
  Admin → AI keys the add-key form asks for a new secret rather than a
  sign-in, so the browser stops filling it with a saved email and password.
- **Bundle linked deals from the record.** A transaction with no bundle
  shows a Bundle chip in its header, on web and mobile; it opens a picker
  that lists the same buyer's other open deals first and pre-ticked,
  proposes a name after the buyer, and creates the bundle through the
  existing route. A bundled deal shows its bundle's name instead, which
  opens the members with their combined milestone progress and a link to
  each. Each deal keeps its own seller, milestones, papers and terms.
- **Deal deadlines are watched.** A milestone's target date and a deal's
  expected close date now surface as a Deal deadlines card on Focus (web
  and mobile) and a section on the Today page, two weeks ahead, with
  overdue and due-today marked, and the agent task digest carries a Deal
  deadlines block for the agent's own deals due within three days or
  already past. Completed or skipped milestones, closed deals and won or
  lost deals never appear. **Migration required:**
  `20260924103000_deal_deadlines.sql` (two SQL functions and two partial
  indexes, additive).
- **New Gemini keys no longer fail on a retired model.** Google no longer
  offers `gemini-2.5-flash` to new accounts, so a newly added key failed
  every call that reached it — every full-Flash call, and every lite call
  once lite was busy or over quota. A model Google reports as retired for a
  key is now skipped for that key and the call moves on to the next model;
  the lite tier now ends on `gemini-3.5-flash`.
- **Buy Gemini credits from the AI keys panel.** Each key card in Admin →
  AI keys has a Buy credits button that opens Google Cloud billing in a new
  tab, signed in as the key's Google account when its label is an email.
  Google offers no way to pay for credits from another app, so payment
  stays on Google's page; record the top-up on the card afterwards to keep
  the estimated balance.
- **Rental yield calculator.** `/tools/rental-yield` gives the gross
  and net rental yield of a property from its price and monthly rent,
  after vacancy, yearly costs and one-time purchase costs, with the net
  income, the payback period on rent alone and a table of the rent a
  target yield needs. It takes amounts as lakh or crore, offers a
  WhatsApp-ready summary, links to the stamp duty and EMI calculators,
  carries FAQ and WebApplication structured data, and sits in the sitemap
  and the landing page's Free Tools section.
- **A journey shows under Lost and under its live stage at once.** A buyer
  with one property dropped and another at Legal now appears under both
  groups: expanded under Legal it leads with the live property, and under
  Closed Lost with the dropped one, the rest folded behind a count. The
  live group is now the furthest stage a _live_ property has reached, so a
  dropped property no longer holds the journey at a later stage than
  anything still in play. A journey with nothing live sits under Lost
  alone, as before. Web and mobile both. **Migration required:**
  `20260924071006_journey_overview_live_and_lost.sql`.
- **The mobile `@/` alias can no longer shadow a web module.** `@/*`
  resolves against the mobile root before `../src`, and that applies to
  the web modules the app pulls in for their types too — so a mobile
  file sitting at a path a web module imports as `@/<path>` silently
  stood in for it. `mobile/lib/languages.ts` did that to
  `src/lib/languages.ts`, and the WhatsApp template modules failed on
  exports the trimmed mobile mirror does not carry. It was the only such
  collision in the repository; the mirror is now `contact-languages.ts`,
  the two roots no longer overlap, and a test on each side fails if they
  ever do again. Nothing changes for anyone using the app.

- **Two more free tools: stamp duty and EMI.** `/tools/stamp-duty`
  works out Karnataka stamp duty, surcharge, cess and the registration
  fee on the higher of the sale price and the guidance value, with the
  area picked for the surcharge and every rate printed on the page;
  `/tools/emi-calculator` gives the monthly EMI, total interest and a
  year-by-year balance from the property price, down payment, rate and
  tenure. Both take amounts as lakh or crore, produce a WhatsApp-ready
  summary, link to each other and to the guidance value finder, carry
  FAQ and WebApplication structured data, and sit in the sitemap and the
  landing page's Free Tools section.
- **Cheaper AI for low-risk jobs.** The daily conversation sweep, Copilot
  answers, occasion greetings and listing and contact corrections now run on Gemini's
  lite model, which costs a fraction of full Flash and falls back to it when
  lite is unavailable. Reading listings and business cards from photos, voice
  notes and answers to buyers stay on full Flash. A listing correction is
  still normalised and re-derived as before, keeps any plot size or rate it
  does not mention, and stays a draft until the agent confirms it.
- **Automations no longer send a burst of stale follow-ups.** When the job
  that resumes waiting automations had been down, it caught up by sending
  every overdue step at once — one contact received the same "circling
  back" message many times in a minute. A step resumed more than six hours
  after it was due is now skipped and logged instead of sent, and a contact
  who reaches the same wait again (for example by sending another message)
  replaces the follow-up already queued, so it is sent once, timed from the
  latest message — even when two messages arrive at the same moment.
  **Migration required:** `20260924071500_park_automation_wait.sql`.
- **A journey with every property dropped moves to Lost.** The Journey
  view grouped a buyer (or property) at the furthest stage any item had
  reached, so a buyer whose three shortlisted properties were all dropped
  at Negotiation/Token still sat under Negotiation/Token with "Nothing in
  the race". Once no live item is left, the journey now sits under the
  account's lost stage (Closed Lost) on web and mobile; the items and
  their history are untouched. Accounts without a lost stage keep the old
  grouping. **Migration required:**
  `20260924063001_journey_overview_all_dropped_lost.sql`.
- **Free tools on the marketing site.** convoreal.com now carries two
  public, indexable tools that bring in traffic and hand it to sign-up:
  a Karnataka guidance value finder at `/tools/guidance-value`, which
  searches the imported notifications by area, road, village and survey
  number with no sign-in, and stage-by-stage property process guides at
  `/tools/property-process` built from the liaison workflow templates
  (khata transfer and name change, sale deed registration, EC, TDS,
  builder re-assignment, home loan). Both carry FAQ, breadcrumb and
  HowTo / WebApplication structured data for search and answer engines,
  sit in the sitemap, and are linked from the landing page's new Free
  Tools section, nav and footer. The public lookup never reads a deed or
  calls Gemini: uploading the schedule stays the in-app feature the pages
  sell. The lead bot answers guidance value and liaison questions from
  the same config.
- **Gemini keys are managed from Admin → AI keys.** Platform admins add,
  label, test, disable and remove Gemini keys in the app; they are stored
  encrypted and both the web app and the WhatsApp worker pick them up
  within a minute, with `GEMINI_API_KEY` kept as the fallback. A key that
  runs out of credits rests for ten minutes while the next takes over, and
  its state is shared across instances. The panel shows each key's calls,
  tokens and estimated spend for today, this month and since its last
  recorded top-up, an estimated remaining balance, and daily spend charts by
  key and by feature. **Migration required:** `20260924060500_ai_provider_keys.sql`.
- **You are told when a Gemini key runs out.** Platform admins get an
  in-app, push and WhatsApp alert the moment a key is refused for credits or
  billing, and another if every key ends up resting, at most once per key
  every six hours. The migration also switches AI call logging on, which
  the usage panel reads. **Migration required:**
  `20260924063000_ai_provider_keys_alerts.sql`.
- **Existing contacts stay out of Needs Review.** A WhatsApp message
  naming a listing — a showcase "I'm interested" tap, a property code or
  one of our Click-to-WhatsApp ads — used to move any contact to Needs
  Review, including buyers the agent had worked with for weeks. Only a
  contact that message created goes there now; an existing contact keeps
  their status, and the listing is still linked and the enquiry recorded.
- **A logged personal share no longer rewrites "Contacted about".**
  Logging a personal-WhatsApp share on web or mobile set the contact's
  enquired listing to whatever was sent, so the Contacts list showed a
  buyer as asking about a listing they never asked about, and Approve
  would have re-sent it. The share is still noted on the timeline and
  now reaches the property share ledger from web too, as it already did
  from mobile.

#### 23 September 2026

- **Guidance value import Chrome extension.** One click on the new
  `extension/guidance-value-import` extension imports every Karnataka
  guidance value notification: it reads the IGR revised guidelines value
  table in your browser, downloads each PDF, uploads it to ConvoReal and
  waits while its rates are read. Already imported notifications are
  skipped and unfinished ones resume, so re-running it is safe. Needs a
  platform admin signed in to ConvoReal in the same Chrome profile.

- **Upload many guidance value PDFs at once.** The IGR website appears
  to refuse connections from cloud servers, so Import from the IGR
  website could not reach it from production. Admin → Guidance values now takes a whole folder of PDFs
  downloaded in the browser: the SRO and district are guessed from each
  file name, can be corrected per file, and the files are read one after
  another. A failed IGR import now names the network error and points to
  this instead.

- **Guidance value from a sale deed schedule.** Upload the schedule of a
  Karnataka sale deed (PDF or photo) and ConvoReal reads its location,
  type and extent, matches it against the government guidance value
  notification, and shows the rate and the value. The schedule is
  editable, so a missing site area or a misread road is one field away,
  and a value can be saved against a property or a transaction. It is on
  the dashboard (`/guidance-value`, the property menu and each
  transaction), in the mobile app, and in the Portfolio portals for
  buyers and owners, who use it free under a daily limit. Staff reads
  cost 5 credits, refunded when the read fails. Rates come from the IGR
  PDFs a platform admin imports under Admin → Guidance values —
  uploaded by hand, or listed and downloaded straight from the IGR
  website with Import from the IGR website. **Migrations
  required:** `20260923051521_guidance_values.sql`,
  `20260923055423_guidance_values_server_writes.sql`,
  `20260923060239_guidance_value_source_url.sql`.

#### 24 September 2026

- **Start a requirement from the Requirements screen on mobile.** The
  screen now has an "Add a requirement" button: pick the buyer or agent,
  then write the brief, without hunting for the contact first. The
  client arrives carrying whatever brief is already on record, so an
  existing requirement is shown for editing instead of being replaced by
  what you type. Read-only members do not see the button. The picker
  lists the buyers whose briefs the app can write; an agent's
  requirement stays visible, shareable and parkable on the screen but no
  longer offers an Edit button the server would refuse.

#### 22 September 2026

- **An attachment the agent sent now shows in the thread.** Sending
  worked, but the mobile inbox drew every agent-sent photo as "media no
  longer available". A message's `media_url` holds one of two things —
  the auth-gated proxy path for a photo the contact sent, or a public
  storage URL for one the agent sent — and the image bubble prefixed
  both with the app's own address, which turns the second into a URL
  that cannot load. It now asks the same resolver the video, audio and
  document bubbles already used, so each is fetched from where it
  actually lives and no bearer token is sent to another host. Property
  photos shared into a thread were affected the same way and are fixed
  with it.

- **Attachments really send now, and deal documents with them.** The
  previous change moved inbox attachments off the API route and straight
  to storage, but the app still handed React Native a Blob to PUT and
  the platform did not carry the file's content type with it. Supabase
  answers a typeless upload with "mime type application/octet-stream is
  not supported", which the app reported as "could not upload — try
  again": a refusal no retry could ever fix. The file is now streamed
  from disk by the native uploader, which sends the type it is given, and
  a storage refusal is shown with its actual reason instead of a retry
  prompt. Deal documents took the same route as the inbox attachments
  did — through a serverless function that rejects anything over 4.5 MB,
  an eleventh of the 50 MB the folder offers — so a scanned deed failed
  the same way; they now stage the same way, on web and mobile. Filing
  the row reads the stored file back, so its size and type on the record
  are what storage actually holds.

- **Attachments send.** Picking a photo, video or document in a thread
  failed on every attempt, on web and on mobile alike, with "Could not
  send that attachment — try again"; no attachment had ever reached a
  contact. The app posted the file to its own API route first, and a
  serverless function rejects a request body over 4.5 MB before any code
  runs — below the 5 MB photo, 16 MB video and 100 MB document limits the
  attach sheet offers — so larger files died at the edge as a dropped
  connection rather than a refusal that could be explained, and on
  Android the multipart body the picker produced did not survive the
  bridge at any size. The file now goes straight to storage under a
  one-shot URL the server signs for a single path inside the account's
  own folder, so the advertised limits are the real ones. An unsupported
  type or an oversized file is refused before anything uploads, in the
  same words on both surfaces, and a send reads the stored file back
  before handing WhatsApp a link to it.

- **A number WhatsApp is experimenting on no longer looks like a broken
  send, and a blocked contact still gets reached.** Meta drops marketing
  templates to numbers it holds in an experiment group and answers with
  error 130472, which the inbox showed as a bare "Delivery failed" with
  Meta's own wording while the dispatcher kept trying the same contact.
  That error is now handled exactly like the marketing frequency cap: the
  thread says WhatsApp is running an experiment on the number, explains
  that the contact's reply clears it and that a Utility template still
  reaches them, offers no pointless resend, and pauses marketing
  templates to that contact until they write in. Alongside it, a send to
  a contact whose marketing is paused now prefers an approved Utility
  variant of the same template over a Marketing one in their language —
  which matters because Meta downgrades some translations to Marketing
  while the English original stays Utility, so a Kannada buyer under a
  block was getting nothing where English would have arrived. Every send
  path gets that fallback, because the swap happens where they all meet:
  a paused marketing send is moved onto an approved Utility variant of
  the same template when it fits the parameters already built, and is
  refused only when none does. Nothing changes for a contact who is not
  blocked: they still get their own language.

- **Buyer requirements on the phone.** The Requirements screen is now on
  mobile, under More → Buyer requirements: every buyer and agent brief
  the account holds, the same four counters that double as filters, the
  same type and priority filters, and one search over client, phone,
  brief, notes and areas with the spelling merge. A card shows the brief
  the contact is actively asking about, with AI-extracted values marked,
  and lets you open the chat, edit the brief, park or unpark it, tap a
  suggested project or tag to attach it, and share the brief masked or
  in full — including straight to an agent's own ConvoReal account. The
  masking rules come from a port of the web digest module that a parity
  test holds to identical output.
- **Shared requirements search merges spellings.** Searching the
  received or sent shares for "Brookfield", or "in Brookfield", now
  finds a brief whose areas say "Brookefield", on web and on the phone,
  using the same spelling groups as the Contacts and Requirements
  searches.
- **A translation Meta already holds is adopted, not refused.** Submitting
  the Kannada `post_call_options` failed with "There is already Kannada
  content for this template" while the row still read Draft: an earlier
  click had got through to Meta (and been approved) and a failed retry
  then overwrote the local row back to an unsubmitted draft. When Meta
  refuses a create because the language exists, the submit route now
  looks up the variant Meta holds and adopts its id, status, category
  and wording, exactly as Sync from Meta would. A refused submit no
  longer rewrites a row Meta already holds; it only records the error.
  And every submit button ignores a second click while the first is in
  flight.

- **The Requirements page search matches areas, spellings merged.** The
  search box on Requirements now looks at each brief's areas as well as
  the client, phone, requirement text and notes, and a typed locality
  finds every spelling of it, exactly as the Contacts search does.
- **One submit button per translation, and none once it is at Meta.** A
  reviewed Kannada draft showed two ways to submit: the review strip's
  "Submit to Meta" and the generic per-row "Submit" that opens the edit
  dialog, and on an unreviewed draft the generic one led to a dialog the
  server then refused. The review strip is now the only door for a
  translation behind the gate. The strip also stayed on rows already
  pending at Meta, offering a resubmit that Meta would reject as a
  duplicate name; it now disappears while Meta holds the row. A
  translation Meta rejects goes back behind the gate instead of
  straight into the edit dialog: reword it on the card, mark it
  reviewed, and "Submit to Meta" re-submits through the Meta edit, which
  now refuses unreviewed or altered translated wording.

- **The Contacts search box merges spellings too.** Typing "Brookfield",
  or "buyers in Brookfield", now finds contacts saved with "Brookefield"
  or "brookefield, Bengaluru" as well, on web and on the phone. The
  search uses the same spelling groups as the area filter; a word that
  is not a stored locality searches exactly as before.
- **Translations submit under the category Meta already holds for the
  template.** Marking a Kannada, Hindi, Tamil or Telugu engine template
  reviewed and submitting it failed with Meta's "The category UTILITY
  doesn't match the one that's already associated with this template,
  MARKETING" whenever Meta had approved the English version as Marketing
  rather than the Utility the builder asked for. Meta fixes a name's
  category at its first review and every language of that name shares
  it, so the submit route now looks up the category Meta holds for the
  name and sends the translation under it, the draft is created wearing
  that category so the badge matches what will be sent, and the toast
  says when the category differs from the one requested. **Migration
  required**: `20260922040000_align_translation_draft_categories.sql`
  re-labels existing unsubmitted drafts to match their Meta-held
  sibling; reviewer sign-offs are kept.
- **Filter contacts by several areas at once, whatever the spelling.**
  The Contacts area filter on web and mobile now offers each locality
  once — "Brookefield", "Brookfield" and "brookefield, Bengaluru" are one
  chip that matches all three — and any number of chips can be on at the
  same time, so "everyone looking in AECS Layout or Brookefield" is one
  filter, up to twelve areas at once. Every chip shows how many contacts
  carry it, and the mobile
  filter now reads the AI-extracted preference areas as well as the
  agent-entered ones, as web always did. The list of localities comes
  from a new account-scoped SQL function instead of scanning every
  contact row in the browser, which also lifts the 500-contact cap the
  phone had. **Migrations required**:
  `supabase/migrations/20260922024134_contact_area_options.sql` and
  `supabase/migrations/20260922031500_contact_area_group_counts.sql`.

#### 21 September 2026

- **The mobile share sheet shows the listing template too.** Sending a
  property to its matching contacts from the phone already picked the
  approved listing template on the server, but the sheet only showed the
  editable draft, which is what a contact inside the 24-hour window
  receives; everyone else got a template the agent never saw. The "Send
  from ConvoReal" section now shows the template as the first recipient
  will receive it, rendered by the server with the same pick and the same
  parameters as the send, lets you choose which of the listing's photos
  leads the message, and, when the template is missing or still under
  review, says so before anything is sent. The chosen photo travels with
  each send, on web and mobile, and the server only accepts one of the
  saved listing's own images.

- **Sharing a listing with its matching contacts no longer asks which
  WhatsApp template to use.** The Matching Contacts step listed every
  approved template in the account by its raw Meta name, with nothing
  selected, and then asked for each placeholder to be mapped by hand. It
  now picks the listing template itself, photo-first when the property has
  photos, shows the message as the first recipient will receive it, lets
  you choose the header photo, and sends each contact through the same
  path the Share dialog, Match Radar and the mobile app use: the full
  message with photo inside the 24-hour window, the approved template
  outside it, the share ledgered either way. A contact the template cannot
  reach is reported with the reason (no listing template submitted, or
  still awaiting Meta approval). "Use a different template" keeps the old
  picker and placeholder mapping for custom templates. On the inventory
  card, the Details button is gone: the whole card opens the listing, and
  Share, Matches and the overflow menu sit on one line.

- **Contacts page and the mobile property screens get the inventory
  treatment.** The web Contacts list had two stacked page headers and two
  stacked tab rows; the segment pills, the action buttons, search, filters
  and sort now share one control block under the single page header, with
  a results line ("N contacts match the current search and filters") that
  explains why the segment counts and the list size differ. Every dropdown
  on the page (sort, project, classification, tag, budget, area) showed its
  raw value — a tag id, a rupee number, `created_desc` — and now shows its
  label; the sort orders and their names match the mobile filter sheet, and
  a column sort the menu does not list is still named in the trigger. The
  "Added / Modified" pair leaves every row for the name's tooltip, the
  redundant per-row Eye button and the second Edit entry in the overflow
  menu are gone, the Filters badge now counts the starred-property and
  project filters, Clear All no longer resets the sort, the smallest text
  is 11px, and the "All Contacts" segment is called "Active" on web and
  mobile because it never included contacts awaiting review. A project
  filter change also no longer reads the previous project's cached rows.
  On mobile, the property detail no longer repeats the locality in its
  address line ("Kormangala East, Bengaluru, Kormangala East, Bengaluru"),
  drops the green "Equivalent to" line that restated the price, keeps
  Edit, Share and Flyer inline with Duplicate, Portal dates, Archive and
  Delete behind a More menu, and its Enquired and Matching sections no
  longer say "No enquiries recorded" or "0 already shared" while still
  loading. The mobile portal-drift alert collapses to one line like the
  web's, the property and contact cards lose their audit-date line, and the
  properties list clears the Copilot button at the end of the list.

- **Inventory page reworked around the listing, not the buttons.** Every
  property card showed thirteen actions across three rows, with delete and
  archive as icon-only buttons at the same weight as everything else, so six
  listings needed two screens. The card now keeps Details, Share and Matches
  inline and moves the rest behind one overflow menu with Archive and Delete
  set apart at the bottom; the price sits on the title row, the audit dates
  live in the title's tooltip, the photo and title open the listing, and the
  always-on "Added to inventories" link is replaced by a "Shared by N agents"
  chip that appears only where another agency holds a copy (web and mobile).
  The status badges no longer sit under the selection checkbox, the sort
  dropdown names its order instead of showing `created_at`, the floating
  helper buttons no longer cover the last column, and the first summary tile
  counts active listings so it agrees with the All pill. The four summary
  tiles now filter the list, the status tabs and search share one control
  block, the portal-drift alert collapses to one line until opened, the grid
  gains a fourth column on wide screens, and the smallest text is 11px. A new
  **table view** sits beside the grid and map with sortable Listing, Locality,
  Price, Status and Added columns; the sort menu gains price and title orders
  matching the mobile filter sheet. Uploads that look like scanned paperwork
  are placed after the photos so a bank letter does not become the cover.
  Sorting locks to "Nearest first" while a locality or Near me filter is
  on, as the mobile sheet already did, and the table keeps Approve / Reject
  on pending-review rows. **Migration required:**
  `20260921180000_inventory_import_counts.sql` adds the membership-guarded
  `inventory_import_counts` function, and
  `20260921183000_inventory_stats_published_active.sql` makes the Showcased
  tile count active published listings only, so it matches the rows the
  tile filters to.

- **The closed-window announcement template is now `announcement_video_notice`.**
  It was called `audio_announcement_notice`, but what it sends is a video
  (a branded still card over the narration), because Meta has no audio
  header format — so the old name misdescribed the message. Meta cannot
  rename a template, so the new name is a fresh submission from the
  Templates screen. The old name stays a send candidate: an account whose
  `audio_announcement_notice` is approved keeps sending on it until the
  renamed one is approved, at which point the new name is preferred.
- **Change a contact's language from the record, on web and mobile.** The
  language every WhatsApp template to a contact goes out in was set only
  deep in the web edit form and not at all on mobile. A language chip now
  sits under the contact's name on both surfaces: one tap picks any of the
  seven product languages or hands the contact back to the account default,
  through a new single-column `PATCH /api/contacts/[id]/language` route. The
  send path is unchanged — contact language wins over the account default on
  every template, as before — the choice is just reachable where the agent
  reaches for WhatsApp.
- **WhatsApp a contact on the number they actually use.** A contact whose
  primary number is not on WhatsApp, with the WhatsApp number added later
  under "Other phones", kept being messaged on the primary: the WhatsApp
  action, the Engine inbox thread and every template all address the primary
  number. On web and mobile the WhatsApp action now offers a choice of
  numbers when a contact has more than one, each other number on the mobile
  record opens WhatsApp, Call or Make primary, and the mobile editor gains
  the web's swap-to-primary arrow, so the Engine thread follows the right
  number too. A Meta "message undeliverable" error now says to make another
  of the contact's numbers the primary. The question is asked once: the
  number picked becomes the primary and the choice is recorded on the
  contact, so the next tap goes straight to WhatsApp. **Migration
  required:** `20260921103000_contact_whatsapp_phone_confirmed.sql` adds the
  nullable `contacts.whatsapp_phone_confirmed_at` column.

- **Importing a phone contact fills first name, second name and Name Tag.**
  A phonebook entry such as "Dr Murali Makam Owner Hsr Has Building On 27th
  Main" used to land in the contact's Name field whole. Import from phone on
  mobile and the phonebook picker on web now split it the same way: the
  trailing qualifier becomes the Name Tag ("Owner Hsr Has Building On 27th
  Main"), the first given name with any title or initial in front of it
  becomes the Name ("Dr Murali"), and the rest becomes the Second Name
  ("Makam"). The web bulk-import review gains a Second Name column, and the
  mobile editor now loads the second name it edits, so saving a contact there
  no longer clears it.

- **"Close my enquiry" closes one listing, not the lead.** The quick reply on
  the check-in and enquiry templates used to mark the whole contact dead:
  their requirement stopped matching, every automated send was refused, and
  the goodbye's "just reply START ALERTS" led nowhere — the reply flipped
  consent but the contact stayed dead, so the confirmation was blocked and
  no alert could follow. The close is now scoped to the listing the template
  named: it is rejected for that contact and its journey branch dropped, the
  contact stays live and matching, and the acknowledgement says their other
  enquiries stay open. After the drop-off reason the lead sees their open
  enquiries as a one-tap list — close any of them or keep them all, each
  answer logged on the journey and the agent notified — and then the
  requirement ladder or their current matches, so the moment ends with both
  their enquiries and their brief sorted. Deals already at token, legal,
  registration or won never appear on that list. "Bought elsewhere" and
  "not buying right now" park the search instead (the lead is marked dead
  until they reply START ALERTS); a close that names no listing on a journey
  with nothing open does the same. START ALERTS in the
  lead's own words now revives a dead contact, un-parks the requirement and
  grants consent before the confirmation and ladder go out.

- **Share Listings for buyer contacts, saved to their Portfolio.** A buyer's
  contact record on web and mobile gains "Share Listings": hand-pick up to 25
  listings and send them through the existing showcase share flow with that
  contact already chosen, from the business number or personal WhatsApp. Every
  send is recorded on the property share ledger and mirrored into the buyer's
  Portfolio shortlist as "shared by <agency>", so they can compare, keep or
  drop the listings from their own account; a buyer who has not signed in yet
  gets the same rows on first login. The message ends with a Portfolio nudge
  that says whether they already have an account or should sign in with this
  WhatsApp number. **Migration required:**
  `20260921120000_buyer_shortlist_shared_source.sql` widens the shortlist
  source check to accept `shared`.

- **Share Portal now works for agent contacts.** The contact record's "Share
  Portal" action was hidden for anyone classified as an Agent because the
  invite was written for a buyer. It now appears for agents on web and mobile
  and sends the same portal link in agent view (`mode=view`), with co-broker
  copy: browse the full inventory for your clients, forward any listing with
  your own share link so location requests come to you first, and send back
  the ones your clients want to see. Buyers get the unchanged invite; the
  24-hour-window template fallback and the personal-WhatsApp timeline note
  behave as before, and the template's portal button carries the agent view.

- **A lead who closes their enquiry is asked why the shared property did not
  fit.** "Close my enquiry" on the check-in and enquiry templates still marks
  the lead dead and sends the goodbye; the goodbye is now followed by one
  tap-to-answer list naming the property the check-in was about — budget,
  location, property type, size, bought elsewhere, not buying right now, or
  something else. The property is read from the quoted template, then the
  last week of outbound messages, then the recorded enquiry; a close with no
  listing behind it asks nothing. The answer is filed on the listing's
  feedback (so matching never re-offers it), on the contact's timeline and on
  the active journey item for that pair, the assigned agent is notified, and
  a short thank-you closes the thread — nothing further is sent. Web and
  mobile both read the same note, journey event and notification.
  **Migration required:**
  `supabase/migrations/20260921100000_listing_feedback_dropoff_reasons.sql`
  widens the listing-feedback reason set.

#### 20 September 2026

- **An expanded journey leads with the stage it is filed under.** Inside a
  stage group, opening a journey now shows the items resting on that stage
  first, ringed in the stage colour, and folds the items at other stages
  behind an "N more at other stages" control, on web and mobile. A buyer
  filed under Negotiation/Token because of one property no longer opens to
  five New Inquiry rows above it.
- **Journey list is readable again.** A stage header now expands and
  collapses its rows; focusing on one stage is a separate "Only this stage"
  control, an empty focused stage says so and offers every stage back, a
  search runs inside the focused stage, and on web the focused stage lives in
  the address so a reload keeps it. Journeys hidden on this device are
  counted next to the Active tab with a tray that can show them one at a time
  or all at once, instead of a strip at the foot of the list. Rows stop
  repeating the stage they are grouped under and show "N in the race" (grey
  at nothing) plus when they last moved; the actions menu holds full screen
  and open-as-page for everyone; drag handles appear only under Manual order;
  the toolbar and stage headers stay pinned while scrolling; the list clears
  the floating Copilot and Help buttons; subtitles and pills are larger and
  brighter; name tags truncate. The Deals page no longer repeats the Journey
  lede, the "Stages follow the Board" label is now an "Edit stages on the
  Board" link, and the top bar's duplicate AI Assistant button is gone (the
  sidebar item and floating button remain). Mobile gets the same stage
  collapse, focus control, empty state and race count.
- **Captured shares can be reviewed on mobile.** A journey card's
  "N captured" count is now a chip that opens the same Captured tray the
  web journey has: each auto-captured WhatsApp share can be shown on the
  journey, all can be shown at once, or one can be removed after an inline
  confirmation. Until now the mobile count was read-only and the hidden
  items could not be reached at all.
- **Tap a stage to focus on it.** Selecting a stage card on the Journey
  list, on web and mobile alike, hides the other stage cards and
  highlights the selected one in its stage colour; selecting it again
  brings every stage back. Switching mode or view also clears the focus.
- **The Copilot button no longer covers the last journey row.** The
  Journeys list pads its bottom by the floating button's real height and
  offset, so the move, convert and notes icons on the final row scroll
  clear of it.

#### 19 September 2026

- **Mobile contact actions scroll sideways.** The Call, WhatsApp, Inbox,
  To Engine and other buttons on a contact now sit in one horizontal strip
  that scrolls instead of wrapping into rows, so more actions fit without
  pushing the contact details down the screen.
- **WhatsApp number-change notices now exclude new contacts.** The
  automatic precursor and the notify-recent-contacts action only address
  contacts whose one-to-one thread contains a message from before the
  number switch; a fresh portal lead no longer receives an irrelevant
  announcement about a number they never used. **Migration required:**
  `20260919143100_pre_switch_number_change_audience.sql`.
- **Buyer requirements resume after the bot resumes a thread.** The
  qualification listener now follows the latest outbound sender instead
  of staying muted whenever any of the last six messages came from an
  agent. A later bot reply hands the thread back to automation, while a
  later agent reply still keeps the bot quiet.
- **WhatsApp: stop retrying contacts capped by Meta error 131049.** Delivery
  failures now keep the original message intact and appear as a friendly status
  on web and mobile. A recipient-level 24-hour cooldown suppresses only
  Marketing templates, queued property alerts wait without consuming retries,
  Utility templates remain eligible, and any reply from the contact clears the
  cooldown. **Migration required:**
  `20260919150000_whatsapp_marketing_suppression.sql`.
- **Contacts: share the property portal link from a contact.** A new
  "Share Portal" action on the contact record (web and mobile) drafts a
  WhatsApp invite to the account's portal, opened on the contact's
  recorded area, property interest and buy/rent intent and attributed to
  them in Pulse. The message tells the buyer to search and filter for
  properties matching their requirements, shortlist the ones they like
  and send the enquiry from the portal so the agent can take it from
  there. It goes out from the business number (free text inside the
  24-hour window, the approved property selection template with a
  portal button outside it) or opens in the agent's personal WhatsApp,
  which notes the share on the contact's timeline.
- **Deals: one stage vocabulary for the journey and the board.** Journey
  stages are now mirrors of the pipeline's stages, so a buyer's map and
  the Kanban read the same names in the same order, and the journey's
  separate stage editor is gone in favour of the Board's pipeline
  settings. A converted deal and its journey branch stay on the same
  stage whichever one you move, and moving a branch into Negotiation/
  Token or later opens its closing record on that stage, asking for the
  brokerage first exactly as the board does — on the web journey, on
  the mobile journey (a new "Move to stage" action per branch) and from
  the WhatsApp closing card. A pipeline stage with journey items on it
  can no longer be deleted. **Migration required:**
  `20260919120000_journey_stages_mirror_pipeline.sql` and
  `20260919120200_pipeline_stage_delete_guard.sql`, then
  `20260919120050_journey_deal_sync_same_pipeline.sql` and
  `20260919120100_journey_stages_backfill.sql` once the app is updated.
- **Deals: the closing record starts itself.** Moving a deal into
  Negotiation/Token or any later stage (except Closed Lost) now seeds
  the standard milestones on the spot, whether the move comes from the
  board, the record's stage picker or the mobile app, since all three
  go through the same deal route. The Records tab lists closing records
  only, so the "Not yet a transaction" badge and the manual "Add
  standard milestones" button are gone; a pipeline deal that has not
  reached the closing stretch lives on the Board.
- **Deals: one place for the board, the journeys and the records.**
  Pipelines (which lived under Automations), Journey and Transactions
  were three pages describing the same deal cycle. They are now three
  tabs of a single **Deals** entry: Board, Journey and Records. The
  old addresses still work and carry their links across, Automations
  keeps Flows and Analytics only, and the Groups entry is named
  WhatsApp Groups so it no longer reads as part of the deal cycle. The
  mobile Deals screen gains Board and Records segments and a Journey
  button.
- **WhatsApp qualification: "More site" gets more sites.** A lead who
  answered a shortlist with "More site" was read as asking for a bigger
  plot, re-asked the budget question they had answered a day earlier, and
  then told nothing fits. Three fixes. A request for more listings ("more
  site", "any other options?", "anything else?") is now its own route:
  the bot sends the next listings the share ledger says the lead has not
  seen, or says that is everything that fits, with nothing filed and no
  question asked. The ladder reads what it has already asked off the
  whole thread rather than the last six messages, so a rung is never put
  twice. And relative size feedback ("bigger", "lesser dimensions") is
  anchored after the merge with the saved brief, so the bound it clears
  stays cleared — the merge had refilled it and stored a 2,824–2,400
  sq.ft. band nothing could satisfy. "More" only reads as a size signal
  before a measure word (area, extent, dimensions, sqft), never before
  "site" or "plot".
- **Transactions: the index reads like a closing record.** Rows are
  headed by buyer and property (unit number first) with the deal's own
  title demoted to a second line, so a requirement-style pipeline title
  no longer stands in for the transaction. A pipeline deal that was
  neither converted from a journey nor given milestones is marked
  **Not yet a transaction**, and the row offers "Add standard
  milestones" to start the checklist. The stage chip on the workspace
  header is now a stage picker: a lost or won deal can be moved back to
  an active stage without leaving the workspace, through the same call
  the pipeline board makes, and it asks for brokerage before a closing
  stage exactly as the board does. Web and mobile alike.
- **Auto-reply from a retired WhatsApp number.** A saved number that is no
  longer live still receives messages (it shares the WhatsApp Business
  Account), and the webhook used to drop them unseen. Each saved number in
  Settings → WhatsApp → Saved numbers now has an "Auto-reply" switch: with it
  on, a message to that number gets a reply from that number pointing at the
  live one, with the business name, the new number and a tap-to-chat link
  (or a custom message with `{{business_name}}`, `{{new_number}}`, `{{link}}`),
  at most once per sender per day. The inbound message reaches the account
  owner as an in-app and push notification linking to the contact. The switch
  cannot be turned on for the live number and clears when the number goes
  live again. **Migration required:**
  `20260919043000_whatsapp_retired_number_autoreply.sql`.
- **Matching: a single stated plot size now admits the larger corner
  sites.** "60x40" is filed as exactly 2,400 sq.ft., and the size gate
  dropped the 3,114 sq.ft. corner sites in the same layout as a miss. A
  single stated figure is now read as the size the buyer has in mind
  rather than a band: plots up to 35% larger stay in as near-fits, ranked
  below exact fits and below the within-10% near-misses, while smaller
  plots and anything beyond that headroom are still excluded. A stated
  band ("2,000–2,400 sq.ft.") and the "smaller"/"bigger" feedback anchors
  keep their strict caps. The order holds even when a full brief clamps
  every plot's score at 100: the size fit breaks that tie.
- **Matching: a stated plot type now matches plots, and the locality a
  buyer names comes first.** A lead who asked for a 60x40 site in Vijaya
  Bank Layout was sent a 10 BHK building, a villa in HSR Layout and a house
  in Koramangala while four plots in the layout sat unmentioned. The engine
  had no subtype group for "Residential Plot" or "Residential Land", the
  labels the extraction files, so a plot seeker's type fell back to the
  residential category and every house within radius tied with the plots.
  Both labels now map to the plot group, so houses are excluded for a plot
  seeker. Locality names are read with spelling slips allowed — one
  character per stem, a transposed pair, or a name fused into one word
  ("Vijayanbank layout") — in the stated areas, the excluded areas and the
  listing's own fields. Naming a locality now outranks being within radius
  of it: every buyer-facing shortlist (the qualification reply, the
  on-demand match reply, digests and the buyer portal) leads with the
  listings in that locality, plots before houses for a plot seeker, and
  only then nearby listings; a listing there in the buyer's stated sector
  stays in the list past a type mismatch, at the end. Being in the named
  locality is a location match whatever the listing's coordinates say. The
  on-demand match reply now records what it sent in the share ledger, so
  the qualification reply minutes later no longer repeats the enquired
  listing.

#### 18 September 2026

- **Number-change notice.** A new Utility engine template,
  `contact_number_update`, tells a contact that the brokerage now messages
  from a different WhatsApp number. After a switch in Settings → WhatsApp the
  connection tab shows a "Number changed" card for seven days: one tap sends
  the notice to every contact active in the last N days (7 by default, up to 30) who has not been told, and for those seven days the first routine
  message to any other contact is preceded once by the same notice. Free-form
  inside the contact's 24-hour window, the approved template outside it; a
  ledger keeps each contact to one notice per number. The template is offered
  under "templates the Engine sends" in every product language.
  **Migration required:** `20260918200000_whatsapp_number_change_notices.sql`.
- **WhatsApp registration state now comes from Meta.** Saving a number without
  a PIN used to record it as registered on trust, so a number Meta had never
  registered (for example one whose display name was declined) showed
  "Registered" while WhatsApp still said "Invite to WhatsApp". The save, the
  Verify with Meta probe, and a saved-number switch now read Meta's platform
  and display-name status, record the real state, and say what to fix.
- **Saved WhatsApp numbers.** Settings → WhatsApp now keeps every Official API
  number an account has connected, with its encrypted token and Meta
  registration state, in a "Saved numbers" card. Switching the live number is
  one click: no token re-entry, no two-step PIN, no re-registration. Only one
  number is live at a time; messages to the others are not delivered to
  ConvoReal until they are switched back. A number saved by another account,
  live or not, can no longer be claimed. `whatsapp_config` stays the single
  live row every consumer reads. Web only for now — the WhatsApp connection
  screen has no mobile counterpart (see `FEATURE_ROADMAP.md`).
  **Migration required:** `20260918190000_whatsapp_number_profiles.sql`.
- **Transaction Workspace (Phase 3): published updates.** From a deal's new
  Updates tab, compose an update for the buyer side, the seller side or all
  stakeholders from the milestones and timeline entries that side may already
  see, preview it per recipient, and publish it as a durable snapshot: the
  record cannot be edited afterwards, and a correction is a new update that
  names the one it replaces. Each recipient is reached through the business
  number (free-form inside their 24-hour window; the approved Purchase
  progress template to a buyer outside it, with their private link following
  their reply), through the agent's own WhatsApp as a hand-over the app never
  sends, or by link only. Sent, opened and acknowledged are recorded
  separately per recipient, and the stakeholder portal gains an Acknowledge
  action. Web and mobile at parity. **Migration required:**
  `20260918050000_transaction_workspace_updates.sql` and
  `20260918050100_transaction_workspace_update_events.sql`. (#903)
- Honor the Helper's active UI language (#902)
- **Retain every portal ad ID mapped to a property.** Reposted or refreshed ads
  from the same portal no longer replace one another and reappear forever in
  the mapping queue; all retained IDs continue to resolve future leads exactly.
  **Migration required:** `20260918160000_portal_listing_aliases.sql`.
- **Transaction Workspace (Phase 2): stakeholders and private links.** A deal
  now lists its stakeholders (buyer, seller, advocate, banker, broker,
  witness) by side, and each buyer- or seller-side person can be handed a
  private link that shows only what their side may see: milestones, timeline
  entries and documents each carry a visibility (internal only by default),
  financials and internal notes never appear, and photos open with the
  viewer's name watermarked. Links expire (24 hours, 7 or 30 days), can be
  revoked, count every open in SQL, and log each open and document fetch;
  a sensitive link can require a one-time code sent by email, checked at
  most five times. Nobody outside the brokerage gets a login. Web and mobile
  at parity, including the per-link access log. **Migration required:**
  `20260918030000_transaction_workspace_stakeholders.sql`,
  `20260918030200_deal_share_view_counter.sql` and
  `20260918030100_transaction_workspace_share_events.sql`. (#900)
- Make the audit timestamp test independent of the machine's timezone (#899)
- Fail the build when CHANGELOG.md stops being readable text (#898)
- Restore CHANGELOG.md as readable markdown (#897)
- **Transaction Workspace (Phase 1).** A Journey converts into a deal's closing
  record: overview with internal-only financials, an immutable event timeline,
  reusable milestones kept separate from pipeline stage moves, deal-linked
  tasks, and a document folder with a forward-only lifecycle. Web and mobile at
  parity; code identifiers stay `deal_*`. Decisions are recorded in
  `docs/transaction-workspace.md`. **Migration required:**
  `20260918010000_transaction_workspace.sql` and
  `20260918010100_transaction_workspace_stage_events.sql`. (#896)
- **One-tap portal mapping confirmation.** When an unmapped portal ad already
  has a guessed property, the agent accepts that mapping in one tap on web and
  mobile, with a separate path to choose a different property. (#895)
- Guard the property-ask chat's scroll against a missing scrollTo (#894)

#### 17 September 2026

- **Requirement account shares.** Buyer requirements are shared directly between
  agent accounts, with verified in-app sharing and responses on web and mobile,
  plus independent edit and delete controls for saved buyer briefs. **Migration
  required:** `20260917131000_requirement_account_shares.sql` and
  `20260917133000_requirement_account_share_indexes.sql`. (#893)
- Fix mobile chat optimistic send feedback (#892)
- Preserve dial prefixes and offer WhatsApp channels (#891)
- Show enquired contacts on property details (#890)
- Clarify journey stage notes (#889)
- Default buyer intent and add Bengaluru market zones (#888)

#### 16 September 2026

- Send accurate property status notifications (#887)
- Fix filtered showcase result sharing (#886)
- Add clear-all controls to public showcase shortlist (#885)
- Fix locality nearby search selection (#884)
- Fix dotted locality search and share property shortlists (#883)
- Include Google Maps in property share templates (#882)
- Fix LeadBot crash when Element.scrollTo is unavailable (#881)
- Fix false 16 MB limit for Premium video uploads (#880)
- Fix calendar correction timezone shift (#879)
- Allow 100 MB walkthrough uploads on paid plans (#878)
- Fix property location from Google Maps pins (#877)
- Consolidate the uploaded invoice into the deal document folder (#876)
- Fix Redis rate-limit cold-start fallback (#875)
- Fix Helper navigation to the deal folder (#874)

#### 15 September 2026

- Fix public showcase links caching zero results (#873)
- **Journey stage notes on every stage.** Every configured stage takes an
  append-only note before or after it is reached; the latest note shows in the
  stage rail and the full history keeps its stage snapshot, author and time.
  (#872)
- Prevent false requirement save timeouts (#871)
- Record reasons when closing inbox leads (#870)
- Fix unhandled clipboard rejection on co-broker reshare copy (#869)
- Preserve contact RLS in Journey summaries (#868)
- Aggregate Journey overview safely in Postgres (#867)
- Load complete Journey history and keep notes readable (#866)
- Fix Journey mobile parity and stage-note integrity (#865)
- Restrict Journey table privileges (#864)
- Organize journeys by stage, outcome and notes (#863)
- Add a per-invoice GST toggle and correct AGENTS.md's codebase figures (#862)
- Add brokerage invoicing and the deal document folder (#857)
- Defuse the dated calendar test that starts failing on 15 Sep 2026 (#861)
- Guard the showcase share link's clipboard write (#858)
- Pin the reschedule-dedup test's old-appointment date (#860)

#### 14 September 2026

- Say why a signup was refused instead of "Database error" (#856)
- Keep contact budget band tags in step with the budget (#855)
- Fix greeting card fallback after image timeout (#854)
- Prevent greeting card generation from failing compose (#853)
- Add personal WhatsApp option for occasion greetings (#852)
- Retry transient WhatsApp configuration reads (#851)
- Select individual contacts for occasion greetings (#850)
- Add actual close date and invoice uploads to deals (#847)
- Capture contact budgets as an amount and a unit (#849)
- Close final tenanted matching edge cases (#846)
- Ignore generic budget questionnaires in buyer qualification (#848)
- Send alert consent as interactive WhatsApp buttons (#845)
- Fix occasion greeting generator startup failure (#843)
- Harden tenanted-only matching evidence (#844)
- Guard calendar product invariants (#837)
- Add tenanted-only buyer matching and alert consent nudge (#836)
- Fix calendar reschedule idempotency and name matching (#835)
- Fix calendar participant reminder audience (#834)
- Show upcoming appointments and tasks on mobile calendar (#833)
- Fix WhatsApp calendar reschedule corrections (#832)
- Retry transient WhatsApp contact lookups (#831)
- Fix portal lead property context replies (#830)
- Prevent incorrect buyer follow-up deliveries (#829)
- Send matching buyer alerts in real time (#828)
- build(deps): bump @dagrejs/dagre from 3.0.0 to 3.1.1 (#718)
- build(deps): bump actions/setup-go from 6 to 7 (#716)
- build(deps): bump actions/cache from 4 to 6 (#715)
- chore(deps): bump actions/upload-artifact from 4 to 7 (#714)
- chore(deps-dev): bump the dev-dependencies group across 1 directory with 7
  updates (#798)
- fix(mobile): redirect expired sessions to login (#802)

#### 13 September 2026

- Add omnichannel document approvals and improve chat matching (#827)
- Show contact and inventory audit dates (#826)
- Clarify unchanged WhatsApp listing edits (#825)
- Track showcase search queries in Pulse (#824)
- Store WhatsApp tenant updates in structured rent roll (#823)
- Make brokerage paid the terminal deal outcome (#822)
- Fix location-only buyer refinements (#821)

#### 12 September 2026

- Make inventory WhatsApp shares scope aware (#820)
- Keep property context in buyer broadcasts (#819)
- Fix agent inventory digest buyer details (#818)

#### 11 September 2026

- Clarify Helper web and app handoffs (#817)
- Add actionable Helper links and voice input (#816)
- Fix commercial plot intake and mobile road width (#815)
- Fix buyer match showcase URLs (#814)

#### 10 September 2026

- Fix event close replies falling into property search (#813)

#### 9 September 2026

- Fix per-sqft buyer budget extraction (#812)
- Keep WhatsApp AI replies in the buyer's language (#811)
- Add invite-to-reshare property onboarding (#810)
- Allow PDF uploads for land sketches (#809)
- Add still-considering follow-up disposition (#808)
- Add property linking from contact details (#807)
- Fix exact contact search ranking (#806)
- Add periodic property portal expiry reminders (#805)
- Fix PDF guide display under security headers (#804)
- Add feature-wise onboarding help centre (#803)

#### 8 September 2026

- Reconcile and retry mobile property share fan-out (#801)
- Fix mobile sharing from historical listing audiences (#800)

#### 7 September 2026

- Add contextual property availability check (#799)
- Fix Pulse attribution for Engine property shares (#797)
- fix(copilot): add copy controls and repair desktop handoff (#796)
- fix(copilot): guide listing audience sharing before add-property tours (#795)

#### 6 September 2026

- Add agency showcase web address to onboarding guide (#794)
- Fix mobile map E2E cleanup (#793)
- Focus showcase map from shortlist and allow collapse (#792)
- Fix blank showcase maps, scrolling and bookmark hover text (#791)
- Let agencies choose among three showcase designs (#790)
- Select named showcase properties in the enquiry browser test (#789)
- Keep the floating assistant above showcase shortlist actions (#788)
- Add showcase shortlist and combined property enquiries (#787)
- Handle matching agent and agency names in inventory UI test (#786)
- Show who added a property to their inventory on web and mobile (#785)
- Personalize invites with waiting inventory (#784)

#### 5 September 2026

- Personalize top property inventory shares (#783)
- Add category-aware inventory detail replies (#782)
- fix: share-feedback-followups queried nonexistent messages columns (#781)
- Add property interest follow-up action (#780)

#### 4 September 2026

- Make the web AI Assistant easy to find (#779)

#### 3 September 2026

- Serve selected property details within buyer budget (#778)
- Serve corrected buyer requirements before alerts (#777)

#### 2 September 2026

- Refresh mobile implementation status (#776)
- Align Copilot migration version (#775)
- Add confirmed Copilot actions (#773)
- Fix and expand onboarding guide PDF (#774)
- Align Copilot migration history timestamp (#772)
- Add indexed Copilot entity references (#771)
- Add listing duplication for same-society inventory (#770)
- Update onboarding guide with visual workflows (#769)

#### 1 September 2026

- Show invited team members a role-appropriate welcome (#768)
- Add shareable quick-start guide to onboarding and invites (#767)
- Flag property listings within 100m as probable duplicates (#766)

#### 31 August 2026

- Include developers in the new-listing alert audience (#764)
- Make "keep me posted" actually subscribe the lead, and offer the catalogue
  (#763)
- Stop re-asking a lead what we already know, and re-offering what they were
  sent (#762)

#### 30 August 2026

- Let an agent unmap a portal ad from the wrong listing (#761)
- Lock seller replies to the sender's language (#760)
- Do not drop an inbound message whose contact has no profile (#759)
- Document the Sentry DSNs the mobile, worker and ingress builds need (#758)

#### 26 August 2026

- Improve Calendar task status and participant check-in (#756)
- Fix opencode workflow model (#757)
- Check with participants before closing calendar tasks (#755)

#### 25 August 2026

- Fix false portal drift alerts for plot and built-up area (#754)
- Treat a rate-limited property share as a wait, not a failed send (#753)
- Fix property shares reported as failures while still sending (#752)
- Render personalized invite text directly in OG image (#751)
- Restore serverless-safe cached invite images (#750)
- feat(inventory): search the audience picker, and say what it selected (#749)
- Fix personalized invite images in WhatsApp previews (#748)
- Send the inventory update template from the phone (#747)
- Serve the inventory digest from the API so mobile can send it (#745)
- Fix production invite preview image rendering (#746)
- Personalize and securely resend beta invites (#744)
- Restore readable mobile showcase cards (#743)
- Bring the three-step showcase share to mobile (#740)
- Open beta invites in the typed WhatsApp contact (#742)
- Bind beta invites to a verified WhatsApp number (#741)
- Enable privacy-safe production error monitoring (#739)
- Revamp showcase sharing into a three-step flow (#738)
- Fix showcase share crash and scope shares to the active search (#737)
- Keep selected-contact sharing visible on property details (#736)
- Fix Property Edit keyboard focus scrolling (#735)
- Add contact inventory sharing and WhatsApp invites (#734)
- Add mobile Calendar to-do editing (#733)
- Add event editing and participant notifications (#732)
- Stabilize production AI billing smoke balance (#731)
- Run production AI smoke after workflow changes (#730)
- Fix production AI smoke configuration (#729)

#### 24 August 2026

- Restrict public business profile writes to admins (#728)
- Complete multi-turn property visit booking from WhatsApp (#727)
- Make public business profile copy customizable (#726)
- Confirm properties before orchestrating lead follow-up (#725)
- Secure beta invite issuance (#724)
- fix: soften desktop showcase 3D motion (#723)
- Preserve pending lead context on clarification (#722)
- Assert automatic inventory sync at dashboard login (#713)
- Use a valid listing source in inventory E2E fixture (#712)
- Run inventory E2E in the configured protected environment (#711)
- Add E2E coverage for agent inventory sharing (#710)
- Share inventory across agent accounts (#709)

#### 23 August 2026

- docs(agents): CREATE OR REPLACE on an existing function is not an additive
  migration (#708)
- docs(agents): opening the PR and applying the migration are not optional
  (#707)
- feat(onboarding): add guides for recent features (`12bb5408`)
- feat(inventory): share a listing with another listing's audience in one click
  (#705)
- feat(chatbot): hold new-listing pitches until the date a client named (#704)
- feat: add company and desktop showcase designs (#703)
- fix(chatbot): stop answering someone else's question, and stop re-sending
  (#702)
- feat: add multi-location property filters on mobile (`1d0bc0ed`)
- test: expand mobile development-build E2E coverage (#648)
- feat: replace showcase tilt with mobile flip deck (#700)
- chore: align showcase migration history (#699)
- feat: add agent showcase styles and 3D transitions (#697)
- feat: share journey drop feedback with owners (`5b611929`)
- feat: add showcase multi-location filter (`3ef2c4a7`)

#### 22 August 2026

- feat: add scoped WhatsApp bot rule book (#695)
- fix(chatbot): offer a candidate only when the book actually names one (#694)
- fix(mobile): stop retrying analytics timeouts (#693)
- fix(mobile): recover responsive analytics screens (#692)
- fix(whatsapp): deliver propertyless follow-up check-ins (`a0d8e239`)
- fix(whatsapp): prevent expired draft sessions from eating template button taps
  (#690)
- feat(chatbot): offer the contacts a forwarded chat points at (#689)
- fix(chatbot): a buyer's brief is demand, not a listing (#688)
- feat(chatbot): file the requirement a forwarded reply states (#687)
- feat(chatbot): hear the answer to "who is this client?" (#686)

#### 21 August 2026

- fix(contacts): a stated property interest is an enquiry (#685)
- feat: 30-minute property share feedback loop (#684)
- refactor(matches): one match row component per surface (#683)
- feat(matches): show what each matched contact enquired about (#682)
- fix(mobile): make matched-contact multi-select discoverable (#681)
- feat(showcase): add agency services and articles sections (#678)
- fix(mobile): collapse the matching contacts section and scroll it in place
  (#680)
- chore(whatsapp): script the location_reveal template edit (#679)

#### 20 August 2026

- feat(contacts): give the contact form a buy-or-rent field, web and mobile
  (#677)
- feat(whatsapp): ask buy-or-rent as a rung of the qualification ladder (#676)
- feat(showcase): keep the intent the visitor taps (#674)
- feat(whatsapp): carry the property into the location_reveal template (#675)
- fix(mobile): drop the map marker on the same pin the other surfaces use (#673)
- feat(matching): derive Sale/Rent intent from enquiry history (#672)
- fix(location): one map pin everywhere, property details with the reveal (#671)
- feat(sweep): exclude owner-side contacts (#670)
- Address clients with selected salutations (#669)
- fix(migration): drop the kind CHECK before writing the new kind (#668)
- refactor(sweep): collapse no_deal and missing_next_step into one gap (#667)
- fix(sweep): never auto-apply a number read out of yesterday's thread (#666)
- ci(mobile): bundle with expo export so unresolvable imports fail before merge
  (#665)
- fix(mobile): port resolveRequirementSource so the OTA bundle builds (#664)
- feat(sweep): daily 6am read-back over yesterday's conversations (#663)
- feat(whatsapp): handle property disinterest with factor deep dive and typing
  prompt (#662)
- fix(qualification): gate enquired property by stated budget and add disparity
  pivot reply (#661)
- fix(calendar): support contextual schedule replies with outcome recording and
  contact-linked follow-up meetings (#660)

#### 19 August 2026

- Capture personal WhatsApp agent sends in journey events and backfill history
  (#659)
- feat: move contact requirements into dedicated tab (#658)
- Capture personal WhatsApp sends in journey timeline (#657)
- test: add compound notify + reminder follow-up regression coverage (#656)
- Stabilize E2E template and follow-up regressions (#655)
- Handle compound notify intents with contact WhatsApp updates (#654)
- Capture personal WhatsApp journey sends in timeline (#653)
- Fix showcase agricultural matching and ensure buyer showcase link closeout
  (#651)
- Add inventory search clear controls (#649)
- Fix duplicate grouping and dismiss API validation (#647)
- test: add release gate E2E workflow (`c6d45d85`)
- fix(outreach): stop pulling sharp into the outreach-followups cron bundle
  (#645)
- build(deps): bump dorny/paths-filter to v4 (#644)
- chore(deps): bump lucide-react to 1.28.0 (#643)
- build(deps): bump actions/setup-node to v7 (#642)
- build(deps): bump actions/checkout to v7 (#641)
- chore(deps): update and pin Supabase clients (#640)
- chore(deps): bump date-fns to 4.4.0 (#639)
- Restore Starter caps with RLS-safe entitlements (#638)

### Changed

- **Mobile visual foundation is consistent across appearances and foldable
  widths.** Light and dark now share one brand typography pairing — Plus
  Jakarta Sans for display hierarchy, Inter for dense CRM copy — so changing
  appearance no longer changes text metrics or card layouts. Low-emphasis
  controls in light mode have stronger contrast, the floating tab and
  favourites bars cap their width on unfolded devices, and Properties adapts
  to two columns from 640pt and three from 960pt with matching loading cards.
  Inbox and Contacts now cap dense lists at a readable 760pt; narrow Inbox
  surfaces the three everyday filters first, while narrow Contacts separates
  requirement filters from lifecycle segments. More uses paired settings
  columns from 720pt so foldables no longer stretch one long menu across the
  full display. On iOS, floating navigation, favourites, sticky property
  actions, chat composition and opt-in blurred cards now use native Apple
  system materials, and the chat composer clears the home indicator.

### Added

- **Walkthrough video upload is available directly in both property editors.**
  Web and mobile now accept the same MP4 walkthrough used by WhatsApp intake
  (maximum 16 MB), attach it to the property showcase, and reuse the existing
  unlisted YouTube auto-upload queue. Replacing a video clears stale YouTube
  state before the new upload is queued. Bucket-relative videos from WhatsApp
  are also resolved correctly for playback, YouTube upload and removal. No
  migration is required.

- **Match Radar can include fresh contacts and learn from confirmed replies.**
  New-listing cards on web and mobile can search and add existing live Buyers
  or Agents who were not in the computed match set; manually added rows are
  labeled and never treated as a match or a learning signal. The send route
  rechecks account access, lifecycle, requirement status and WhatsApp consent
  before delivery. Every delivered property is now recorded in the share
  ledger and followed by one-tap Interested / None fit feedback when the chat
  window permits it (or after the recipient replies to the alert template).
  Only those confirmed replies feed learning: rejected listings stay out of
  both Radar directions, and a mismatch answer asks for the corrected budget,
  location, type or size so the contact's saved requirements drive later
  matches. No migration is required.

- **An over-size brochure now yields its contents instead of failing.**
  The listing details, floor plans and photos are extracted and kept; only
  the file itself is dropped, and the WhatsApp reply says so — naming the
  size, the limit, and what was kept — rather than reporting a bare
  failure. A brochure's worth to a listing is what is in it, and that part
  is a fraction of the size. Applies to a PDF that opens a draft and one
  forwarded into an open draft alike, and to non-PDF documents too.

- **Floor plans, pinned per floor** (**migration required**: `285`). A new
  `properties.floor_plans` array holds one plan drawing per floor — floor
  label, image, area and notes — for any property type, and
  `floor_tenancies` rows gain an optional `floor_plan` so a commercial
  rent-roll floor keeps its layout beside its tenant. Editable at full
  parity on web and mobile — a Floor Plans editor plus an Attach/Replace
  control on each rent-roll row — and shown on the property view of both.
  Brochures forwarded to the WhatsApp intake bot fill it in themselves:
  the parser names the floors it sees plans for and the extractor pins
  each drawing to the page that captions it, leaving a floor empty
  rather than guessing.

### Fixed

- **Property tags now participate in buyer search and matching.** Areas of
  interest, named projects, and requirement text can find an internal listing
  tag such as `LOTUS`, including in Match Radar and mobile property matches.
  Tags remain internal and are never exposed on the public showcase. No
  migration is required.

- **Mobile loading and Property Edit inputs stay fully visible.** The startup
  loader renders the complete ConvoReal wordmark without the font-timing mask
  that could clip its final letter. On Android, the Property Edit form now
  reduces its scroll viewport when the keypad opens so the focused property
  field remains above it. No migration is required.

- **HOT now means the buyer replied.** Portal imports, property matching,
  enquiry linkage and outbound messages no longer qualify a contact as HOT.
  Any inbound buyer reply can upgrade an unset temperature, while an agent's
  explicit HOT, COLD, Not Responding or Dead judgement remains untouched.

- **Android OTA exports resolve the property plan/sketch labels reliably.**
  The native editor now reads its display copy from the mobile bundle instead
  of a web-only runtime alias, so Metro can publish land-sketch support.

- **Property editors now ask for fields that fit the selected property type.**
  Land listings use a direct Add Sketch action and Land Sketches gallery on
  web and mobile instead of floor-plan terminology; commercial and industrial
  land no longer show rental-income or rent-roll fields. Penthouses no longer
  ask for parcel dimensions, Floor No. is limited to units inside a building,
  and Total Floors is editable on mobile for apartments and other constructed
  assets. Switching types also clears incompatible hidden area/floor values.
  No migration is required.

- **“Show Properties” now starts with the property the lead enquired about.**
  An available portal enquiry is pinned ahead of matching alternatives even
  when the buyer has not completed a wider brief, while an unavailable one is
  named explicitly before alternatives are offered. Qualification also retains
  the property type, budget, area and project facts already present on the
  contact, so a reply such as “2.5–3 Cr, KR Puram” no longer triggers a repeat
  question asking whether the buyer wants a villa. No migration is required.

- **A brochure over 10 MB could not be uploaded at all** (**migration
  required**: `285`). The `property-documents` bucket was capped at 10 MB
  (migration 058), so a 33 MB developer PDF forwarded to the WhatsApp
  intake bot was rejected by storage and reported only as "Failed to
  upload document. Please try again." — advice that could never work, on
  a draft that went on showing "Documents: 0 attached". The ceiling is
  now 100 MB on the bucket — but the **effective** ceiling is the lower of
  the bucket limit and the project-wide upload limit, so on a Supabase
  free plan it is 50 MB. Measured, not assumed: 50 MB uploads, 51 MB is
  refused with `EntityTooLarge`. `DOCUMENT_SIZE_LIMIT` is 50 MB to match,
  on every surface, and storage's own refusal is now reported as a size
  problem rather than as advice to retry. Raise the constant to 100 MB
  once the project's upload limit is lifted past it — nothing else needs
  to change.

- **PDF floor plans were silently skipped.** Image extraction read only
  `/DCTDecode` (JPEG) streams, which is what photographs use; line art —
  floor plans, site plans, elevations — is almost always `/FlateDecode`,
  so plans present in the file were never found. The extractor now
  inflates and un-predicts those streams too, and tells drawings from
  photographs so each can be filed where it belongs.

- **A PDF sent into an open draft was filed but never read.** Only a PDF
  that _started_ a draft had its images extracted; one forwarded into a
  session already in progress was stored as a document and nothing more.
  Both paths now get the same treatment, and the confirmation says what
  the brochure yielded.

- **Two more contact notes that never saved.** The forwarded-chat reply
  and inbox check-in reply handlers (`src/lib/journey/client-response.ts`)
  both omitted the NOT NULL `account_id`, so their note insert was
  rejected and only logged. Found by auditing every `contact_notes`
  write after the same bug turned up in the greetings dialog; no other
  call site is affected.

- **`DATABASE_SCHEMA.md` and `AGENTS.md` §12 corrected.** The schema doc
  described `contact_notes` as having `author_id` and `content`; the
  real columns are `user_id` and `note_text`, and code written against
  the documented names is rejected at runtime — which is how the two
  bugs above were written in the first place. The CI note claimed
  `build` never runs on pull requests; it runs whenever a PR adds or
  renames a route, `next.config.ts`, or `ci.yml`.

### Added

- **WhatsApp marketing consent is visible and settable per contact**, on
  web (the contact editor, under Preferred Update Channel) and on mobile
  (the contact screen, same place). Until now `buyer_alerts_consent` was
  written only by the contact's own STOP/START ALERTS reply, the buyer
  portal, the public requirements form and mark-dead — an agent could
  neither see it nor record what a client told them on a call. Three
  states, each with what it means for sends: Not asked yet, Opted in,
  Opted out. Moving someone to Opted out is always allowed; moving them
  _off_ Opted out undoes a refusal they made themselves, so it takes an
  explicit confirmation (`PATCH /api/contacts/[id]/consent` returns
  `CONSENT_OVERRIDE_REQUIRES_ACK` until acknowledged). Every agent-side
  change writes a dated, attributed line to `contact_notes`, because
  consent is a compliance record and "who changed this, and when"
  is the question that gets asked about it.

### Fixed

- **A greeting composed twice could carry the wrong card.** Composing
  again with the image toggle off — or after an image failure — left the
  previous occasion's artwork attached, so the saved greeting could go
  out with a Diwali card on a New Year message. Both surfaces now
  replace the card state on every compose instead of merging it.

- **The opted-in count is aggregated in SQL** (**migration required**:
  `284_alerts_consent_counts.sql`). Both greeting send dialogs counted
  opted-in contacts with a client-side `count: 'exact'` — a real
  `COUNT(*)` over the account's contacts on every open, on every device,
  which AGENTS.md §2.6 forbids. It now goes through
  `account_alerts_consent_counts()`, a `SECURITY DEFINER` function
  guarded by `is_account_member()`, served by
  `GET /api/contacts/consent-counts` and shared by both surfaces.

- **Editing a greeting works on mobile.** The card offered Send and
  Delete but no Edit, so a typo meant deleting and recreating — while
  the web card had had the action all along.

- **The AI greetings dialog never actually logged its sends.** Its
  `contact_notes` insert used a `content` column that does not exist
  (the column is `note_text`) and omitted the NOT NULL `account_id`, so
  every insert failed into a `catch` that only logged to the console.
  Found while adding the consent audit trail, which writes to the same
  table.

- **Occasion greetings on mobile.** The Greetings surface now exists on
  both platforms (§2.8): More → Marketing → Occasion greetings lists the
  account's greetings, composes one with the AI (occasion, tone, optional
  guidance, card image), and sends it to all contacts or by tag, with the
  same strict opt-in toggle and opted-in count the web dialog offers.
  Nothing about the feature is re-implemented natively — the screen is a
  client of the same `/api/greetings/*` routes. The occasion calendar in
  particular is **not** copied into the app: festival dates shift every
  year and a copy inside an installed build would go stale, so the new
  `GET /api/greetings/occasions` serves it from
  `src/lib/greetings/occasions.ts`, the module the web imports directly.

- **Occasion greetings** (**migration required**:
  `283_occasion_greetings.sql`). A "Greetings" tab on `/broadcasts`: pick
  an upcoming occasion (Ganesh Chaturthi, Diwali, New Year, Onam and
  more, or type your own), have the AI write the greeting in your
  agency's voice and design a festive card image (10 credits per
  compose, text refunded on failure — the same `greetings_generate`
  price as the per-contact generator), edit it, and broadcast it to all
  contacts or by tags. Sends ride a shared `occasion_greeting` WhatsApp
  template (image header + client name, greeting, agency name as
  variables) that is auto-submitted to Meta once per account and reused
  for every occasion; the fan-out is a normal broadcast, so delivery
  tracking, retries and the sweep cron apply, and contacts who replied
  STOP ALERTS are excluded. Note: Meta classifies festival greetings as
  **Marketing**, so sends count against Meta's per-user marketing caps —
  the template is submitted as Marketing deliberately (see AGENTS.md
  §2.7 on why chasing Utility burns template names). The send dialog
  offers a strict **"only clients who explicitly opted in"** toggle
  (`buyer_alerts_consent = 'granted'`), shows how many contacts have
  opted in, and explains where grants come from — the free-form ask a
  pending contact gets the first time they message in, and the portal
  enquiry forms. There is deliberately no consent-ask template: Meta
  classified the earlier `buyer_alerts_consent` template as Marketing,
  and a marketing template asking permission for marketing is the thing
  consent exists to prevent (`src/lib/buyer/consent-ask.ts`). Mobile
  parity is a stated gap in `FEATURE_ROADMAP.md`.

- **Post-call WhatsApp follow-up** (**migration required**:
  `281_post_call_followups.sql`). What a voice call produced now
  decides what the lead hears next. The provider's webhook carries an
  explicit `disposition` (or one is derived from the qualification
  block), and a per-flow playbook maps it to an action: the
  matched-listing shortlist for `qualified` / `budget_mismatch_open` /
  `requirement_changed`, a courtesy close for `budget_mismatch_closed`
  and `already_bought`, an agent handoff plus a to-do for
  `wants_site_visit` / `wants_details` / `wants_human`, a dated
  check-in for `not_now` (at the lead's stated `check_back_at`, else
  30 days — swept hourly by `/api/cron/outreach-followups`), and
  deliberate silence for the rest. A phone call does not open Meta's
  24-hour window, so a shut window sends one Utility opener template
  (`post_call_options`, new engine template in all 7 languages,
  gated on approved-and-Utility) whose "Yes, send them" tap opens the
  window and pulls the shortlist free-form. Every send passes one
  gate — do-not-call, window state, template category, webhook
  dedupe — and every non-send records its reason on
  `outreach_followups` instead of vanishing.

- **Call Analytics** (**migration required**:
  `282_call_analytics_rpcs.sql`). A new tab on Broadcasts analysing
  the account's calls: volume, connect rate and average call length,
  calls per day (total vs connected, bucketed in the viewer's time
  zone), the outcome split, what each conversation produced by
  disposition with follow-ups sent and opener taps per row, and the
  post-call follow-up funnel — including why skipped follow-ups were
  skipped. Served by SECURITY DEFINER aggregates behind
  `GET /api/calls/analytics`, so mobile can consume the same bundle
  later (gap recorded in `FEATURE_ROADMAP.md`).

- **Appointment reminders as WhatsApp voice notes** (**migration
  required**: `277_reminder_audio.sql`). Contacts who chose audio
  updates (`preferred_update_channel = whatsapp_audio`) now get their
  reminder spoken — the reminder cron queues a per-reminder TTS job and
  the queue worker renders it in the contact's conversation language
  (Sarvam translate + TTS → ogg/opus) and sends it as a voice note,
  when the account has opted in under Settings → WhatsApp → Voice and
  the contact's 24-hour window is open. 2 credits per note, refunded
  whenever the note never lands; every failure path falls back to the
  usual reminder template, so no reminder is lost to a render or queue
  outage. This completes the reminder-channel trio: text templates,
  voice-agent calls (Phase B), and now voice notes.

- **"Ask for property details" now offers the listing page too, and
  sends from the contact row.** The first message an agent sends a
  seller carried one route — the office WhatsApp number. It now carries
  both: the number, and the account's own **List your property** page
  (`/list?ref=…`, on the brokerage's subdomain when it has one), which
  takes the details, the photos and a PDF brochure in one form and
  verifies the sender's number on WhatsApp at the end. An agent sitting
  on a deck will usually take that one. The message also now says what
  answering it buys them — the property gets a page of its own, goes out
  to the buyers already looking for exactly it, and is ready for the
  portals — before the existing promise of updates on enquiries, visits
  and offers. It still goes from the agent's own WhatsApp, which is
  where a first conversation with an owner actually happens. Accounts
  writing their own wording get a `{{listing_link}}` placeholder. The
  action now sits on the contact **row menu** as well as the contact
  page, on web and mobile alike, so a list of owners can be worked
  through without opening each one. `docs/property-intake-consolidation.md`
  audits all six ways a property can get into the Engine and records why
  this page is the one to hand to anyone outside the brokerage.

- **Hot leads no longer go quiet unnoticed** (**migration required**:
  `272_follow_up_nudges.sql`). A ₹5-10 Cr portal lead enquired on two
  listings, asked "is the price negotiable", said "we can talk
  whenever" — and went six days unanswered, because the HOT-going-quiet
  panel on /today only watches leads someone remembered to mark HOT,
  and only on the days someone opens /today. Two changes close that.
  The webhook now sets `lead_temp = HOT` after the buyer replies on
  WhatsApp — never from a portal import, property match or outbound
  message, and never overwriting a temperature an agent set by hand.
  And a daily cron
  (`/api/cron/follow-up-nudges`, 04:15 UTC) cards the routed agent on
  WhatsApp about each HOT lead silent for 48h+: lead, listing, days
  quiet, with **💬 Check in** (the bot nudges the lead — free-form
  inside their 24-hour window, the approved `enquiry_checkin_notice`
  template outside it), **⏰ Snooze 3 days** and **❄️ Mark cold**.
  Per-lead state in `follow_up_nudges` caps the radar at one card per
  lead per week, capped at three cards per account per day. The /today
  panel also now includes `pending_review` leads, which every enquiry
  produces by design.

- **A buyer asking for photos now gets the photos.** "Sir can I get
  images images", sent moments after a listing was shared, was answered
  with "What kind of property are you looking for?" — the message is not
  question-shaped, carries no budget or property type, and numbers no
  shortlist entry, so the qualification ladder claimed it and restarted
  the intake of someone already reading a listing. An agent sent the
  photos by hand eight minutes later. The bot now replies with up to
  four of the listing's public photos (two each when several listings
  are in play), the first captioned with the title, the listing video
  when it is asked for and ready, and a closing line linking the rest of
  the gallery. Only the public photos ever travel: confidential and
  gated photos stay behind their proxy however the request is worded.
  When nothing can be sent — no listing pinned to the thread, or an
  empty public gallery — the reply promises the photos and hands the
  thread to an agent rather than going quiet.

- **A showcase enquiry lands in the Engine, as a card**
  (**migration required**: `268_whatsapp_display_phone_number.sql`).
  Tapping Enquire on the public catalog opened a chat to
  `showcase_settings.contact_phone` — in practice an agent's personal
  mobile — so the enquiry, and every message after it, was invisible to
  the Engine: no contact, no conversation, no Radar, nothing learned
  from the negotiation. `whatsapp_config` only ever stored Meta's opaque
  `phone_number_id`, so the showcase could not address the business
  number even in principle; it now also stores the dialable number,
  which the config save was already fetching and discarding. The
  enquiry tap resolves separately from what the page displays —
  `contact_phone` keeps the call link, the "Inquire:" line and the agent
  block — and a referral link still wins over both, so a co-broker's
  lead is never quietly reassigned. An enquiry that reaches the Engine
  now arrives as a card naming the listing and the buyer, with buttons
  to send the photos, send the full details, or take the thread and keep
  the bot out of it. Accounts on sandbox, or not yet re-saved, keep the
  previous behaviour.

- **The Engine notices when a portal ad and its listing disagree.**
  Once an ad is mapped, nothing told anyone when the two sides diverged
  — a listing was archived while its MagicBricks ad stayed live,
  approved, and producing leads for withdrawn stock. Four drift checks
  now run over the leads and sync logs already in the database
  (**migration required**: `267_portal_listing_drift.sql`): leads
  arriving on an ad whose listing is Sold/Archived/Off Market/Rejected;
  leads arriving after the recorded expiry (the expiry is stale, not
  the ad); no leads well past the expiry (the ad probably lapsed); and
  the ad's parsed type, price or area drifting from the listing's, one
  side having been edited. Findings appear on the Inventory page on web
  and the Properties tab on mobile, each with the facts behind it and a
  link to the ad. Nothing to dismiss: fixing the condition — relist,
  update the expiry, mark the ad removed — is what clears a row. Lead
  emails now also record the quoted ad id next to the parsed enquiry in
  the sync log (backfilled for existing leads from their retro-tagged
  contacts), which is what lets "what the ad currently says" be compared
  to the listing at all.

### Changed

- **A stated max budget now implies a floor.** Matching treated a
  budget as a ceiling only, so a buyer with ₹20 Cr on file scored
  "Budget fit" on a ₹4.32 Cr listing — every cheaper property in
  inventory read as a match for the biggest budgets. A max with no min
  now implies a floor at half the max: within half-to-full of the
  stated budget is a fit, down to 40% grades as flexible, further out
  excludes the contact from matches, shares and digests alike. Stating
  an explicit min budget on the contact widens the band on purpose.
  Explicit ceilings keep their old floor-less reading: "under X"
  phrasing in notes, a max at the entry band of its market ("Under
  ₹50 Lakh" / "Under ₹25K a month" — the whole bottom of the market),
  and a sale-scale budget read against a rental's monthly rent.
  Applies everywhere the engine runs — web, mobile, Radar, deal-mode
  and buyer digests.

- **The matched-contacts list can target agents alone.** The share
  dialog, the property form's matches tab and the mobile matches
  section replace the "Show Agents" toggle with a Buyers / Agents / All
  audience filter, so a co-broker blast is: Agents → Select All → send.
  Switching audience drops selections outside it, so a send never
  carries hidden picks from the previous tab.

### Added

- **Plot size is now a matching facet** (**migration required**:
  `275_pref_land_area.sql`). "Looking for lesser dimensions" used to
  have nowhere to land: size wasn't a preference the engine knew, so
  the feedback changed nothing. Preference extraction now captures
  stated sizes in canonical square feet ("30x40 site" → 1,200; "up to
  half an acre" → 21,780), the matcher enforces the band the way it
  enforces budget (±10% grades a near-miss; further out excludes), and
  relative feedback with no figure — smaller/bigger, "too big", "lesser
  dimensions" — is anchored to the listing the thread is pinned to, at
  a ratio chosen so the rejected listing itself can never crawl back in
  as a near-miss. The learned bound rides the audit registry like every
  other preference, and the requirement playback card shows it ("up to
  3,570 sq.ft"), one tap from correction.

### Added

- **The /list page takes the deck** (**migration required**:
  `276_listing_submission_documents.sql`). Commercial landlords do not
  paste text — they send the brochure. Suraj Group's first contact was
  two PDF decks over WhatsApp, and the seller funnel had nowhere to put
  them: the draft came back with every field Missing. The List-your-
  property page now accepts one PDF brochure per property alongside
  photos, and "PFA our deck" is a complete submission — the text floor
  only applies when no deck is attached. On WhatsApp verification the
  deck itself is parsed (Gemini reads the document directly, the same
  path the owner chatbot has always used for PDFs), its embedded photos
  become the listing gallery, floor-wise rent rolls land in
  floor_tenancies, and the brochure stays attached to the property.

### Fixed

- **A shared map pin reaches the listing again.** An agent forwarded a
  property's Google Maps pin into an open listing draft and got back "I
  couldn't find *https://maps.app.goo.gl/…* in your inventory" — twice —
  while the listing was saved with no coordinates at all. A "which
  property is this about?" question from hours earlier was still
  standing, and the pin's URL is 48 characters of mostly letters, so the
  property-answer reader took it for a listing NAME and swallowed the
  message before it could reach the draft. Two gates now: a link is
  never a listing name (a link that carries the code — "open the listing
  and share it here" — still answers), and the reader yields entirely
  while a listing draft is open, because a draft is the nearer context
  and every short correction typed into one was at risk the same way.
  The question keeps standing for after the draft closes.

- **No button label can be read as free text anywhere in the owner
  chatbot.** An audit after the "Today itself" misfire found the same
  hole across the whole interpretive corridor: a tap's label text could
  reach the quote-correction reader, the appointment-outcome reader (a
  bare "Cancel" or "Done" label satisfies its regex outright — with an
  appointment card standing in the thread, that tap would have
  cancelled or completed it), the message-replay path (a tap quotes its
  own card by construction), and the calendar scheduling intercept.
  Button-id dispatch now runs before every free-text reader, and each
  reader is gated against interactive replies — pinned by a corridor
  test suite so a new reader cannot ship without the gate. Lead-side
  flows were audited clean: the ladder and Q&A branches only ever run
  on plain text messages.

- **A follow-up reminder button no longer reads as a property name.**
  The "which property?" completion card offers Today itself / In 2 days
  / Can't say yet reminder buttons — and tapping one was answered with
  "I couldn't find _Today itself_ in your inventory": the tap's label
  text reached the new property-answer reader before the button's own
  id dispatcher, and the already-answered question was still standing.
  The reader now never claims an interactive reply (a tap's instruction
  is its id; the text is only the label), and an answered question is
  retired on the spot, so nothing later in its 48-hour window can
  re-trigger it. An unresolved code still leaves it standing for the
  corrected retry.

- **A rental no longer advertises a 1200% yield** (**migration
  required**: `278_clear_rental_listing_yield.sql`). PROP-1205, a J. P.
  Nagar office at ₹15.5 L/month, read "₹15.5 L/mo · 1200% yield" on its
  detail screen. Every writer computed the yield as annual rent over
  `price` — but a Rent or Built to Suit listing stores the _monthly_
  rent in `price`, so the sum divided a year of rent by a month of it,
  and a JV/JD deal has no asking price to divide by at all. Yield now
  comes from one rule (`src/lib/inventory/rental-yield.ts`), applies to
  sales only, and is derived server-side on every write rather than
  taken from the client — so the form, the API, the WhatsApp intake
  parser, the inventory card and the mobile detail screen cannot
  disagree. The ROI box disappears from the property form for listings
  that cannot have one, and the migration clears the figures already
  stored.

- **The bot now hears the answer to its own "which property?"
  question.** A forwarded client reply that names no listing is logged
  against the contact, and the agent is asked which property it belongs
  to. Typing the code back — "Prop-1194" — reached the listing
  classifier instead, which read a bare code as a brand-new listing and
  opened a draft with Title, Price, Location and Type all Missing,
  while the response it was meant to complete stayed unlinked. A short
  message that is nothing but a listing reference, sent while that
  question is standing in the thread, now completes it: the journey
  item, its event, the client's timeline ask and the deal notes all run
  exactly as they would have on the first pass, with the client's own
  words recovered from the note already written. An unresolvable code
  says so instead of guessing. The question's copy also now invites the
  reply the agents were already giving ("Reply with the property name
  or code…, or forward a screenshot showing it").

- **The ladder no longer re-sends a shortlist the lead is already
  looking at.** A buyer answered a one-listing shortlist with "Looking
  for lesser dimensions" — feedback the matcher has no size facet for —
  so re-ranking produced the identical listing and the bot sent the
  same 70x60 plot again as "one that fits", four minutes after she
  asked for something smaller. The reply builder now checks the
  thread's recent bot messages: when every listing it would show
  already went out, it acknowledges the updated brief and asks the next
  open rung (or promises the watch) instead of repeating itself.

- **Merged contacts stayed visible on mobile.** Merging two duplicates
  soft-deletes the loser, and the web contact list has always hidden
  it — the mobile app never learned to, so a merged pair kept showing
  as two rows in Contacts (and inflating the tab counts), and the
  pickers on appointments, deals and shares could attach new work to
  the soft-deleted half. Every mobile contact list, count and picker
  now skips merge losers, and so do the HOT-lead surfaces on both
  platforms (the /today panel and the follow-up radar), where a loser
  that was HOT when it lost would otherwise draw follow-up cards for a
  thread the inbox no longer resolves.

- **The confidential-listing gate had two buttons with the same label,
  and the first one did nothing visible.** "Request full details"
  opened the form; a second button with identical wording inside it
  actually sent the request. A buyer tapped once, told the agent he had
  asked, and waited on a request that was never made. The form is now
  the gate — one tap sends it — and an incomplete form says what is
  missing instead of absorbing the tap.

- **An expired sandbox trial no longer blackholes a sender forever.**
  The shared sandbox number routes by sender: the first `#code` message
  writes a mapping, and every later message from that number resolves
  through it. The mapping never expired — the trial behind it did — so
  once a tenant's trial lapsed, every message routing through one of
  their mappings was dropped with no reply, no message row, and no trace
  on either side. A real number sat in that state for five weeks, still
  messaging, and it took the ingress logs to see it because the CRM held
  no evidence at all. A lapsed trial now releases its dead mapping, so
  the message falls through to whichever Official API account owns the
  number — and so does every message after it, without manual repair.
  The per-tenant message limit is unchanged: a live tenant over their
  cap is still capped.

- **A seller's floor stated as a close is now recognised.** An agent
  typing "This can be closed at 13 cr" about a listing advertised at 15
  scored nothing: the free gate in front of the price learner was
  written from how buyers ask ("is it negotiable?") rather than how
  agents answer, and "closed at" was not in its vocabulary. So the
  figure died in the bubble and the next buyer to ask whether there was
  room got "let me check with the team". The closing and taking family —
  closed/closing at, owner will take, seller is ok with, done at — now
  reaches the extraction, which still proposes rather than writes.
  "We can do 13" is deliberately excluded: an agent booking a site visit
  at 4 says the same words, and this gate runs on every outbound
  message.

- **The chatbot simulator no longer contradicts production.** It ran the
  qualification ladder directly, so it never knew about the messages the
  ladder now stands down for: typing "can I get photos" into it showed
  "What kind of property are you looking for?" — the exact reply the
  photo handling exists to prevent, demonstrated by the tool an agent
  would use to check the behaviour. Callback requests and listings named
  by number were mispreviewed the same way. The routing decision now
  lives in one place both the live handler and the simulator reach, and
  the simulator previews what each route actually sends.

- **A portal's "your listing is live" email can no longer become a
  lead.** The portals confirm every posting, review, go-live and refresh
  by email to the same mailbox as the leads, and none of those subjects
  matched a non-lead filter pattern — so they fell through to the lead
  parser, and Housing's publish confirmation quotes the agent's own
  registered phone number, ready to be filed as a buyer enquiry. The
  lifecycle subjects are now filtered, with the real emails preserved as
  redacted fixtures (`src/app/api/leads/email-webhook/__fixtures__/`)
  and a fixture-driven test so a re-worded portal template surfaces as a
  test failure. The samples also settle the identity question for the
  future sync consumer: 99acres names a `C`-prefixed code in prose,
  MagicBricks quotes its id only when posting (its refresh email carries
  dates but no id), and Housing lifecycle mail never quotes an id at
  all.

- **A sold listing stops generating outbound messages.** The owner
  digest, the agent reach digest and the deal-mode sweep all scanned
  `properties` with no filter on status. A listing that leaves the
  market keeps every row that references it — enquiries, deals, shares,
  showcase views — so a property marked Sold went on producing digests,
  and asked its former owner over WhatsApp whether they would like
  status updates about buyer interest in it. All three senders now skip
  listings that are Sold, Off Market, Archived or Rejected; Available
  and Under Contract still report, since a listing under offer is one an
  owner still wants to hear about. Reactive paths are unchanged — a sold
  property's owner can still request its documents, and the
  already-sold notification to interested buyers still goes out.

- **A short name no longer matches inside a longer one.** Name
  resolution scored a plain substring hit, so "Raj" matched
  "Kusumaraju" — an advocate's meeting was filed under an unrelated
  contact, and because the liaisons directory is only searched when no
  contact matched, the false hit also hid the advocate who should have
  been found. A fragment now has to begin a word and be at least three
  characters. Real partials still match: "Kumar" finds "Raj Kumar", and
  a property code still opens its label.

### Changed

- **A forwarded contact card goes to the contact flow, always.** WhatsApp
  tells us structurally that a message is a vCard, and the assistant was
  ignoring that and asking an AI to classify the flattened text instead —
  where a phonebook name like "Nadeem Koramangala 8th Block 2100 Sqft
  Corner" carries enough listing words to beat the person under the
  classifier's own precedence rule. A card now routes on its type: no
  classifier call, no listing draft, and the person lands in the
  purpose-built contact flow with duplicate warnings, enrichment of
  somebody already on file, and a Confirm step. The draft is built from
  the card itself rather than read by a model — name, tag and number are
  stated on it, and the role too when the phonebook name says "Owner" or
  "Broker" — so a card costs no AI credits at all, where it used to cost
  a classify plus a parse. A card arriving mid-listing sets the listing
  draft aside instead of being typed over it; a second card is
  reconciled against the draft in flight the way a second screenshot is.

### Added

- **A voice note can ask for more than one thing.** The scheduling
  parser used to be told to extract ONE request and returned one draft,
  so a note that said "send Sharan the update on the Kusumaraju meeting,
  the advocate is away a week so follow up after that" produced the
  follow-up task and silently dropped the update. It now returns every
  request it found and the WhatsApp assistant files each one, reporting
  them in a single confirmation card. A message carrying one request is
  answered exactly as it was before.

- **Telling a teammate something is now a thing you can ask for.**
  Alongside `schedule` and `task` there is a `notify` intent: "send
  Sharan the update on the site visit", "let Priya know it's off". It
  writes no calendar row — the update goes to that teammate's bell, their
  phone and their own WhatsApp at once, under the account's saved
  notification preferences. Assigning work and passing on news were
  previously the same field, `assignee_name`, which meant the only way to
  tell a colleague anything was to give them a job. A name that is not on
  the team is reported back rather than guessed at. The new
  **Teammate sends you an update** toggle is in Settings → Notifications
  on web and mobile.

- **Saying the same thing twice corrects it instead of duplicating it.**
  An agent dictates a note walking out of a meeting and again from the
  car, or repeats a job the next morning because they cannot remember
  whether it went in. Each pass used to insert another row. A request
  that restates an event or a to-do already on the books now updates it
  and says _Updated_ rather than _Added_. The rule is deliberately
  narrow, because merging two things that were never the same one loses
  a real appointment: the same IST day, wording that clears a two-thirds
  subject match, and no disagreement about who it is with. Two site
  visits with one buyer in a week stay two rows, an identically-titled
  visit with a different buyer stays its own, and another agent's
  matching task is never touched. A reschedule is unaffected — that is a
  quote-reply on the card, which names its target outright.

- **A forwarded contact card keeps its own name, and its person.** An
  agent's phonebook entry is rarely just a name — "Nadeem Koramangala
  8th Block 2100 Sqft Corner Property Owner Nassur" is a person, a
  property and a second name in one string. Forwarded as a card it
  becomes a listing draft, correctly, but the owner on that draft used
  to be whichever word the model picked out of the label: it chose
  "Nassur" and dropped the name the card leads with. The card states the
  name outright, so it is now read from the card rather than inferred,
  and split into name and Name Tag by the same deterministic rule the
  contact intake already uses — no AI call, and the listing fields are
  left exactly as parsed. The person is also filed as a contact the
  moment the card arrives, marked for review, instead of only when the
  listing draft is confirmed: a draft can sit unconfirmed for an hour,
  and cancelling it used to take the person with it. Somebody already on
  file is never renamed by a phonebook label.

- **Voice notes, understood and acted on.** A voice note sent to the
  WhatsApp assistant is now transcribed once and read as text by every
  path that already existed — so speaking a listing files a listing,
  speaking a contact files a contact, speaking _today_ returns your
  agenda, and speaking a correction edits the open draft. Before this,
  audio reached exactly one destination, the calendar parser: anything
  that wasn't an event came back "I couldn't find an event or task in
  that", and a voice note that arrived while a listing draft was open
  matched no branch at all and was answered with **nothing** — no reply,
  nothing saved. Non-English notes are transcribed and translated, so a
  listing dictated in Hindi, Telugu or Kannada goes through the same
  prompts as a typed one. When the assistant still can't place what was
  said, it now quotes the transcript back, so a misheard word is
  distinguishable from a misunderstood request. Voice-created events
  keep the transcript on the record. Spoken scheduling costs the same as
  it did (`voice_transcribe` + `event_parse` = the old
  `voice_event_parse`); everything else voice can now do is new.

- **The map pin that arrives before its listing.** Forwarding a Google
  Maps pin to the WhatsApp assistant on its own used to come back with
  "I couldn't tell what that was", and the pin was gone — so the listing
  details sent seconds later were saved with no coordinates, invisible
  to radius matching and ad targeting, even though the lister had sent
  the most precise thing they had. The pin is now acknowledged, named
  where the geocoder can name it, and attached to the next listing draft
  that sender opens: map link, coordinates, and whichever of
  locality/city/state the listing itself didn't state. The listing's own
  words always win — a pin only fills gaps, and a listing carrying its
  own pin is left alone. Held for 15 minutes only: stamping a stale pin
  onto an unrelated property puts it in the wrong place, which is worse
  than leaving it unpinned. A pin sent _during_ an open draft already
  worked and is unchanged. **Migration required:** `261_pending_map_pins.sql`.

- **Ask an owner for the property details, in one message** (**migration
  required**: `262_owner_details_request_settings.sql`). The first message an
  agent sends a seller, and the one that moves them onto the business number.
  **Ask for Details** on a web contact, **Ask Details** on the mobile contact
  screen.

  It goes from the agent's **own** WhatsApp, because that is where first
  contact with a seller happens — there is no open 24-hour window on the
  business number until the owner writes to it, and there may never be one.
  So the message carries a one-tap link to the office number with `START
UPDATES` pre-filled: the owner's tap opens the window, creates the thread
  the whole team can see, and records digest consent at the same moment.
  That is what makes the closing promise — every enquiry, every shortlisted
  buyer, every site visit, every offer — something the Engine can actually
  keep rather than a claim. Sending from the office number stays available
  for an owner already inside the window; outside it the route answers 409
  and both surfaces fall back to the same hand-off instead of dead-ending.

  **The first ask is the minimum, and asks for no documents.** No title deed,
  no khata, no encumbrance certificate: papers change hands after a buyer is
  finalised and the token is paid, and the message says so in as many words.
  The papers checklist still exists and is one tap away for the agent who has
  reached that stage. The rest of the checklist follows the property's own
  type, so a plot owner is never asked for a BHK configuration or a building
  sanction.

  A brokerage can make it theirs in **Settings → WhatsApp → Owners**: pick
  what the first ask carries, or replace the prose entirely with
  `{{placeholders}}`. Keeping `{{checklist}}` means even a fully rewritten
  message still asks the right questions for the property in front of it, and
  `{{engine_link}}` keeps the one-tap hand-off. Leave both empty and the
  built-in message is what goes out, forever.

  Wording lives in `src/lib/owners/details-request.ts`, sends through
  `POST /api/owners/details-request`, and is stored per account in
  `owner_details_request_settings`. The mobile copy of the builder is
  drift-guarded literal by literal in `src/lib/mobile-parity.test.ts`. The
  settings _editor_ is web-only for now — the message itself is at full
  parity, and the gap is recorded in `FEATURE_ROADMAP.md`.

- **The confidential-listing request drawer, on the phone.** Tapping the
  Confidential chip on a property card in the app now opens who asked for
  access, what came of each request, and who can open the listing right
  now — with Revoke. The counts shipped to mobile without the action
  behind them, which left an agent away from a desk able to see that
  someone could open a listing and unable to stop them. Status wording is
  shared with the web drawer, so a timed-out request reads "No answer" on
  both rather than "Rejected" on one.

- **Focus — the screen to open the app on.** A consultant's day in three
  answers, on web (`/dashboard?tab=focus`, now the tab an unqualified
  `/dashboard` lands on) and in the app (More → Focus). **Tasks &
  visits** is today's appointments and open to-dos, with overdue rows
  labelled rather than hidden and located appointments counted as site
  visits. **Top journeys** ranks live journeys by the priority a human
  set, then how close to closing they are, then how long they have sat
  still — and never spends two of the three slots on one relationship
  seen from both the buyer's and the property's end. **Requests to act
  on** merges four inbound queues into one ranked list: Owners Den
  offers, pending listing submissions, unanswered property inquiries and
  new Match Radar events, scored by kind, by how soon they expire, and
  by how long someone has been waiting. Each web card expands in place —
  journeys open the real Journey map inside Focus, not a picture of it.
  The ranking itself lives in `src/lib/focus/rank.ts` and reaches both
  surfaces through `GET /api/focus`, so the phone and the browser can
  never disagree about what to do next.

  The Today tab became Focus: its agenda is now the Tasks & visits card,
  and its other signals — reply windows closing, hot leads going quiet,
  the day's numbers — render underneath. `/today` redirects to Focus on
  web, `/today` deep links open Focus on mobile, and a Focus pin
  replaces a Today pin in the app's More menu (an existing Today
  favourite is dropped rather than pointing at a screen that is gone).

  **Migration required:** `259_focus_read_access.sql`. It gives
  `contact_property_inquiries` the `account_id` every other operational
  table has (backfilled from `contacts`, with a membership RLS policy
  alongside the legacy owner one) — until now a portal inquiry was
  visible only to whichever member happened to own the contact row, and
  `/api/contacts/merge` was already writing to a column that had never
  been added. It also gives `public_listing_submissions` the SELECT
  policy it never had, so a seller's submission is readable by the
  account it was addressed to. Writes to both stay exactly as they were.

- **Mobile: the helper speaks the agent's language.** The copilot chat,
  guided-tour tooltips and floating button now render in the app
  language the agent picked on the web (Hindi, Kannada, Tamil, Telugu,
  Malayalam or Marathi) — read straight off
  `profiles.active_ui_language`, exactly the handoff migration 247
  planned for. The app carries a pure ported slice of the web catalogue
  (`mobile/lib/i18n.ts`), held byte-equal per language by
  `mobile-parity.test.ts`, so the two helpers can never drift apart. On
  web, the helper's own chrome (title, greeting, guides list, tour
  buttons, feedback row) joins the catalogue too. No migration — the
  language columns shipped with the multi-language release.

- **Web Contacts: filter "Enquired for" by project.** The starred-property
  chips gain the mobile app's project axis — a **Project** picker beside
  the chips (fed from `properties.project`, so units never linked to a
  project row still count) narrows the list to everyone interested in
  ANY unit of a tower: first-choice inquiries across all its units plus
  contacts who named the project in their stated or AI-extracted
  preferences. A per-unit chip only ever found a fraction of a tower's
  buyers. The active filter mirrors to `?interest_project=` and survives
  refresh, mutually exclusive with the property chips. Interest-filter
  id lists are now bounded (150 contacts / 200 units), matching the
  mobile port.

- **Web Inventory: map view and "Near me".** The mobile app's two
  location features arrive on desktop. A List/Map toggle beside the
  listing tabs draws the current search as the app's violet price pins
  (click one to open the listing) on a dark-styled Google map, and a
  **Near me** button beside the locality filter runs the same radius
  search from the browser's location — no new API surface, the
  properties route already accepted the coordinates. The map needs a
  referrer-restricted `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`; without it
  the view explains itself instead of breaking. Rows without saved
  coordinates don't appear as pins (the geocode backfill self-heals).
- **Copilot usage metering.** Every helper interaction — chat answers
  (with platform and coverage), guided-tour starts and completions on
  web and mobile, support tickets — now lands in `copilot_events`, and
  **Admin → Demand** opens with a 30-day adoption rollup: chats split
  web vs mobile, tours started/completed, tickets filed. Aggregation
  runs in SQL (`copilot_usage_summary`); tenants' admins can read their
  own team's rows. **Migration required:**
  `supabase/migrations/245_copilot_events.sql` (SQL Editor, like 244).

- **Copilot on mobile: chat, guided tours and a spotlight overlay.** The
  helper is no longer web-only. A floating button on the app's main
  screens opens the same chat brain (`/api/copilot`), and tours that can
  run on a phone (add a contact, send a broadcast, check Pulse) spotlight
  the real buttons with a native scrim + tooltip — the engine navigates
  between screens itself. Answers are **platform-aware**: every mobile
  reply carries a coverage verdict, so a doable task gets in-app steps
  plus a "start the tour" offer, a desktop-only task (connect WhatsApp,
  templates, email lead sync…) gets an "open on desktop web" link, and
  anything the helper can't (fully) answer offers the support team.
- **Help desk: "Ask the support team" from the helper chat.** On web and
  mobile, an unanswered question files a `support_tickets` row (reference
  `HELP-XXXX`) with the question, the helper's reply and the page it was
  asked from. The user picks how the answer should come back — WhatsApp
  or email. Platform staff triage from **Admin → Support**: assign,
  write the answer, and Send delivers it over the chosen channel
  (WhatsApp via the platform sender with free-form fallback, email via
  Resend) and records what actually went out. **Migration required:**
  `supabase/migrations/244_support_tickets.sql` (also adds the
  `coverage` column + updated `match_copilot_qa` for the mobile answer
  cache — apply in the Supabase SQL Editor like 109/236).

- **Mobile: the same Filters chip on the Properties tab.** The listing
  pills (All / Sale / Rent / JV-JD), Near me and "Include unavailable"
  were the whole filter surface; everything else `GET /api/properties`
  understands was unreachable from a phone. A **Filters** chip now opens
  a sheet with category and property type, status, price from/up to,
  listed by (owner or agent), showcase state, and sort — badged with how
  many are on, applying live, with the footer counting the listings left.
  The Properties list and the map screen share one filter state, so both
  keep showing the same set. Sort is suppressed under a location filter
  and says so, because the route's tiered near-search orders by distance
  and ignores it. No new API surface — every option is a param the route
  already accepted.

### Fixed

- **A confidential listing's own share link could not open it.** Share
  links name a listing by its property code, and the teaser reduction
  strips `property_code` — so the catalog had nothing to match the code
  against, the detail modal never opened, and the recipient of a link
  sent for that listing landed on the general grid with no route to
  "Request full details". The server now resolves the code to the row's
  id before handing it to the catalog, which fixes links already sent.

- **A visitor with site data blocked got the error page on every
  showcase link.** Chrome with cookies/site data blocked does not return
  null from `localStorage` — reading the property throws. The showcase
  read it unguarded while restoring saved filters, so the page fell to
  the error boundary for that visitor while working for everyone else,
  on a URL that served a correct 200. Every web-storage read and write
  now goes through `src/lib/safe-storage.ts`, which degrades to "not
  remembered" instead of throwing.

- **A listing's own photos disappeared from the app once it was made
  confidential.** Gating moves the photos into the guarded bucket so a
  forwarded public link cannot carry them — but every internal view read
  the public `images` array alone, so the agent's own gallery and card
  cover went blank. The photos were never lost; nothing was reading them.
  Internal galleries now fall back to the authenticated proxy, which
  re-checks the viewer on every request. Publishing paths — share links,
  flyers, portal post kits — deliberately still see only public photos.

- **The watermark on confidential photos never marked anything in
  production.** Guarded photos are stamped with the recipient's masked
  number so a forwarded screenshot is traceable, and the copy tells the
  recipient so. The overlay was drawn as SVG text; the runtime has no
  fonts for that renderer, so it composited cleanly and drew nothing —
  a photo served live differed from the stored original only by
  re-encoding. The label is now drawn from a bitmap font straight into
  pixels, with no renderer involved, and the tests compare against a
  plain re-encode so a silent no-op fails them.

- **"Residential" searches missed plots and land listed after the type
  split.** `Residential Plot` and `Residential Land` replaced the single
  `Residential Land/ Plot` option, but the category map behind natural-
  language search and the type filter was never updated — so a plot
  saved after the split fell out of every "residential" query, on web and
  in the new mobile category filter alike. The map now covers the whole
  authoring vocabulary of each group (PG listings were missing too), with
  the legacy value kept alongside its replacements, and a test that fails
  if the two ever drift again.

- **Mobile: filter contacts by the property or project they enquired
  for.** The Contacts tab had one axis of filtering — the five segment
  pills (All, Needs Review, Favourites, Transacted, Active Buyers) —
  and no way to ask the question an agent standing in a tower actually
  asks: who wanted this. A new **Enquired for** chip leads the filter
  row and opens a picker. It opens on the listings starred in
  Inventory, so the six quick filters the web Contacts page shows as
  chips are one tap away here too, and search reaches any other listing
  by code, title or project. Picking a **project** rather than a single
  unit is the mobile addition: a tower's buyers are spread across its
  units and across stated preferences, so that filter unions everyone
  who enquired about any unit in the project with everyone whose
  preferences name it, and each row says which unit it matched. The
  active chip carries the code or project name and its own clear
  button.

- **Mobile: the rest of the web Contacts filters.** A **Filters** chip
  beside it opens the web Filters dialog's remaining controls —
  classification, tag, budget from/up to, area of interest and sort —
  as a sheet of chips rather than dropdowns, carrying a badge of how
  many are on. Selections apply as they are made and the footer button
  counts what is left ("Show 12 contacts"), so a chip's effect is
  visible without dismissing the sheet. Semantics match web exactly: a
  _budget from_ bound admits contacts marked as having no budget
  constraint, a _budget up to_ bound does not, and the budget ladder
  itself is now a shared constant that a drift test holds the two
  platforms to. Segment counts hide while any narrowing filter is on
  rather than contradicting the list below them.

- **Shared requirements can now be answered, not just read.** Passing a
  client brief to another brokerage used to be copy-pasted text: the
  broker read it on their personal WhatsApp and, if they had something
  matching, forwarded it back as a message you had to qualify and type
  into inventory yourself. The share dialog now attaches a link to each
  brief. The broker opens it, sees the requirement — masked by default,
  so the budget and locality travel under a code like `REQ-A3F2` while
  the client's name, your tags and your notes stay behind — and sends a
  matching property straight from that page. If they would rather use
  WhatsApp, the same page hands them your Engine number with the code
  filled in; texting it starts the guided listing bot, so a broker who
  only ever forwards photos gets walked through a proper listing. Both
  routes land the property in Inventory under **Review** with the
  requirement reference on the confirmation and a note on the client's
  card recording who answered, and the sender is filed as an Agent
  rather than an owner lead, so responding to a brief builds out your
  co-broker network. Links carry an expiry and can be revoked; a dead
  one reveals nothing.
  **Migration required:** `210_requirement_share_links.sql`.
- **Service credit: extend a customer's subscription when we let them
  down.** After an outage, a slow patch or a billing mistake on our
  side, a super-admin can now add paid days to affected accounts from
  Admin → Extensions — one account, or a whole incident at once under a
  shared incident reference that can later be revoked as a unit. The
  credit is confirmed with a WhatsApp code sent to the acting admin's
  own number, the same step-up the plan override uses, and the code is
  bound to a hash of the exact request: a code issued for "3 days to one
  account" cannot be replayed to apply "90 days to everyone".
  Extensions live in their own ledger rather than overwriting the
  billing period, so the next gateway renewal can't silently erase
  them, and a one-off credit can never turn into free days on every
  future cycle. Owners see the extra time on their own billing screen.
  **Migration required:** `204_subscription_extensions.sql`.
- **Affected customers are told, in words that own it.** Granting an
  extension sends the account owner a message on WhatsApp, by email and
  to their in-app bell — from ConvoReal's own number, not the tenant's.
  When the reason is our fault (outage, degraded service, billing
  error) the message leads with an apology and says so plainly; when the
  days are a goodwill gesture it stays warm without inventing a fault
  that didn't happen. WhatsApp delivery goes through two new Utility
  templates so it reaches customers who haven't messaged us recently;
  the admin can create them in one click from the same screen, preview
  the exact wording before approving, and replace the default line with
  their own. Per-channel delivery is recorded against each grant, so an
  apology that failed to send is visible rather than silently lost.

### Fixed

- **A booking with a real date now reaches the calendar.** "Meet lawyer
  Kusuma regarding the Whitefield property on 30th July 2026" was filed
  as a _contact draft_ instead of an appointment: the scheduling gate
  recognised only relative days ("tomorrow", "next Friday") and clock
  times ("at 4pm"), so a stated calendar date counted as no time at all
  and the message fell through to contact ingestion. Written-out dates
  ("30th July", "Jul 30"), numeric dates ("30/07/2026") and named
  weekdays ("on Friday") are now cues, the WHEN may come before the verb
  or on its own line, and a date with no time of day books at 10:00 IST
  rather than midnight. Forwarded portal leads that mention a day
  ("...is interested in the HSR plot, call him on Monday") still go to
  contact intake, and property figures — "2-3 crore", "3.50 acres" — are
  not mistaken for a date or a time. Applies to both the agent's own
  bookings and a lead asking for a visit.

### Changed

- **Agent inventory digests now send through the owner digest's
  template.** They no longer have a template of their own. Four
  agent-specific submissions were each approved by Meta as MARKETING —
  billed at the marketing rate and requiring marketing opt-in — even
  after the wording was stripped down to a near word-for-word copy of
  `owner_property_digest`, which Meta had approved as UTILITY three
  weeks earlier. A template's category is fixed at first review and can
  never be edited, and deleting one reserves its name for four weeks,
  so each attempt burned a name permanently. Both digests declare the
  same three body params, so the agent digest reuses the approved
  template and inherits its UTILITY category. Accounts still holding an
  approved agent-specific template keep sending from it as a fallback.
  The trade-off is coupling: the two digests now share one Meta
  template, so a re-categorisation, quality pause, or deletion affects
  both at once. Background and the rules that make this permanent are
  documented in the header of
  `src/lib/whatsapp/agent-inventory-digest-template.ts` and in
  `AGENTS.md` §2.7.

- **The WhatsApp assistant's help card now says what it can actually
  do.** Texting your own Engine number used to answer with a four-line
  "AI Ingestion Chatbot" card that only described draft-session
  commands — and showed `*Cancel*` literally, because it used Markdown
  bold instead of WhatsApp's. Send _help_ (or hi / menu / start) and
  you now get the real capability guide with worked examples: add a
  listing from text, an ad screenshot or a brochure PDF; add a contact
  or portal lead; the _today_ agenda, event and to-do commands and
  voice notes; answering a lead alert directly; and the photo /
  plain-language-correction / Confirm / Cancel / 15-minute-expiry rules
  for an open draft. A message that classifies as neither a listing nor
  a contact now gets a short "couldn't tell what that was" with the
  three likely intents instead of the whole menu.

### Added

- **Reply to a lead straight from the WhatsApp ping.** The
  "💬 New lead just messaged you" alert that lands in your own
  WhatsApp is now answerable: reply to it (quote it) and the text is
  delivered to the lead as a normal agent message, visible in the
  shared Inbox like any other reply. ConvoReal answers with
  "✅ Sent to <lead>" — quote that to keep talking — and mirrors the
  lead's later messages to your WhatsApp so the whole exchange can
  happen from your phone without opening the app. Text only; media and
  templates still go through the Inbox. Outside Meta's 24-hour reply
  window you get a "couldn't send" note with a link to re-engage by
  template instead. Only the staff member the ping was addressed to
  can reply through it, and read-only members can't.
  **Migration required:** `171_whatsapp_reply_bridges.sql`.

- **Mobile: property quick-edit + showcase sharing.** The property
  screen's action rail gains **Edit** — a mobile-scale form for the
  fields agents change in the field (title, price or rent +
  maintenance, status, bedrooms/bathrooms/area, description,
  published toggle), saving through the same `PUT /api/properties`
  route; photos, locality and deal terms stay in the web's full
  form. The Properties tab header gains a **share showcase** button
  that opens the native share sheet with the account's public
  showcase link (subdomain-aware). Showcase links already deep-link
  into the app for users who have it installed (`+native-intent`
  maps `?property_id=…` to the property screen) — App Links verify
  once an EAS build ships with the site's cert env set.

### Added

- **Mobile: release scaffolding.** `mobile/eas.json` with
  development / preview (internal APK) / production (Play .aab,
  auto-increment) profiles; a brand launcher icon, adaptive icon,
  splash and favicon in the aurora-glass palette (lime chat bubble
  with a house cutout on the deep aurora green — generator in
  `scratch/gen_app_icons.py`); and `mobile/RELEASE.md` documenting
  the path to stores: EAS env setup, build/submit commands, App-Link
  cert envs, store checklists, and OTA updates via `eas update`.

- **Mobile: Connection check (More → Workspace).** A support screen
  that runs the probes separating the "Unauthorized" failure modes —
  which Supabase project the app points at, session and refresh-token
  validity at that project, and live API probes with a fresh token
  against both the configured and `www` hosts — color-coded, made to
  be screenshotted into a bug report.

### Fixed

- **Mobile: dead sessions now recover instead of endless
  "Unauthorized".** When the API keeps rejecting the token AND the
  refresh token is also dead (a sign-out on another surface — e.g.
  Den ↔ staff switching — revokes the whole session), the app now
  signs out cleanly so the next sign-in mints a working session.
  Previously direct reads kept working off the cached token, hiding
  the breakage while every API action failed. Also: the hold-to-peek
  expansion animates smoothly — rows below glide down/up (layout
  transitions) instead of jumping, and the capsule fades in and out.

- **Mobile: sends failing "Unauthorized" even after the redirect
  fix.** Some RN fetch stacks don't report the final URL after a
  redirect, so the apex→www detection could miss. `apiFetch` now has
  a deterministic fallback: still-401 on an apex base → retry the
  `www.` variant directly and pin it on success.

- **Mobile "Import from Phone" crash on SDK 57.** `expo-contacts`
  moved its function API (`getContactsAsync` & co.) behind the
  `expo-contacts/legacy` entry point; the import now targets it.

### Changed

- **Mobile: swipe-back navigation.** Screens slide in from the right
  and swipe back out: full-screen swipe-back on iOS, and Android's
  predictive back gesture is enabled (`predictiveBackGestureEnabled`,
  applies to EAS builds) so the system edge swipe animates through
  app screens. The header up-arrow stays — it's Material convention
  too, and the only reachable affordance on tablets.

### Fixed

- **Mobile "Unauthorized" on every API send — apex-domain redirect.**
  `convoreal.com/api/*` 308-redirects to `www.convoreal.com`, and
  fetch strips the `Authorization` header on cross-origin redirects —
  so every authenticated call from the app arrived anonymous and
  401'd while direct Supabase reads kept working. `apiFetch` now
  detects the redirect's final origin, pins it for the session, and
  re-issues the request there with the header (media URLs use the
  pinned origin too). Setting `EXPO_PUBLIC_API_BASE_URL` to the
  canonical `https://www.convoreal.com` avoids the extra hop
  entirely.

### Changed

- **Mobile: the desktop ConvoReal loader, ported.** Loading states
  across the app (boot gate, thread, contact, property, broadcasts,
  automations, calendar, credits, template picker) now show the
  web's wordmark loader — "ConvoReal" with a bright band sweeping
  through the letters (same 1.6s loop, primary→white→primary),
  rebuilt natively with a text mask + animated gradient, static
  under reduced motion. New dependency:
  `@react-native-masked-view/masked-view` — run `npm install` in
  `mobile/`. Inline button/row spinners stay as-is.

- **Agent replies clear the chatbot handoff flag.** When the bot
  hands a customer to staff ("Talk to an Agent"), the conversation
  goes `pending`; it now flips back to `open` automatically as soon
  as a human sends any message (web or mobile), and the mobile
  thread header spells the state out ("Needs your reply") instead
  of a bare "Pending" that read like the contact's review status.
  Mobile API calls also retry once with a refreshed token on 401 —
  a sign-out on another surface could revoke the token and surface
  as "Unauthorized" on send while the rest of the app kept working.

- **Mobile: long-press menus are launcher-style popovers.** The
  WhatsApp button's long-press options opened as a giant centered
  system dialog; they now appear in a compact floating menu anchored
  right at the pressed button (icon + label rows, themed, opaque),
  like the Android home-screen context menu.

- **Mobile Contacts: compact rows, one WhatsApp button.** Contact
  rows slim down to the essentials — avatar, name with a small
  inline call button, classification + phone, last-contacted time —
  and a single WhatsApp button on the right. Tapping it opens
  WhatsApp with the prefilled welcome message; long-pressing offers
  the two other sends: a blank WhatsApp chat, or an internal message
  in the Engine inbox (creating the conversation first if none exists,
  like the web). Long-pressing the row opens a quick preview sheet
  with the details the row no longer carries — budget, tags,
  interested-in properties, areas, email, company, last contacted —
  and an "Open full contact" button; a plain tap still goes straight
  to the contact screen. Refined to hold-to-peek: a row-sized capsule
  expands inline right below the pressed row while the finger stays
  down — flashlight accent, real shadow, two crisp lines (budget /
  company, then areas · tags · ★ interests · last contacted) — and
  collapses the moment it lifts. Budgets with only one bound now read
  "Up to ₹4.4 Cr" / "₹2 Cr+" instead of "— – ₹4.4 Cr" (also fixed on
  the contact card).

- **Mobile Contacts: the Agents entry is a tie-person glyph with an
  "Ag" caption.** The briefcase icon didn't say "Agents" (user
  feedback); after comparing candidates, the entry is now the
  person-with-tie icon over a tiny "Ag" monogram — same footprint
  and color as its icon neighbours.

- **Mobile bottom sheets are opaque again.** The shared sheet used a
  translucent glass fill, so the screen underneath read straight
  through "Import from phone", "New contact", the share sheet and
  every other sheet. Sheets now use a near-opaque surface (the same
  rule as dropdowns and sticky bars: glass belongs on surfaces over
  the aurora, not on overlays above content).

- **Inventory mobile search no longer hides the results.** On phones,
  the search overlay dropped a full-screen dim scrim over the list —
  results updated live behind it but were blacked out until "Show
  results" closed the panel. The panel is now an in-flow sticky card
  that pushes the list down instead of covering it: results stay
  visible and filter live as you type; the button became "Done".

### Added

- **Mobile: desktop-parity approve + connected properties; staff
  numbers excluded.** Approving a Needs-Review contact no longer
  asks through a system dialog — one tap flips them active and,
  like desktop, auto-sends the inquired property's details
  (address + map link) through the Engine WhatsApp number; outside
  Meta's 24-hour window it opens the thread for a template send
  instead. Contact screens now show connected properties like the
  web card: Managed properties for Owner/Seller/Developer (and
  agents' showcase list), and Interested properties for buyers
  (inquired + marked interests, tap-through). Team members' own
  WhatsApp numbers no longer appear as leads — contacts matching a
  staff profile phone are filtered from the list and the segment
  counts.

- **Mobile Agents: two-pane layout, Requirements and Schedule.** On
  wide screens (tablets/foldables ≥700dp) the Agents screen becomes
  the desktop two-pane directory: agent list on the left, full
  detail on the right with the action row (Call / WhatsApp / Inbox /
  Journey) — no more bouncing back to the list. The agent detail
  (both panes and the contact screen) gains the desktop tabs that
  were missing: a **Requirements & brief** editor (saves to the
  contact like the web tab) and a **Schedule** section listing every
  appointment involving the agent — primary or multi-attendee —
  upcoming first with history below, plus a Schedule shortcut that
  opens the new-appointment form with the contact prefilled.

- **Mobile: prefilled WhatsApp welcome message.** The desktop
  contacts page's "Send pre-filled welcome message" button now
  exists on the app. Contact rows gain a WhatsApp button and the
  contact card's WhatsApp action opens WhatsApp with the same
  drafted message desktop builds: a personalized greeting, the
  qualification questions (location/budget/type/stage), and
  showcase links — the exact enquired property plus similar
  matches when the lead has one, otherwise links filtered by their
  areas/property interests (subdomain-aware, `ref` fallback). The
  row's chat bubble still jumps into an existing thread; when no
  thread exists it now falls back to the prefilled message instead
  of an empty WhatsApp compose.

- **Mobile: Agents directory + contact review actions.** A briefcase
  button on the Contacts tab opens the web Agents tab's mobile
  counterpart: every "Agent"-classified contact with company, phone
  and linked-property counts, searchable by name/company/phone. An
  agent's contact screen now shows their showcase properties (tap
  to open, unlink with confirmation — `owner_contact_id` cleared,
  same as the web) and agent notes (`contact_notes`, add + newest
  first). Review actions arrive too: contacts in Needs Review get an
  amber approve button right on the list row, and their contact
  screen shows a "Needs review — From {source}" banner with Approve
  (`status` → active), matching the web's approve flow. Sending
  property details after approval stays in the conversation thread.

- **Mobile Contacts: web-parity list features.** The Contacts tab
  gains the web page's marked features: quick-filter segments —
  All / Needs Review / Transacted / Active Buyers — with live counts
  and the exact same definitions as the web tabs (`status`
  active/pending_review, won-deal contacts, HOT-or-inquired);
  richer rows with a colored classification badge, up to three tag
  chips, starred "Interested in PROP-xxxx" chips (resolved from
  `property_interests` + last inquiry), and last-contacted time; a
  chat shortcut per row that jumps straight into the contact's
  latest conversation (falls back to WhatsApp when no thread
  exists); and **Import from Phone** — pick device contacts
  (expo-contacts) and create them through the same gated
  `POST /api/contacts` route, with duplicate/limit failures counted
  in the result. New dependency: `expo-contacts` — run `npm install`
  in `mobile/`. The Requirements tab stays web-only for now.

- **Mobile: the web's rich share dialog, on the property screen.**
  Tapping Share now opens a full share sheet instead of the bare OS
  sheet: To Client / To Co-Broker audience cards (client links open
  the showcase with the inquiry form; co-brokers get the clean
  `mode=view` page), tone (Professional/Casual/Friendly) and detail
  (Quick/Standard/Complete) pickers, an editable auto-drafted
  message — generated by a 1:1 port of the web's
  `share-message-builder`, so drafts match the web exactly — a
  copy-link row, and channel buttons: WhatsApp, Telegram, Email, SMS,
  Copy message, and "More apps…" (native share sheet). New
  dependency: `expo-clipboard` — run `npm install` in `mobile/`.
  Engine-tracked template sends stay in the conversation thread and the
  web dialog.

- **Auto-generated listing videos.** A "Listing Video" card on the
  property form builds a WhatsApp-ready vertical teaser (≤16MB,
  ~35s) from the listing's photos: Ken Burns motion, caption
  overlays, branded end card, background music, and narration via
  Sarvam AI in 11 Indian languages (English scripts are translated
  automatically; espeak fallback without a key). Renders run on the
  Redis queue worker (Dockerfile.worker now installs
  ffmpeg/fonts/espeak-ng), cost 50 credits — disclosed on the button,
  charged up front, auto-refunded on failure — and the finished video
  plays on the Showcase page next to the photos. **Migration
  required:** `151_listing_videos.sql`. Env: `SARVAM_API_KEY` on the
  worker (and Vercel for future use); credit policy documented in
  docs/credits-policy-listing-video.md.

### Fixed

- **Contacts page: slow networks get a Retry card, not an eternal
  spinner or fake counts.** The contacts load now races a 20s
  timeout; a stalled connection surfaces an inline "Couldn't load
  contacts / Retry" card instead of "Loading contacts..." forever.
  While loading, the tab counters show "…" instead of a false
  "All Contacts (0)". Navigation was never blocked during loads and
  stays that way — the sidebar remains fully tappable mid-load.

- **Slow networks no longer produce a "zombie" session.** When the
  post-login profile fetch stalled (flaky mobile connection), the app
  stayed stuck in a profile-pending state indefinitely: the header
  showed a generic "User", role gates treated the caller as
  least-privileged ("Read-only view — templates are managed by your
  Organization Manager"), and account-scoped lists rendered empty
  ("No templates yet") — misreporting both permissions and data. The
  profile fetch now times out per attempt (10s, one retry), a hang
  surfaces the existing "We couldn't load your profile / Retry"
  screen instead, and the Templates panel keeps its loader up until
  the profile actually resolves.

- **Page can no longer pan sideways on phones.** `overflow-x: clip`
  on `html`/`body` guarantees the page itself never scrolls
  horizontally — every intended horizontal scroller (tables, tab
  bars, chip rows) lives in its own container and is unaffected.
  Layout was verified to reflow cleanly down to a 260px effective
  viewport (high zoom / large text scaling) with no overflowing
  elements.

### Added

- **AI tag suggestions with tap-to-confirm.** The preference
  extraction now also proposes up to 3 short buyer-profile labels
  from the requirements text ("Investor", "Rental Income", "NRI"),
  shown on Requirements cards as dashed ✨ suggestion chips. Tapping
  one reuses an existing account tag with that name or creates it,
  then attaches it — suggestions are never applied automatically, so
  the tag vocabulary stays curated by humans. Chips disappear once a
  matching tag is attached. **Migration required:**
  `150_tag_suggestions.sql` (adds `contacts.pref_suggested_tags`).
  Existing contacts pick up suggestions the next time their
  requirements change (extraction skips unchanged text by hash).

- **AI-extracted preferences now visible everywhere, in sync.** The
  Gemini extraction that parses budgets, areas, and property
  interests out of a contact's requirements text (migration 092)
  previously fed only the matching engine — the Requirements cards
  and Contacts table showed just the manually-entered fields, so
  "Budget within 3 cr" typed into a demands statement still read
  "Not specified". A shared merge (`src/lib/contact-preferences.ts`,
  explicit fields always win, AI fills the gaps — the same rule the
  matching engine uses) now drives the Requirements card's Estimated
  Budget and new preference chips, plus the Contacts table's Areas
  of Interest / Property Category Interests / Max Budget columns.
  AI-derived values carry a ✨ marker so provenance stays visible;
  editing the contact's explicit fields overrides them.

### Changed

- **Settings navigation: "More" menu + edge fades on phones.** The
  Billing and Workspace tab clusters (Billing, Credits, Showcase, AI
  Config, Other, Members/Teams/Routing) collapse into a single
  "More" dropdown on phones, halving the tab bar's width; when the
  active tab lives inside it, the trigger adopts that tab's icon,
  label, and highlight so your location stays visible. Both tab bars
  also gained gradient edge fades that appear only while more tabs
  continue past that edge. Desktop shows every tab inline, unchanged.
  Also hardened the Credits tab's Referral card, which crashed the
  whole Settings page ("Something went wrong") whenever its API call
  failed — it now shape-checks the response and degrades to a toast.

- **Settings tab bars scroll instead of wrapping on phones.** The
  main Settings navigation (Profile … Other) and the WhatsApp
  sub-tabs (Connection / Templates / Flows / Owner Digest) wrapped
  into ragged multi-line rows on narrow screens, with orphaned group
  dividers stranded at row starts. Both are now single-row,
  horizontally scrollable bars with hidden scrollbars; the active
  pill auto-scrolls into view on load and on tab change, so deep
  links like `?tab=showcase` never land with the selection
  off-screen. Desktop layout is unchanged.

### Fixed

- **Table loaders center on screen, not off it.** The Contacts table's
  loading and empty states (and the admin page's empty states) lived
  inside a `colSpan` cell of a horizontally-scrolling table, so on
  mobile they centered against the full multi-viewport-wide table and
  rendered mostly off the right edge of the screen. They now render
  outside the scroll surface (the pattern the Broadcasts and Ads
  pages already used) and center within the visible viewport at any
  width.

### Changed

- **Flows recover when customers go off-script.** Three fixes to the
  conversation-flow engine, found watching a real seller lead derail:
  (1) tapping a button on an _earlier_ message (e.g. "List My
  Property" on the welcome bubble after already tapping "Buy
  Property") now switches to that button's branch instead of
  re-sending the current branch's prompt; (2) free text the flow
  can't parse ("80000 rented house three floor building near
  devanahalli") is saved onto the contact's Requirements note so the
  agent who picks up the handoff sees it instead of losing it; (3)
  reprompts now say "Sorry, I didn't quite catch that — please tap
  one of the options below 👇" instead of repeating the branch intro
  verbatim, which read like the bot ignoring the customer.

- **Dashboard "Active Users" no longer shows the owner or yourself.**
  The widget is titled "Live agent & client statuses" but listed
  every profile in the account — including the account owner (with a
  synthetic "Reviewing Analytics" activity label) and the viewer's
  own row, sometimes duplicated when the phone-match signup path had
  created two profile rows. It now skips the current viewer and any
  owner-role profile, and collapses duplicate rows for the same auth
  user. Agents and recently-active clients are unaffected.

- **Default reminder templates for every account + manager-only
  template management.** Every account — including ones created in
  the future — now starts with the four appointment/property-visit
  reminder templates as ready-to-submit DRAFTs (an `AFTER INSERT`
  trigger on `accounts` seeds them; existing accounts are
  backfilled idempotently). Managing templates (New Template, Sync
  from Meta, Submit, Edit, Resubmit, Delete) is now restricted to
  the **Organization Manager**: enforced in the API routes
  (`requireOrgRole('org_manager')`), at the database (RLS write
  policies on `message_templates` tightened from leader-rank to
  manager-rank), and in the Settings UI, where non-managers see a
  read-only template catalog. **Migration required:**
  `146_default_templates_and_manager_gate.sql`. Note: the one-click
  "enable template" buttons in Radar / Showcase / Owner Digest also
  submit templates, so they now require the manager as well — other
  roles get a clear "Only the Organization Manager can perform this
  action" error.

### Fixed

- **Reminder templates no longer end with a variable — Meta submits
  succeed.** All four appointment-reminder templates ended with
  "Regards, `{{5}}`." / "Kind regards, `{{6}}`.", which Meta rejects
  with "Variables can't be at the start or end of the template" —
  trailing punctuation after a variable doesn't satisfy the rule.
  The bodies now name the sender mid-sentence ("a friendly reminder
  from `{{n}}` …") and close on a static call-to-action that points
  at the Confirm / Reschedule quick-reply buttons. **Migration
  required:** `145_reminder_template_trailing_variable_fix.sql`
  (rewrites the four DRAFT bodies, seeds the missing
  `property_visit_reminder` sample values, clears the stale
  submission error). The template validator now catches
  punctuation-wrapped leading/trailing variables at save time with a
  field-level error instead of letting the submit fail at the Meta
  API.

### Added

- **Theme re-grade: premium neutral dark + airy light.** Dark mode
  moves off Tailwind's blue-tinted slate onto a near-black neutral
  palette (graphite cards on `#0b0b0e`, desaturated greys — the
  accent theme's `--primary` stays the only strong color), and light
  mode gets an airier off-white grade with pure-white cards and
  softer borders. Global corner radius bumped to 0.75rem for the
  rounder card look. Both applied through the same
  `html[data-mode="…"]` variable blocks, so every page restyles at
  once; the Journey canvas's JS-side colors follow suit.

- **Light mode, app-wide.** A sun/moon toggle in the header switches
  the whole Engine between the original dark look and a new light theme
  (persisted per device, synced across tabs, no flash on load — the
  existing accent-theme boot script now applies `data-mode` too).
  Light mode is an orthogonal axis on top of the 5 accent themes:
  the accent keeps supplying `--primary`, while
  `html[data-mode="light"]` in `globals.css` flips every neutral —
  the shadcn tokens AND the slate utility ramp (Tailwind v4 color
  variables, so the thousands of hardcoded `bg-slate-900`-style
  classes invert without touching components). Accent text tuned for
  dark backgrounds (`text-emerald-300` etc.) is remapped to darker
  steps for contrast on white. The Journey canvas's JS-side colors
  (edges, background dots, minimap mask, edge labels) follow the mode
  via `useTheme`, and the toast stack restyles to match.

- **Journey: planned next steps with expected timelines**
  (**migration required**: `142_journey_planned_steps.sql`) — an
  active property/contact on the journey can now carry its expected
  next move: pick the stage and the date in the item's detail sheet
  ("Plan next step…"), and the mind map grows a **ghost card** at that
  stage's column — dashed outline, muted, visibly not-reached-yet —
  connected to the current card by a **grey dotted line labelled with
  the timing** ("In 25 days", "Tomorrow", "Today", or an amber
  "3 days overdue" once it slips). The ghost's column appears even if
  no item has reached that stage yet. Advancing or moving the item
  clears the plan automatically (it was for that move); plans can also
  be edited or cleared from the sheet, and 'planned'/'plan_cleared'
  events land in the item timeline. New columns:
  `journey_items.planned_stage_id`, `journey_items.planned_at`.

- **Journey canvas: corner cleanup.** The minimap now renders only on
  maps with 10+ nodes, hides on phones, sits top-right, and tints
  nodes by status/stage color (it used to be a large near-empty box
  fighting the floating AI widget for the bottom corner). The
  Active/Dropped legend shrank, moved next to the zoom controls, and
  only appears once something has been dropped.

### Fixed

- **Mobile: iOS date/time picker no longer collapses mid-scroll.** The
  appointment form and calendar reschedule closed the picker on the
  first `onChange` — correct for Android's one-shot dialog, but iOS's
  spinner fires per scroll tick, so the picker vanished under the
  user's first flick. A shared `InlineDateTimePicker` now keeps the
  iOS spinner mounted behind a Done button and auto-closes only on
  Android.
- **Mobile: screen-reader and touch-target pass.** Icon-only controls
  (send, template, search-clear, map toggle, calendar navigation,
  stage moves, sheet close buttons) now carry `accessibilityRole` and
  labels for VoiceOver/TalkBack; unread badges announce their count;
  the OTP input reads as "One-time code" with entry progress; bottom
  sheets set `accessibilityViewIsModal`. Small targets (radius
  selectors, filter chips, type chips, move-stage, text links) were
  raised to comfortable sizes with hitSlop. The deals stage-picker
  modal now closes with the Android back button and has a visible
  close control.

### Added

- **Mobile: black map screen fixed + crash and deprecation fixes.**
  The Properties map (and the detail mini-map) rendered a black void:
  Google Maps needs an Android API key that was never configured, and
  Expo Go on Android can't render Google Maps at all (removed in
  SDK 53+). Both spots now show a graceful explainer with an "Open in
  Google Maps" handoff when native tiles can't render, and a new
  `app.config.js` injects `GOOGLE_MAPS_ANDROID_API_KEY` from the
  environment at build time — maps light up automatically in the EAS
  build. Also fixed: a hooks-order crash on the property screen
  (`useSafeAreaInsets` ran after the loading early-return, changing
  the hook count when data arrived) and the deprecated
  `experimentalBlurMethod` prop (now `blurMethod`) on all four
  BlurView call sites.

- **Mobile: Owners Den (tranche 1).** The owner-facing portal now
  lives in the app too, per the "same app, owner entry" decision.
  The staff login gains a "Property owner? Open the Owners Den" entry
  leading to the Den's own WhatsApp-OTP sign-in (signups allowed,
  `app_context: 'den'`, same as web /den/login; the idempotent
  `/api/den/auth/complete` runs on every entry so agency links stay
  fresh). A persisted surface flag routes each signed-in device to
  the staff Engine or the Den shell. Den screens: **Home** — activity
  totals (views / enquiries / shortlists / site visits) over a 7/30
  day window plus every linked property with per-property stats,
  agency and Deal Mode chips; **Offers** — the masked-bidder offer
  inbox with accept/decline (accept reveals the buyer contact with a
  WhatsApp shortcut, same mutual-reveal rules as web); **Settings** —
  display name, WhatsApp notification toggles, digest frequency,
  sign out. Deal rooms + Token Safe stay web-only for now.

- **Mobile property detail: quick actions.** A new action rail under
  the price — Share (native share sheet with the public showcase
  link, same URL the web Share dialog builds), Email (prefilled
  composer), Archive/Unarchive (the web's status-flip via
  `PUT /api/properties/[id]`), and Delete (confirmed, destructive,
  via the same API route as the web) — with busy states and friendly
  error alerts. Flyer and Post Ad stay web-only (browser canvas and
  the Chrome portal extension); Promote and full Edit arrive with
  broadcast composing / property editing.

- **Mobile property detail: web parity + readable locality
  dropdown.** The locality autocomplete dropdown now sits on a solid
  panel — its translucent glass fill let the filter chips and cards
  underneath read through the suggestions, making them illegible.
  The property detail screen now mirrors the web modal's view mode:
  type / Agent Referred / Via WhatsApp badges, "Equivalent to: ₹15
  Crore" wording under the price, Locality / Frontage / Ownership
  spec tiles, a conditional Listing Metadata card (super built area,
  dimensions, frontage/depth, road width, land zone, ideal for,
  rental income with computed yield), a floor-wise tenancy rent-roll
  section, Nearby Landmarks chips, and the amber Engine-only Internal
  Notes block. Every section hides when the property has no data.

- **Mobile property detail: gallery + empty-field cleanup.** (1) Spec
  tiles (Bedrooms/Bathrooms/Area/Facing) and contact-card rows now
  hide when there's no value — web parity — instead of showing "—"
  (a commercial plot no longer advertises dashed-out bedrooms).
  (2) The photo gallery renders correctly on wide/foldable screens:
  pager math now uses the live window width instead of a stale
  module-scope Dimensions value, and the thumbnail strip no longer
  gets clipped by the overlapping content sheet. (3) Tapping the hero
  photo (or the new counter chip / "+N" thumb) opens a full-screen
  gallery viewer — black backdrop, swipe-paged, photo counter,
  safe-area close button, pinch-to-zoom on iOS. The sticky price bar
  also became near-opaque so scrolled content can't read through it.

- **Mobile: glass cards no longer show a grey shadow band (light
  theme).** Android draws elevation shadows UNDER a view, so on a
  55%-translucent glass card the shadow bled through the fill as a
  grey gradient inside the card (iOS layer shadows do the same).
  Shadows are now removed from every translucent glass surface —
  rows, panels, skeletons, search pill, GlassCard — whose depth comes
  from the fill + 1px light border, matching the mockups. Shadows
  remain only on opaque surfaces (gradient hero cards, blurred
  floating bars).

- **Mobile: uniform aurora backgrounds.** The first aurora renders
  showed wide vertical banding stripes ("seams") and visible glow
  rims on device — 8-bit quantization of very close dark base colors,
  magnified by stretching a 512×640 image ~3.7× onto a phone screen.
  The generator (`scratch/gen_aurora.py`) now renders at phone aspect
  (810×1755) with triangular dither noise and smoothstep glow
  falloff; both PNGs regenerated — backgrounds are now perfectly
  smooth in both themes.

- **Mobile: "aurora glass" design system.** Full visual re-skin per
  `docs/design/GLASS_UI_IMPLEMENTATION_SPEC.md`. Light mode is
  Option 7 "WhatsApp Native on Glass" — WhatsApp deep-green
  `#075E54` primary with bright-green accents, Inter typeface, and
  frosted white glass panels floating over a pre-baked daylight
  aurora background; dark mode is Option 4 "Liquid Glass" — lime
  `#C6F68D` primary and Plus Jakarta Sans over a deep forest aurora.
  New `AuroraBackground` (mounted once behind the root navigator;
  every screen went transparent) and `GlassCard` primitives; glass
  tokens (`glass`, `glassBorder`), per-theme shadows and a per-theme
  type scale + font map returned from `useTheme()` (screens resolve
  Inter/Jakarta at render). List rows, panels, chips, tags, search
  pills and sheets are now translucent glass with 1px light borders;
  the chat composer, property sticky bar and tab bar use real
  `BlurView` (kept off scroll-view cards for 60fps Android scroll,
  per the spec's perf rule); hot-lead rings became solid green
  (light) / glowing lime (dark); unread badges are bright green;
  bottom sheets gained a drag handle. The appearance setting stays
  exactly light/dark/system. New dependency:
  `@expo-google-fonts/inter` — run `npm install` in `mobile/`.

- **Mobile: add contacts from the field.** The Contacts tab gains a
  "+" button opening a quick-add sheet (name, phone, classification)
  that calls the same `POST /api/contacts` route as the web form —
  plan limits, rate limits and RLS all apply — then opens the new
  contact card. An agent taking a walk-in's number no longer needs
  the web app.

### Changed

- **Mobile: navigation, forms and polish pass.** Screens inherit the
  shared header style from the layout instead of re-specifying it in
  12 files; the conversation composer keyboard offset uses the real
  header height; list rows and property cards now give springy press
  feedback on both platforms (scale-down physics, not Android-only
  ripple); raw Postgres errors ("violates row-level security…") are
  translated to human copy; email addresses are validated before
  saving a contact; login and appointment forms support
  keyboard-next/go submit flow; all searches share one 250ms
  debounce (the appointment contact picker queried per keystroke);
  billing top-up opens an in-app browser tab instead of dumping into
  the system browser (new dependency: `expo-web-browser` — run
  `npm install` in `mobile/`); safe-area-derived padding replaces
  guessed bottom offsets on the property bar and map footer; photo
  strips show a "+N" chip when a listing has more than 8 images.

- **Mobile: one set of primitives, one set of tokens.** The five
  hand-rolled text-field styles, five primary-CTA implementations,
  three search bars, three bottom sheets, and five uppercase section
  labels that had drifted across screens are now single shared
  components (`TextField`, `PrimaryButton` — gradient is the brand
  rule now, `SearchBar`, `BottomSheet`, `SectionLabel`,
  `GradientHero`, `IconButton`, plus a `listCard` row chrome and a
  property-shaped skeleton). New theme tokens replace scattered
  literals: `surfaceSunken` (spec pills/previews no longer borrow the
  chat-bubble color), `backdrop`, `tabBarGlass`, `onGradient` ink,
  a shared hero shadow, and a documented `mapPin` palette; the map
  screen, property-detail marker and confetti drop their leftover
  Tailwind violet/blue for brand hues.

- **Mobile: richer panels and bolder type.** Inbox and Contacts rows
  are now elevated white cards floating on the cream canvas (rounded,
  warm-tinted shadow) instead of flat hairline-divided rows, with
  extrabold names and medium-weight previews; loading skeletons match
  the card shape. Search bars became pill-shaped raised fields, filter
  chips and tags got bolder, and Contacts' call/WhatsApp buttons sit
  on tinted green backgrounds. Every section panel across More,
  Deals, Dashboard, Calendar, Credits, Journeys, Broadcasts,
  Automations and the contact card picked up the shared card shadow,
  and the Dashboard/Credits hero glow switched from the retired
  violet to brand forest-green.

- **Journey: all journeys in one place.** `/journey` no longer opens a
  bare picker — it now lists **every** journey as a collapsible
  section (buyers by default; a dropdown at the top switches to
  property journeys). Each section header shows the subject, its
  furthest stage, and active / dropped / captured counts; expanding it
  mounts the full interactive mind map inline — advance, drop, tray,
  and imports all work without leaving the page. Sections can be
  hidden from the overview (and restored from a "Hidden journeys"
  strip at the bottom); expansion and hidden state persist per device.
  A "New journey" dialog replaces the old picker, and the focused
  single-journey view (deep links from the contact panel, inbox, and
  inventory) gains an "All journeys" back button. Internally the whole
  per-journey experience moved into a reusable `JourneySection`
  component shared by both views.

### Fixed

- **The reminder templates' quick-reply buttons failed Meta's
  submission check — "Buttons can't have any variables, newlines,
  emojis or formatting characters."** (**migration required**:
  `144_reminder_button_no_emoji.sql`) — the "Fine 👍" button
  (migration 141) had an emoji, which Meta's Quick Reply buttons
  don't allow (only plain text). Changed to plain "Fine"; the
  "Requesting reschedule" button was already unaffected. Only
  rewrites templates that haven't reached Meta yet, same as prior
  migrations, and clears the stale `submission_error` left by the
  earlier failed attempt.

- **Three of the four reminder templates couldn't actually be
  submitted to Meta — "too many variables for its length."**
  (**migration required**: `143_reminder_template_wording_fix.sql`)
  — discovered right after the Draft-submit button fix below made
  submitting them possible at all. Meta (and our own client-side
  check in `src/lib/whatsapp/template-validators.ts`, which mirrors
  it) requires at least 3 static words per `{{n}}` variable on a
  Utility template. `appointment_reminder` (5 vars, 13 static words)
  and `appointment_reminder_agenda` (6 vars, 14 static words) came up
  short from this session's own wording; `property_visit_reminder_agenda`
  (6 vars, 16 static words, migration 129) turned out to have been
  short since before this session — it was never actually submittable
  either, just never noticed since nothing offered a way to submit a
  Draft template until now. Reworded all three with a few added
  static words each (e.g. "...this is a friendly reminder **that you
  have** a scheduled meeting..."); `property_visit_reminder` already
  had exactly enough and is unchanged. `src/lib/appointments/
reminder.ts`'s local Inbox-preview copy updated to match each
  variant word-for-word.

- **A message template stuck in "Draft" (e.g. a migration-seeded one
  like `appointment_reminder`) had no way to actually be submitted to
  Meta.** Settings → WhatsApp → Templates only showed an "Edit"/
  "Resubmit" button for `APPROVED`/`REJECTED`/`PAUSED` templates —
  `DRAFT` rows had nothing but a delete icon, a dead end even though
  the backend (`PATCH /api/whatsapp/templates/[id]`) already told you
  to "use New Template to submit it instead" if you somehow got in.
  Discovered while trying to submit the new meeting-reminder templates
  below. `src/components/settings/template-manager.tsx` now shows a
  **Submit** button on `DRAFT` templates that opens the same pre-filled
  form, routed through `POST /submit` (which upserts onto the existing
  row) rather than the edit endpoint, with dialog copy that says
  "submit" instead of incorrectly claiming the template already exists
  on Meta.

- **Every appointment reminder said "your scheduled property visit,"
  even for a plain meeting, call, follow-up, or document appointment.**
  (**migration required**: `140_meeting_reminder_template.sql`) —
  `src/lib/appointments/reminder.ts` always used the
  `property_visit_reminder` template regardless of the appointment's
  `event_type`. Now `event_type === 'site_visit'` keeps that wording;
  every other type (meeting, call, follow_up, document, other) uses a
  new neutral pair, `appointment_reminder` /
  `appointment_reminder_agenda` ("...this is a friendly reminder for
  your scheduled meeting: ...") — seeded DRAFT for every account, same
  as the existing agenda variant: submit it from Settings → Templates
  and wait for Meta's approval before it starts sending for your
  account.

- **Appointment reminders (morning-of brief, 1-hour-before) never
  actually fired — the cron that sends them had no automatic
  trigger.** `checkAndSendAppointmentReminders()`
  (`src/lib/appointments/reminder.ts`) only ran when something called
  `GET /api/appointments/cron`, but that route was never registered in
  `vercel.json`'s `crons` list (checked its entire git history — it
  never has been), unlike the 5 other scheduled jobs. Nothing in the
  repo was ever calling it. Registered it in `vercel.json` on a 15-
  minute schedule, and brought its auth check in line with the other
  Vercel-scheduled cron routes — it only recognized a custom
  `x-cron-secret` header before, but Vercel's own cron invocations send
  `Authorization: Bearer $CRON_SECRET`, which it would have rejected
  even once scheduled.
  Also fixed a related gap while in this code: rescheduling an
  appointment to a new time never reset `reminder_morning_sent` /
  `reminder_1h_sent`, so an appointment whose reminder had already
  fired for its old time would silently never remind again after being
  moved (`src/app/(dashboard)/calendar/page.tsx`'s edit-appointment
  save path — the one the Calendar UI actually uses — and the
  `PUT /api/appointments/[id]` route, for any other caller).

- **Every tab switcher and URL-synced filter no-oped in production.**
  The same-pathname router bug fixed for Journey below turned out to
  affect the whole app: the Contacts / Inventory / Dashboard /
  Automations tab bars, the Settings tab + WhatsApp sub-tab switches,
  contacts/inventory filter + pagination URL sync, closing detail
  panels (clearing `?contactId=` / `?propertyId=`), the Meta-Ads
  callback param cleanup, and global-search results that land on the
  page you're already on. All now route through shared helpers
  (`src/lib/navigation.ts`: `pushUrl` / `replaceUrl`) that detect a
  same-pathname target and drive the native History API (which Next
  syncs into `useSearchParams`), falling back to the router for real
  page changes. The inbox already used this exact History-API pattern
  for its `?c=` updates — the rest of the app now matches it.

- **Journey: "All journeys" and every view switch silently did nothing
  in production.** All journey view changes are same-pathname
  navigations (`/journey` ⇄ `/journey?contact=…` ⇄ `?view=properties`),
  and the app router swallows same-pathname client transitions in
  production builds — `router.push`, `router.replace`, and `<Link>`
  all no-op (verified against a production server with a browser
  harness; dev mode works, which is how it shipped). Journey-internal
  navigation now goes through the native History API
  (`window.history.pushState`), which Next syncs into
  `useSearchParams` — every transition plus browser back/forward
  verified working in production mode. Cross-page entries (inbox /
  contact panel / inventory → journey) were never affected.

- **Journey focused view: consolidated header.** The focused journey
  now shows a subject bar — whose journey it is (name + phone, or
  property + price), live active/dropped counts, and ALL actions
  (Captured tray, Import from chat, Import inquiries, Add) in one row
  attached to the map — replacing buttons scattered across three
  disconnected right-aligned rows. The floating "Add" button inside
  the canvas is gone (it duplicated the toolbar action).

- **Journey: every add/import failed with "Nothing was added."**
  (**migration required**: `139_journey_created_by_fix.sql`) — the
  `created_by` columns on `journey_items` / `journey_events`
  (migration 131) referenced `profiles(id)`, but `profiles.id` is a
  standalone UUID — the app passes the auth uid (`profiles.user_id`),
  so every insert violated the FK. Both FKs now point at
  `auth.users(id)` like the rest of the schema (e.g. migration 077);
  131 is corrected for fresh installs. Capture/add errors also now
  surface the real database message in the toast instead of the
  misleading "Nothing was added." (which is now reserved for genuine
  "already on the journey" cases).

### Added

- **Appointment reminders now have "Fine 👍" / "Requesting reschedule"
  quick-reply buttons, and a reschedule request notifies the agent.**
  (**migration required**: `141_reminder_reschedule_buttons.sql`) — all
  four client-facing reminder templates (`property_visit_reminder`,
  `property_visit_reminder_agenda`, `appointment_reminder`,
  `appointment_reminder_agenda`) gain two quick-reply buttons. Tapping
  "Fine 👍" logs as a normal inbound reply, same as any text message.
  Tapping "Requesting reschedule" additionally stamps the appointment's
  new `reschedule_requested_at` — shown as an amber reschedule icon on
  the Calendar month view and a banner in the edit dialog — and pings
  the assigned agent directly on WhatsApp (`src/lib/whatsapp/
webhook-handler.ts`, matching the button tap back to its appointment
  via the outbound reminder's Meta message id, now recorded on
  `appointment_reminder_log.wa_message_id`). Actually moving the
  appointment to a new time clears the flag automatically. Since this
  changes the templates' structure, `property_visit_reminder` and
  `property_visit_reminder_agenda` reset to `DRAFT` for any account
  that hadn't genuinely gotten them approved by Meta yet (see the
  phantom-`APPROVED` fix above) — (re)submit all four from Settings →
  Templates.

- **Journey auto-capture of WhatsApp shares + Captured tray**
  (**migration required**: `138_journey_capture.sql`) — sharing a
  property to contacts over WhatsApp from the app (template, catalog
  card, or greeting sends in the Share dialog; also the native
  WhatsApp button when the dialog was opened for a specific client)
  now records each contact×property pair on the Journey automatically.
  Because agents share properties every day, auto-captured pairs do
  NOT crowd the mind map: they arrive **hidden** and queue in a new
  **"Captured (N)"** tray on `/journey`, where the agent promotes the
  ones worth tracking ("Show on map" / "Show all") or removes the
  noise. Any item already on the map can likewise be tucked away later
  via **"Hide from map"** in its detail sheet — record and timeline
  are kept, the card just moves to the tray. Buyer journeys also gain
  **"Import from chat"**: a retroactive scan of the contact's WhatsApp
  history (matching showcase links, property codes, and titles — the
  same logic as the contact panel's "Shared Properties" tab, now
  extracted to `src/lib/journey/chat-scan.ts`) that puts previously
  shared properties straight onto the map. Capture is idempotent:
  re-sharing never duplicates a pair, resurrects a dropped branch, or
  un-hides a tucked-away one. New columns: `journey_items.source`
  ('manual' | 'whatsapp_share' | 'chat_import' | 'inquiry_import') and
  `journey_items.hidden`; `journey_events` gains 'hidden'/'unhidden'
  event types.

- **Deep links: web URLs open the mobile app** — the app now maps the
  web's URL shapes to native screens (`mobile/app/+native-intent.ts`):
  `https://convoreal.com/?property_id=…` → property detail, `?contactId=`
  → contact, `?c=` → conversation, plus `/inventory`, `/pipelines`,
  `/calendar`, `/journey`, `/broadcasts`, `/settings`. `convoreal://`
  scheme links work immediately; https App/Universal Links are fully
  declared (Android intent filters + iOS associated domains, app ids
  `com.convoreal.app`) and the web now serves the verification files —
  `/.well-known/assetlinks.json` and `/.well-known/
apple-app-site-association`, env-gated on `ANDROID_APP_CERT_SHA256` /
  `APPLE_TEAM_ID` — so they activate with the first EAS build's signing
  cert (OS-level verification can't point at Expo Go).

- **Mobile app: "warm estate" redesign from user-supplied reference
  (`mobile/`)** — full visual system swap to match the chosen design
  direction: cream canvas + deep forest-green primary + mint-lime
  accents (replacing violet), label-less floating glass tab bar with a
  filled circle on the active tab, property cards restructured to the
  reference (photo framed inside a white card, floating mint status /
  distance chip, title–price row, bordered spec pills), property
  detail gains a thumbnail strip over the hero pager and a sticky
  price + CTA bar (WhatsApp Owner / Open Maps), inbox header becomes a
  greeting ("Hi, {name}") with avatar and a mint credits chip, map
  markers become mint price pills, and the app icon/splash regenerate
  in the green identity. All screens shift via the shared token theme;
  dark mode gets a green-tinted variant.

- **Mobile app: location suite — GPS near-me, locality autocomplete,
  native maps (`mobile/`)** — the phone now does everything the web's
  geo stack does, plus what only a phone can. Properties gains a
  **"Near me"** chip (device GPS → the same tiered `near_*` search the
  web inventory uses, with 2/5/10/25 km radius picker and distance /
  "In area" badges on cards), the search box doubles as the web's
  **Google locality autocomplete** (via the existing `/api/maps/
autocomplete` + `place-details` proxies — key stays server-side;
  degrades to plain text search when unconfigured), a **native map
  screen** renders the current search as pins (tap through to the
  property), and property details embed a mini-map when coordinates
  exist. Coordinates keep self-healing via the API's geocode tier. New
  deps: expo-location, react-native-maps (SDK 57 bundled versions).

- **Mobile app: design language pass — motion, gradients, signature
  moments (`mobile/`)** — the companion app graduates from clean-
  utilitarian to premium-playful: violet→fuchsia brand gradient
  (buttons, login hero, Overview hero card), a floating frosted-glass
  pill tab bar with haptic tab switches, staggered spring entrances
  and press-scale physics on lists, a shared haptic vocabulary (send /
  success / warn), shimmer skeletons, Instagram-style gradient story
  rings for HOT leads atop the inbox, full-bleed photo property cards
  with gradient scrims, count-up animated stats, a confetti burst when
  a deal moves to Closed Won, and a branded app icon + splash
  (chat-bubble-house mark, generated by
  `mobile/scripts/generate-icons.js`) replacing the default Expo
  assets. New deps: expo-linear-gradient, expo-haptics, expo-blur.

- **Mobile app: Overview, Broadcasts (view), Automations toggles,
  Journeys (read-only) (`mobile/`)** — four more web features arrive
  on mobile via the More tab. Overview: stat cards for today's
  unread/messages/appointments, open-pipeline value, deals won, hot
  leads and available listings. Broadcasts: campaign list with live
  send/delivered/read progress bars (auto-refreshes while a campaign
  is sending) plus per-recipient status detail with filters —
  composing stays on the web. Automations: on/off switches driven by
  the validating `PATCH /api/automations/[id]` route, plus WhatsApp
  flow statuses — builders stay on the web. Journeys: read-only
  per-buyer stage lists rendered from the same `journey_items` rows as
  the web mind map. Billing and Team settings remain deliberately
  web-only (Play-billing policy and admin surface).

- **Mobile app: core Engine tranche — Inventory, Deals, Calendar,
  Templates (`mobile/`)** — the companion app grows from
  inbox+contacts to the core Engine pillars, in a 5-tab layout (Inbox /
  Contacts / Properties / Deals / More). Properties: list powered by
  the same `GET /api/properties` search the web uses (natural-language
  queries like "2bhk in whitefield under 80L" work), listing-type
  filters, infinite scroll, and a detail screen with photo pager,
  specs, features and owner link. Deals: pipeline switcher, stage
  strip with counts and per-stage value totals, and a move-stage sheet
  applying the web kanban's exact status + property-status side
  effects. Calendar: upcoming appointments grouped by day with
  complete/cancel, plus a create form (type, date/time picker,
  location, contact search) writing the same row shape as the web's
  schedule dialog — cron-driven WhatsApp reminders apply unchanged.
  Inbox thread gains an approved-template picker with {{n}} variable
  inputs and live preview — the compliant way to reach customers
  outside the 24-hour window (text-header templates in v1). The More
  tab hosts Calendar, profile/credits, and a directory of
  deliberately-web-only features (flow builder, broadcasts, Journey,
  analytics, billing).

- **Mobile app: WhatsApp OTP sign-in + rich UI pass (`mobile/`)** —
  the companion app now signs in with a WhatsApp one-time code as the
  primary flow (6-digit code boxes, resend timer; email/password as
  fallback) — a mobile-first capability the web doesn't have — and the
  phone-verification gate is a full native OTP flow instead of a
  redirect-to-web stub. UI rebuilt with a light/dark design system:
  inbox with search, status/unread filters, live AI-credits chip and
  skeleton loaders; WhatsApp-style thread with day separators, delivery
  ticks (✓/✓✓/read), failed-send reasons, bot markers, and images
  rendered through the auth-gated media proxy with expired-media
  placeholders; contacts with classification colors; settings with
  profile, credits and role cards.

- **Mobile companion app scaffold (`mobile/`)** — Phase 1 of the plan in
  `docs/mobile-app-implementation-plan.md`: an Expo SDK 57 + expo-router
  app (Android-first, iOS-ready) living in this repo as a self-contained
  npm project. Ships email/password login against the shared Supabase
  project (session AES-encrypted at rest, key in Keychain/Keystore), the
  migration-137 phone-verification gate, a realtime inbox and
  conversation thread (Supabase Realtime + TanStack Query persisted to
  AsyncStorage for offline reads), text replies via
  `POST /api/whatsapp/send`, and a contacts tab with native dialer /
  WhatsApp deep links. Run it with `cd mobile && npm install && npm
start` (see `mobile/README.md`). Root tsconfig/eslint/Vercel configs
  ignore `mobile/`, so web builds and deploys are unaffected.

- **API routes now accept `Authorization: Bearer <access_token>`** —
  the mobile app has no cookies, so `createClient()` in
  `src/lib/supabase/server.ts` (the chokepoint every API route's
  Supabase client comes from) now attaches a bearer JWT to PostgREST
  requests (RLS enforced identically to cookie sessions) and validates
  it via GoTrue, falling back to the existing cookie session when the
  header is absent or not a JWT (Vercel Cron's `Bearer ${CRON_SECRET}`
  stays on the cookie path). No per-route changes; web behavior
  unchanged.

- **Journey mind map** (**migration required**: `131_journey_mindmap.sql`) —
  a new `/journey` canvas that renders one relationship's full funnel as
  a mind map instead of a kanban. Open a buyer's journey and their card
  fans out to every property shared with them, each property tracing
  left-to-right through the stages it has reached (Shared → Shortlisted
  → Visited → Owner Meeting → Token & Legal → Registration → Brokerage
  Paid — fully customisable per account: rename, recolor, reorder,
  add/remove stages). Columns render only up to the furthest stage any
  item has reached; properties that fell out of the running stay visible
  at the stage where they died, in red, with the drop reason on the
  card. The same rows read in reverse give the seller view: open a
  property's journey to see every interested contact racing through the
  same stages. Click any node for a detail sheet with a stage progress
  rail, an append-only event timeline, and advance / move / drop-with-
  reason / reactivate / remove actions; hover a frontier card for a
  one-click advance. Buyer journeys can bulk-import the contact's
  existing property inquiries as the first stage. Entry points: sidebar
  ("Journey"), the contact panel's "Journey Map" action, a journey icon
  in the inbox thread header, and a "Journey" button on inventory rows.
  Built on the same React Flow canvas stack as the chatbot flow editor.
  New tables: `journey_stages`, `journey_items`, `journey_events` (all
  RLS-scoped per account).

- **New building-construction themed loader for the property
  inventory list, paired with the ConvoReal wordmark like every other
  page loader.** `PropertyConstructionLoader`
  (`src/components/ui/property-construction-loader.tsx`) — a crane
  swinging beside a building that rises floor by floor, then fades to
  rebuild. Replaces the radar-pin loader on Inventory's "Loading
  property inventory" state, now shown alongside `ConvoRealLoader`
  underneath it, matching the `[themed icon] + ConvoRealLoader + text`
  convention already used on Pipelines, Contacts, Pulse, and other
  pages.

- **Name Tag now shows next to a contact's name everywhere, not just 3
  places.** `contacts.name_tag` (a short internal qualifier like "Bank
  DSA", migration 122) previously only rendered in the Contacts list,
  contact detail view, and inbox sidebar. Extracted a shared
  `NameTagBadge` component (`src/components/contacts/name-tag-badge.tsx`)
  and wired it into every other place a contact's name is displayed:
  Agents Directory (list + detail), inbox conversation list and thread
  header, pipeline kanban cards, broadcast recipient tables, calendar
  (agenda/team views, smart-add preview, mention picker), Today page,
  Match Radar and Pulse event feeds, the dashboard's Active Users
  widget, property owner/interested-contact displays and every
  share-contact dialog, the shared searchable-contact picker
  components, global command-palette search, duplicate-contact
  merging, referrer autocompletes, and automation/flow run logs. Several
  of these needed `name_tag` added to their underlying Supabase
  `.select()` queries and local TypeScript interfaces — it was silently
  absent from the data, not just the UI, in those spots.

- **Showcase Pulse: dedupe, filters, and an anonymous-visitor nudge.**
  Further Pulse timeline polish on top of the identity-stitching /
  scroll fixes below:
  - **Duplicate collapsing**: consecutive events for the same session,
    event type, and property within 5 minutes now collapse into one
    row with a `×N` repeat badge instead of N separate lines
    (`src/lib/pulse/dedupe-feed.ts`).
  - **Filter pills**: All Activity / Property Views / Identified Only,
    above the timeline.
  - **Anonymous-visitor nudge**: when 60%+ of a feed of 5+ events has
    no attributed contact, a banner points the agent at Inventory →
    Share Showcase → "Send personally" — the one flow that reliably
    gets a name attached.

- **Showcase page: next-step CTAs for visitors.** Two cards under the
  hero on the public showcase (`src/components/showcase/
showcase-view.tsx`) nudge visitors toward the two things the agent
  most wants from them:
  - **"Get Deal Alerts"** — opens the existing requirements modal
    (already feeds Match Radar for future property matches); framed
    as never missing a hot or urgently-priced listing.
  - **"List My Property"** — links to the previously-unlinked `/list`
    self-serve submission page (`src/app/list/page.tsx`), for visitors
    who have their own property to sell or rent.

- **Showcase Pulse: fewer "Anonymous Guest" entries, and a scrollable
  timeline.** Two fixes to the visitor activity feed (Dashboard →
  Pulse):
  - **Identity stitching on the two other places a visitor reveals
    who they are.** The per-contact `?v=` share link already tagged
    events by name; now the same retroactive stitch (already used
    there) also fires when a visitor submits the showcase inquiry
    form (`/api/public/inquiry`) or types their phone into the "Ask
    about this property" chat (`/api/public/ask`) — their earlier
    (and future) "Anonymous Guest" events from that browser session
    get attributed to the real contact once their phone number is
    known. Extracted the shared session-key helper
    (`src/lib/pulse/session-key.ts`) that three components were each
    reimplementing.
  - **Live Event Timeline no longer forces scrolling through the
    entire feed to reach Top Listings.** The timeline (up to 100
    events) now scrolls in its own `max-h-[600px]` panel instead of
    growing the whole page — most noticeable on mobile, where the two
    columns stack.

- **Validate WhatsApp Flow JSON directly against Meta.** Settings →
  WhatsApp → WhatsApp Flows now has a "Validate Against Meta" button
  alongside Publish. It uploads the Buyer Preference Intake Flow JSON
  to Meta's asset validator and reports the real result — without
  publishing — so a change to the flow blueprint
  (`src/lib/whatsapp/preference-flow.ts`) can be checked against Meta's
  actual component rules before going live, instead of relying only on
  hand-coded assumptions in unit tests (as happened with the
  `init-value`-inside-`Form` bug fixed above).
  - `validatePreferenceFlowJson` (`src/lib/whatsapp/meta-flow-service.ts`)
    — creates the flow container on Meta if needed but never calls
    `/publish`.
  - `POST /api/whatsapp/flows/validate` — new route backing the button.

- **On-brand 404 / error pages.** The stock "This page could not be
  found" is replaced everywhere with real-estate-flavored copy in a
  shared "unreliable agent" voice, plus the static house glyph from
  the new loader family (`src/components/ui/property-house-glyph.tsx`)
  so it visually matches.
  - `src/app/not-found.tsx` / `error.tsx` — public 404 and error
    boundary ("Site Visit Cancelled" / "Our Agent Is Running Late").
  - `src/app/global-error.tsx` — deliberately dependency-free fallback
    for a root-layout crash.
  - `src/app/(dashboard)/not-found.tsx` / `error.tsx` — in-app variants
    that render inside the sidebar shell for signed-in users
    ("This Listing Walked Off the Market" / "Hold On, Just Wrapping
    Up a Call").

- **Real-estate-themed loading states.** Two on-brand replacements for
  the generic spinner, both pure SVG/CSS (no icon-library dependency)
  and driven by the same `--primary`/`--card` tokens as the rest of the
  UI, so they follow whichever of the 5 accent themes is active.
  - `PropertyRadarLoader` (`src/components/ui/property-radar-loader.tsx`)
    — a map pin broadcasting expanding rings, echoing Match Radar's
    "still searching" language. Now used for the inventory list's
    loading state and the WhatsApp broadcast "Sending..." step.
  - `PropertyBlueprintLoader`
    (`src/components/ui/property-blueprint-loader.tsx`) — a
    single-stroke house that draws itself (outline → door → window)
    then fades to redraw. Now used for the AI flyer image-generation
    overlay and the property-image upload button.
  - Both respect `prefers-reduced-motion` (freeze on a static frame)
    and expose `role="status"` / `aria-label` for screen readers.

- **Owner property status digests.** Property owners/sellers get an
  automatic WhatsApp update about buyer activity on their listings —
  new enquiries, shortlisted buyers (pipeline entries), scheduled site
  visits, and showcase views — at a per-account cadence (daily, or
  weekly on Monday mornings IST), and **only when there's new
  activity** in the period.
  - **Consent-first**: before anything recurring, each owner gets a
    one-time consent request (Yes/No buttons) — digests flow only after
    they say yes, and the owner's choice always overrides the account
    setting. They can flip it anytime by replying "STOP UPDATES" /
    "START UPDATES".
  - Delivery is template-first (`owner_digest_consent` +
    `owner_property_digest`, both Utility) with a free-form upgrade when
    the owner's 24h window is open; one-click template submission from
    Settings.
  - Configure in Settings → WhatsApp → "Owner Property Digest";
    cron at `/api/cron/owner-digest` (registered in vercel.json),
    deduped per IST day via the `owner_digest_log` ledger.

**Migration required**: `supabase/migrations/126_owner_property_digest.sql`
(adds `owner_digest_settings`, `owner_digest_log`, and
`contacts.owner_digest_consent` / `owner_digest_consent_requested_at`).

- **Native WhatsApp Flows — buyer preference intake.** Buyers can now
  fill/update their budget, locality, property-type and expected-ROI
  preferences inside a WhatsApp form screen (a native Meta Flow), instead
  of a back-and-forth text conversation.
  - Texting "update my preferences" (or tapping an `update_preferences`
    button) sends the form; submissions save straight onto the contact
    and get a confirmation summary in the chat thread.
  - Settings → WhatsApp now has a **WhatsApp Flows** card showing the
    flow's publish status with a one-click "Set Up & Publish Preference
    Flow" button (and re-sync after updates).
  - `POST /api/whatsapp/flows/setup` — one-click create/publish of the
    flow on Meta for the tenant's WABA: generates and registers the
    RSA-2048 encryption keypair, uploads the Flow JSON, publishes, and
    records it in the new `whatsapp_meta_flows` registry.
  - `POST /api/whatsapp/flows/send` — agent-initiated send to a contact.
  - New per-tenant encrypted data-exchange endpoint
    (`/api/whatsapp/flows/endpoint/[accountId]`) implementing Meta's
    Flows crypto handshake (RSA-OAEP + AES-GCM, flipped-IV responses),
    health-check pings, prefill on open (INIT) and submit handling.
  - Requires the official Meta Cloud API integration (not sandbox).

**Migration required**: `supabase/migrations/125_whatsapp_meta_flows.sql`
(adds `whatsapp_meta_flows`, `whatsapp_meta_flow_sessions`, and flow
encryption-key columns on `whatsapp_config`).

Foundation for multi-user accounts. Every ConvoReal install becomes
multi-tenant on the database side: a single user's signup creates a
fresh "account", and every row is scoped to that account rather than
to the user directly. The user-visible invite / members surface lands
in follow-up PRs gated by the `'account_sharing'` beta feature flag —
this release is wiring with no behaviour change on its own. Existing
self-hosted instances keep working: every existing user is backfilled
as the sole owner of their own account and sees identical data.

### Fixed

- **Signing in would sometimes get stuck bouncing forever between
  `/dashboard` and `/profile-setup`, both showing nothing but the
  ConvoReal splash** — first noticed after the Owners Den migrations
  landed, which made the dashboard shell's profile-row query (now
  joined against `accounts`, `org_role`, `team_id`, `is_read_only`)
  slower and occasionally flaky. `useAuth`'s `fetchProfile`
  (`src/hooks/use-auth.tsx`) treated any failed fetch the same as "this
  user genuinely has no profile row": the dashboard shell read that as
  "no profile" and redirected to `/profile-setup`, whose own (fresh)
  fetch would then succeed and redirect straight back — and if the next
  dashboard fetch happened to fail again, the cycle repeated
  indefinitely. `fetchProfile` now retries once after a short delay
  before giving up, and surfaces a distinct `profileError` state so a
  real fetch failure is no longer confused with "no profile yet".
  `src/app/(dashboard)/dashboard-shell.tsx` now holds still and shows a
  "couldn't load your profile — Retry" screen instead of redirecting
  when `profileError` is set.

- **Favoriting a Contacts quick-filter (e.g. "Needs Review") favorited
  the whole unfiltered Contacts list instead.** The quick-filter tabs
  (All Contacts / Needs Review / Transacted / Active Buyers) were
  plain component state with no URL param, so the page-level Favorite
  star — which only knows the URL — could never tell them apart, and
  the filter itself reset to "All Contacts" on every reload anyway.
  Synced the active quick-filter to a `?filter=` param
  (`src/app/(dashboard)/contacts/contacts-content.tsx`), and the
  Favorite button now labels/links the exact filtered view, e.g.
  "Contacts — Needs Review" → `/contacts?filter=pending_review`
  (`src/app/(dashboard)/contacts/page.tsx`).

- **Property Documents upload showed a plain spinner while Property
  Images (right above it, same form) showed the themed loading
  animation.** Both are "Uploading..." buttons in the property form's
  media section, but only Images was switched over when the
  real-estate-themed loaders shipped. Documents now uses the same
  `PropertyBlueprintLoader` (`src/components/inventory/property-form.tsx`).
- **Every page's loading state used a different icon size and spacing
  for its themed loader**, so the loading UI felt inconsistent and easy
  to miss when hopping between pages (Pulse's heartbeat loader read
  noticeably bigger than Flows' node loader, Contacts' and the inbox
  panels' loaders were tiny by comparison, some pages skipped the
  loading-text line entirely). Standardized every full-page/section
  themed loader on one layout — 104px icon, 20px `ConvoRealLoader`
  wordmark directly beneath it, a loading-text line under that — across
  Pulse, Radar, Flows (list, detail, runs), Automations (edit, logs),
  Broadcasts (list, detail), Calendar, Requirements, Ads, Contacts
  (list, import), and the inbox conversation list and message thread.
  Left untouched: small inline sub-panel spinners nested inside an
  already-loaded page (e.g. Agents' per-card "loading notes") and the
  bare wordmark-only loaders used where a page has no themed icon at
  all (app shell, admin, profile setup, join-by-invite) — both are a
  deliberately different, smaller category from the noticeable
  full-page loaders this pass targeted.

- **Calendar voice logging ("tap the mic and say it") was silently
  broken for every visitor.** A site-wide `Permissions-Policy:
microphone=()` header (`next.config.ts`) unconditionally vetoed
  microphone access before the browser's own per-site permission
  prompt could matter — no amount of allowing the mic in Chrome would
  have worked. Scoped the policy to `microphone=(self)`. Also stopped
  masking the real cause behind a single "access denied" toast:
  `src/components/calendar/mic-error.ts` now maps `NotFoundError` /
  `NotReadableError` / etc. to a message that names the actual problem
  and, for genuine permission denials, points at the address-bar
  site-info icon rather than the OS-level toggle.
- **WhatsApp preference flow JSON failed Meta's publish validation**
  ("Property 'init-value' is not allowed in 'TextInput' component.").
  Per-field `init-value` is only valid on inputs outside a `Form`
  component; ours are Form-wrapped, so the bindings now live on the
  Form's `init-values` map instead (`src/lib/whatsapp/
preference-flow.ts`).
- **WhatsApp preference flow JSON also failed Meta's publish
  validation** on `min_budget`/`max_budget`/`min_roi`
  ("Expected property 'min_budget' to be of type 'number' but found
  'string'.") — caught by running the new "Validate Against Meta"
  check (above) against a real WABA. Those three screen-data fields
  fed `TextInput`s with `'input-type': 'number'`, so Meta requires the
  schema type to be `'number'`, not `'string'`. Changed the schema
  types and `buildPreferencePrefillData` to emit real numbers (`0` as
  the "not set yet" sentinel, since a number field can't be `''`).
  Re-validated against Meta after the fix: zero validation_errors.
- **System-initiated WhatsApp sends (owner-update digests, bot replies)
  crashed with "null value in column "user_id" of relation
  "conversations" violates not-null constraint"** whenever the
  recipient didn't already have a conversation row. `user_id` on
  `contacts`/`conversations` is still `NOT NULL` — a legacy holdover
  from the pre-account tenancy model — but `sendWhatsAppMessageAndPersist`
  (`src/lib/whatsapp/meta-api-dispatcher.ts`) fell back to `null` when
  no acting user triggered the send. Now falls back to the account's
  `owner_user_id` instead.
- **Meta could never publish the Buyer Preference Intake flow, and
  once published the flow would have failed for every real buyer.**
  `src/proxy.ts` (this Next.js version's `middleware.ts`) gated every
  `/api/whatsapp/*` request behind a logged-in browser session unless
  the path contained `/webhook`. `/api/whatsapp/flows/endpoint/
[accountId]` — the server-to-server callback Meta calls directly for
  health-check pings, `INIT`, and `data_exchange` — carries no session
  cookie and doesn't match `/webhook`, so it got a blanket 401 before
  the route handler (which already authenticates via HMAC signature +
  RSA/AES encryption) ever ran. That's what kept Meta's publish health
  check permanently `BLOCKED` with `endpoint_available`. Added an
  explicit exemption for that one path.

### Changed

- **Tenancy moves from per-user to per-account.** RLS on every
  domain table (contacts, conversations, messages, broadcasts,
  automations, flows, pipelines, templates, tags, …) now checks
  account membership via a new SECURITY DEFINER helper
  `is_account_member(account_id, min_role)` instead of
  `auth.uid() = user_id`. The `user_id` columns stay on every row
  for assignment / audit but no longer enforce isolation.
- **WhatsApp config is one-per-account, not one-per-user.** The
  `whatsapp_config.UNIQUE(user_id)` constraint is replaced by
  `UNIQUE(account_id)`.
- **`flow_runs` idempotency key swaps to `(account_id, contact_id)`**
  so two accounts sharing a contact phone number can each run their
  own flows independently.
- **The signup trigger (`handle_new_user`) now also creates a
  personal account** and links the new profile to it as `owner`.

### Changed

- **Flow-media storage is now account-scoped.** Migration 016
  pathed uploaded files under `auth.uid()/...`, which orphaned
  flow media when a teammate left a shared account. New uploads
  go under `account-<account_id>/...` and any account member
  with the right role can edit them. Legacy paths remain
  writable by the original uploader for backward compatibility.
- **Webhook contact lookup now pre-filters in SQL.** Previously
  pulled every contact in an account just to JS-filter to one
  row by phone — fine when account = one user, painful when
  account = team. Pre-filter by phone suffix on the database
  side; re-apply `phonesMatch` on the (typically 0-2 row)
  candidate set.

### Migration required

- `supabase/migrations/020_account_sharing_followups.sql` —
  composite partial indexes on `automations(account_id,
trigger_type) WHERE is_active` and `flows(account_id) WHERE
status='active'` for the engine dispatch hot path; updated
  `flow-media` storage RLS to allow account-member writes under
  the new path convention. Idempotent.

- **Role-aware UI gating across the app.** The inbox composer's
  send button + textarea, the "New broadcast / automation / flow"
  buttons, the "Add pipeline / deal" buttons, and the "Add /
  Import contact" buttons are now disabled-with-tooltip for
  viewers (and for agents on settings-class actions). Choice:
  show-but-disable rather than hide, so the UI never feels
  silently broken to a teammate looking at a feature they don't
  yet have permission for.
- **Sidebar surfaces the active account** above the user info
  when the `account_sharing` beta flag is on. Solo users keep
  the original layout (their account is named after them, so
  duplicating it would just add visual noise).

### Fixed

- **Inbound WhatsApp messages now land in the shared inbox.** The
  webhook + automations + flows engines used to route inbound
  events by `user_id`, which after the 017 migration only matched
  the WhatsApp config owner's automations / flows — teammates'
  rules never fired. PR 8 of the multi-user series flips every
  lookup to `account_id` so any member of the account sees the
  inbound message and any teammate's automation or flow can react
  to it. Also fixes incipient NOT NULL violations on
  `automation_logs`, `automation_pending_executions`, `flow_runs`,
  and `deals` — those tables gained `account_id NOT NULL` in 017
  but the engines hadn't yet been updated to populate it.

### Added

- **Account & member management API** — server-side endpoints
  for the upcoming Members tab UI. All routes are role-gated and
  return Supabase-RLS-scoped data.
  - `GET /api/account` — caller's account + role. Any member.
  - `PATCH /api/account` — rename the account. Admin+.
  - `GET /api/account/members` — list members. Email visible to
    admin+ only; agents/viewers see name + avatar + role +
    joined date.
  - `PATCH /api/account/members/[userId]` — change a member's
    role. Admin+. Owner promotion/demotion goes through the
    transfer endpoint instead.
  - `DELETE /api/account/members/[userId]` — remove a member.
    Admin+. The removed user keeps their login and is moved to a
    freshly-created personal account (mirror of the signup flow).
  - `POST /api/account/transfer-ownership` — owner only. Atomic
    swap with the named member.
- **Invitation API + redeem flow** — the no-email, link-only
  invite path. Backend is complete; the Members tab UI that
  drives it lands in a follow-up.
  - `GET /api/account/invitations` — list outstanding (admin+).
  - `POST /api/account/invitations` — create an invite, returns
    the plaintext token + share URL **exactly once** (we store
    only the SHA-256 hash on the row). Body
    `{ role, expiresInDays?, label? }`. Admin+.
  - `DELETE /api/account/invitations/[id]` — revoke (admin+).
  - `GET /api/invitations/[token]/peek` — public, per-IP
    rate-limited. Returns `{ ok, account_name, role, expires_at }`
    or `{ ok: false, reason }` so the join page can render
    "You're being invited to <Account> as <Role>".
  - `POST /api/invitations/[token]/redeem` — authenticated.
    Atomically moves the caller's profile to the inviter's
    account and cleans up the orphan personal account. Refuses
    with 409 if the caller's current account already contains
    domain data (no silent data loss).

### Migration required

Apply against your Supabase project before deploying this version:

- `supabase/migrations/017_account_sharing.sql` — introduces the
  `accounts` and `account_invitations` tables plus an
  `account_role_enum` type; adds `account_id` to every
  user-scoped table and backfills it; rewrites every RLS policy;
  replaces the new-user trigger. Idempotent. **No data loss** —
  every existing user is mapped to a freshly-created account
  with role `owner` and every existing row of theirs is linked
  to that account.
- `supabase/migrations/018_account_member_rpcs.sql` — adds three
  `SECURITY DEFINER` RPCs (`set_member_role`,
  `remove_account_member`, `transfer_account_ownership`) that
  back the member-management API. They self-check the caller's
  role and raise SQLSTATE `42501` / `22023` on forbidden / bad
  input so the API layer can map cleanly to 403 / 400.
  Idempotent.
- `supabase/migrations/019_invitation_rpcs.sql` — adds two
  `SECURITY DEFINER` RPCs: `peek_invitation` (anonymous read by
  token hash, returns a fixed-shape JSON envelope) and
  `redeem_invitation` (authenticated atomic move + orphan
  cleanup, with a domain-data safety check). Both bypass the
  RLS that would otherwise block their reads/writes. Idempotent.
