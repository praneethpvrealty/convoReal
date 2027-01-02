/**
 * Copilot guided-tour registry.
 *
 * Tours are fully deterministic — no AI involved. Each tour is an
 * ordered list of steps; a step points at an element tagged with a
 * `data-tour` attribute somewhere in the dashboard, and the engine
 * (copilot-context.tsx) spotlights it, waits for the user to act,
 * then advances. Keeping this as plain data means tours are
 * unit-testable in node and the AI layer can reference them by id
 * without ever generating steps itself.
 */

export type AdvanceOn = 'click-target' | 'next' | 'route-change';

export interface TourStep {
  /** Pathname this step lives on, e.g. '/contacts'. */
  route: string;
  /** 'exact' (default) or 'prefix' pathname matching. Use 'prefix'
   *  with route '/' for steps reachable from anywhere (sidebar nav). */
  routeMatch?: 'exact' | 'prefix';
  /** Required query params, e.g. { tab: 'pulse' } for dashboard tabs. */
  query?: Record<string, string>;
  /** data-tour attribute value of the element to spotlight. */
  target: string;
  title: string;
  body: string;
  advanceOn: AdvanceOn;
  /** Skip this step when the NEXT step's route already matches —
   *  e.g. "click Contacts in the menu" while already on /contacts. */
  skipIfNextRouteActive?: boolean;
  /** Target lives in the sidebar — open the mobile drawer first. */
  requiresSidebar?: boolean;
  /** Target lives in the Helper panel — keep the panel open for it. */
  inHelper?: boolean;
}

export type MobileAdvanceOn = 'press-target' | 'next';

/**
 * A tour step for the Expo app. Unlike web steps the native engine
 * navigates itself (router.push on `screen`), so there are no nav
 * steps and no route matching modes — just spotlight and advance.
 * The app keeps a hand-ported copy of these (mobile/lib/copilot-tours.ts,
 * guarded by src/lib/mobile-parity.test.ts); the server reads them to
 * know which tours may start on the app at all.
 */
export interface MobileTourStep {
  /** Expo Router href the engine navigates to before spotlighting. */
  screen: string;
  /** Registered tour-target id on that screen. */
  target: string;
  title: string;
  body: string;
  advanceOn: MobileAdvanceOn;
}

export interface Tour {
  id: string;
  title: string;
  /** One-liner for the Guides list and the AI tour catalog. */
  description: string;
  /** Phrasings (English / Hindi / Hinglish) the deterministic intent
   *  matcher checks before any AI call is made. */
  triggers: RegExp[];
  steps: TourStep[];
  /** Present only when the whole task can be walked through in the
   *  mobile app. A tour without them is desktop-web only there. */
  mobileSteps?: MobileTourStep[];
}

/** Step reachable from any dashboard page. */
const ANYWHERE = { route: '/', routeMatch: 'prefix' as const };

export const TOURS: Tour[] = [
  {
    id: 'helper-commands',
    title: 'Tell the Helper what to do',
    description:
      'Schedule a visit, change or add a listing or contact by speaking or typing to the Helper, then confirm the card',
    triggers: [
      /\b(?:voice|spoken)\s+(?:commands?|instructions?)\b/i,
      /\b(?:speak|talk|bol(?:o|kar|ke)?)\b.{0,20}\b(?:helper|assistant|copilot)\b/i,
      /\b(?:helper|assistant|copilot)\b.{0,30}\b(?:by voice|with (?:my )?voice|mic|bol ?kar|bol ?ke|commands?)\b/i,
      /\bhow\b.{0,25}\b(?:tell|ask)\b.{0,10}\b(?:the )?(?:helper|assistant|copilot)\b.{0,20}\bto\b/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        inHelper: true,
        target: 'copilot-mic',
        title: 'Speak to the Helper',
        body: 'Tap the **mic** and say what you want done, in English, Hindi, Kannada, Telugu or Tamil. A clear instruction is sent as soon as you stop.',
        advanceOn: 'next',
      },
      {
        ...ANYWHERE,
        inHelper: true,
        target: 'copilot-composer',
        title: 'Or type it',
        body: 'Type the same thing here, like **Site visit with Ramesh tomorrow 5 pm**, **Change the Whitefield villa price to 1.75 crore** or **Add a 3 BHK in HSR Layout, 1.8 crore**. Name a listing the way you say it; no property ID needed.',
        advanceOn: 'next',
      },
      {
        ...ANYWHERE,
        inHelper: true,
        target: 'copilot-composer',
        title: 'Nothing is saved until you confirm',
        body: 'The Helper shows a card with every field it understood. Check it and tap **Confirm**. If a change was wrong, tap **Undo**. \u2705',
        advanceOn: 'next',
      },
    ],
    mobileSteps: [
      {
        screen: '/(app)/(tabs)',
        target: 'copilot-button',
        title: 'Speak or type to the Helper',
        body: 'Open the Helper, tap the **mic** and say what you want done, in English, Hindi, Kannada, Telugu or Tamil. Or type it, like **Site visit with Ramesh tomorrow 5 pm** or **Change the Whitefield villa price to 1.75 crore**. No property ID needed.',
        advanceOn: 'next',
      },
      {
        screen: '/(app)/(tabs)',
        target: 'copilot-button',
        title: 'Nothing is saved until you confirm',
        body: 'The Helper shows a card with every field it understood. Check it and tap **Confirm**; tap **Undo** if a change was wrong. Tap the Helper to try it. \u2705',
        advanceOn: 'press-target',
      },
    ],
  },
  {
    id: 'add-contact',
    title: 'Add a contact',
    description: 'Save a new lead or customer with their phone number',
    triggers: [
      /add.{0,20}(contact|lead|customer)/i,
      /(contact|lead|customer).{0,20}(add|create|save|kaise|kese|banau|banao|jodo)/i,
      /naya (lead|contact|customer)/i,
      /new (lead|contact|customer)/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-contacts',
        title: 'Open Contacts',
        body: 'All your leads and customers live here. Click **Contacts** in the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/contacts',
        target: 'add-contact',
        title: 'Add your contact',
        body: 'Click the **Add Contact** button.',
        advanceOn: 'click-target',
      },
      {
        route: '/contacts',
        target: 'add-contact',
        title: 'Almost done!',
        body: 'Fill in the name and WhatsApp number, then press Save. For buyers, set **Looking to** as Buy, Rent or Either — it keeps their matches relevant. That’s it! \u{1F389}',
        advanceOn: 'next',
      },
    ],
    mobileSteps: [
      {
        screen: '/(app)/(tabs)/contacts',
        target: 'add-contact',
        title: 'Add your contact',
        body: 'This is the **Add contact** button — tap it to save a new lead.',
        advanceOn: 'press-target',
      },
    ],
  },
  {
    id: 'add-property',
    title: 'Add a property',
    description: 'List a new property with price, location and photos',
    triggers: [
      /\b(?:add|create|list)\b.{0,20}\b(property|listing|flat|plot|villa|house)\b/i,
      /\b(property|listing|makaan|ghar)\b.{0,20}\b(add|create|list|dalu|dalo|jodo)\b/i,
      /nay[ai] (property|listing)/i,
      /^\s*new (property|listing)\s*[?.!]?\s*$/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-inventory',
        title: 'Open Inventory',
        body: 'Your properties live in **Inventory**. Click it in the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/inventory',
        target: 'add-property',
        title: 'Add your property',
        body: 'Click the **Add Property** button.',
        advanceOn: 'click-target',
      },
      {
        route: '/inventory',
        target: 'add-property',
        title: 'Almost done!',
        body: 'Add the price, location and photos, then press Save. Buyers see exactly what you enter here.',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'connect-whatsapp',
    title: 'Connect WhatsApp',
    description:
      'Link your WhatsApp Business number to unlock chats and broadcasts',
    triggers: [
      /connect.{0,20}whatsapp/i,
      /whatsapp.{0,20}(setup|set up|connect|link|jodo|lagao|kaise|kese)/i,
      /(set ?up|link).{0,15}whatsapp/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-settings',
        title: 'Open Settings',
        body: 'WhatsApp setup is in **Settings**. Click it at the bottom of the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/settings',
        routeMatch: 'prefix',
        target: 'settings-tab-whatsapp',
        title: 'Go to the WhatsApp tab',
        body: 'Click the **WhatsApp** tab.',
        advanceOn: 'click-target',
      },
      {
        route: '/settings',
        routeMatch: 'prefix',
        query: { tab: 'whatsapp' },
        target: 'whatsapp-config-form',
        title: 'Connect your number',
        body: 'Choose **Connect with Meta** and follow the steps in its window, or open the guided setup to have our team do it with you. Once connected, every customer message lands in your Inbox.',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'send-broadcast',
    title: 'Send a broadcast',
    description: 'Send one WhatsApp message to many contacts at once',
    triggers: [
      /(send|create|new).{0,20}broadcast/i,
      /broadcast.{0,20}(send|kaise|kese|bhejo|karo)/i,
      /(message|msg).{0,20}(many|multiple|all|sab|sabko|bulk)/i,
      /(sabko|sab ko|bulk|ek saath).{0,20}(message|msg|bhej|send)/i,
      /bulk.{0,10}(message|msg|send)/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-broadcasts',
        title: 'Open Broadcasts',
        body: 'Send one message to many people from **Broadcasts**. Click it in the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/broadcasts',
        target: 'new-broadcast',
        title: 'Start a new broadcast',
        body: 'Click **New Broadcast**.',
        advanceOn: 'click-target',
      },
      {
        route: '/broadcasts/new',
        target: 'broadcast-steps',
        title: 'Just follow the steps',
        body: 'Follow these 3 steps — write your message, choose people, and send. ConvoReal picks the approved WhatsApp template for you, so there is nothing to choose.',
        advanceOn: 'next',
      },
    ],
    mobileSteps: [
      {
        screen: '/(app)/broadcasts',
        target: 'new-broadcast',
        title: 'Start a new broadcast',
        body: 'Tap **New broadcast** at the top.',
        advanceOn: 'press-target',
      },
      {
        screen: '/(app)/broadcast-new',
        target: 'broadcast-compose',
        title: 'Just follow the steps',
        body: 'Write your message, choose people, and send. ConvoReal picks the approved WhatsApp template for you, so there is nothing to choose.',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'submit-templates',
    title: 'Use your ready-made templates',
    description:
      'Submit the pre-loaded WhatsApp templates to Meta and see where they work for you',
    triggers: [
      /(submit|approve|use|send).{0,25}template/i,
      /template.{0,25}(submit|approve|use|draft|kaise|kese|bhejo|karo)/i,
      /(draft|ready.?made|pre.?loaded|imported).{0,20}template/i,
      /(appointment|visit).{0,20}reminder/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-settings',
        title: 'Open Settings',
        body: 'Templates live in **Settings**. Click it at the bottom of the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/settings',
        routeMatch: 'prefix',
        target: 'settings-tab-whatsapp',
        title: 'Go to the WhatsApp tab',
        body: 'Click the **WhatsApp** tab.',
        advanceOn: 'click-target',
      },
      {
        route: '/settings',
        routeMatch: 'prefix',
        query: { tab: 'whatsapp' },
        target: 'settings-tab-templates',
        title: 'Open Templates',
        body: 'Click the **Templates** tab.',
        advanceOn: 'click-target',
      },
      {
        route: '/settings',
        routeMatch: 'prefix',
        query: { tab: 'whatsapp', sub: 'templates' },
        target: 'template-manager',
        title: 'Your ready-made templates',
        body: 'These came pre-loaded with your account. Anything marked **Draft** hasn’t gone to Meta yet — open it and press **Submit for approval**. Once approved, appointment and site-visit reminders send automatically, and Broadcasts can use them. ✅',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'email-lead-sync',
    title: 'Get portal leads by email',
    description:
      'Forward 99acres, MagicBricks and Housing lead emails into ConvoReal automatically',
    triggers: [
      /(email|portal).{0,25}lead/i,
      /lead.{0,25}(email|portal|forward|sync)/i,
      /(99 ?acres|magic ?bricks|housing\.com)/i,
      /(email|mail).{0,20}(forward|sync|jodo|lagao|kaise|kese)/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-settings',
        title: 'Open Settings',
        body: 'Email lead setup is in **Settings**. Click it at the bottom of the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/settings',
        routeMatch: 'prefix',
        target: 'settings-tab-other',
        title: 'Go to the Other tab',
        body: 'Click the **Other** tab.',
        advanceOn: 'click-target',
      },
      {
        route: '/settings',
        routeMatch: 'prefix',
        query: { tab: 'other' },
        target: 'email-lead-sourcing',
        title: 'Your lead forwarding address',
        body: 'Copy this address, then add a forwarding rule in your Gmail or Outlook for emails from 99acres, MagicBricks or Housing — the step-by-step guide is right below. Once the rule is on, every portal lead becomes a WhatsApp contact automatically. \u{1F4E9}',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'check-property-views',
    title: 'See who viewed your properties',
    description: 'Check visitor activity on your property links (Pulse)',
    triggers: [
      /who.{0,15}(saw|viewed|seen|watch)/i,
      /(property|properties|listing).{0,25}(views?|viewed|dekha|dekhe)/i,
      /(views?|visitors?).{0,20}(property|properties|listing|check|dekh)/i,
      /kitne log.{0,20}dekh/i,
      /\bpulse\b/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-dashboard',
        title: 'Open the Dashboard',
        body: 'Let’s check your visitor activity. Click **Dashboard** in the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/dashboard',
        target: 'dashboard-tab-pulse',
        title: 'Open Pulse',
        body: 'Click the **Pulse** tab.',
        advanceOn: 'click-target',
      },
      {
        route: '/dashboard',
        query: { tab: 'pulse' },
        target: 'dashboard-tab-pulse',
        title: 'Your visitor activity',
        body: 'Enquiries, requests and shortlists come first. Open **Visitor activity** to see who viewed your property links, for how long, and your most popular properties. \u{1F440}',
        advanceOn: 'next',
      },
    ],
    mobileSteps: [
      {
        screen: '/(app)/pulse',
        target: 'pulse-feed',
        title: 'Your visitor activity',
        body: 'Enquiries, requests and shortlists come first. Open **Visitor activity** to see who viewed your property links, for how long, and your most popular properties. \u{1F440}',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'share-requirement',
    title: 'Share a requirement with another broker',
    description:
      'Send a client’s requirement to other agents and collect matching listings back',
    triggers: [
      /share.{0,25}(requirement|brief|demand)/i,
      /(requirement|brief|demand).{0,25}(share|send|bhejo|bhejna|kaise|kese)/i,
      /co.?broker/i,
      /(other|another|fellow).{0,15}(agent|broker).{0,30}(requirement|listing|inventory)/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-contacts',
        title: 'Open Contacts',
        body: 'Client requirements live under **Contacts**. Click it in the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/contacts',
        target: 'contacts-tab-requirements',
        title: 'Go to Requirements',
        body: 'Click the **Requirements** tab to see every client brief.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
      },
      {
        route: '/contacts',
        query: { tab: 'requirements' },
        target: 'share-requirement',
        title: 'Share the brief',
        body: 'Click the **share** icon on any requirement card. To send several at once, tick the cards first and use **Share with brokers** at the top.',
        advanceOn: 'click-target',
      },
      {
        route: '/contacts',
        query: { tab: 'requirements' },
        target: 'share-requirement',
        title: 'Masked or full detail?',
        body: '**Masked** is the safe default — the other broker sees the budget and locality under a code like REQ-A3F2, never your client’s name or your notes. Pick **Full detail** only for someone inside your own firm.',
        advanceOn: 'next',
      },
      {
        route: '/contacts',
        query: { tab: 'requirements' },
        target: 'share-requirement',
        title: 'Send it and collect listings',
        body: 'Keep **Interactive response links** on, then press **Send on WhatsApp**. The broker gets a link where they can send you a matching property — it arrives in Inventory under **Review** for you to approve. \u{1F91D}',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'set-up-showcase',
    title: 'Set up your public Showcase',
    description:
      'Choose your agency style and add services to every public listing page',
    triggers: [
      /(set ?up|edit|customi[sz]e|change).{0,25}(showcase|agency page|public page)/i,
      /(showcase|agency page|public page).{0,25}(set ?up|style|services?|articles?)/i,
      /add.{0,25}(services?|articles?).{0,25}(showcase|agency page|public page)/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-settings',
        title: 'Open Settings',
        body: 'Your public Showcase is configured in **Settings**. Click it at the bottom of the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/settings',
        target: 'settings-tab-showcase',
        title: 'Open Showcase',
        body: 'Click **Showcase** to edit the public page behind your property links.',
        advanceOn: 'click-target',
      },
      {
        route: '/settings',
        query: { tab: 'showcase' },
        target: 'showcase-settings-form',
        title: 'Choose your public style',
        body: 'Start with the General section: set your branding and choose the Showcase style that best fits your agency.',
        advanceOn: 'next',
      },
      {
        route: '/settings',
        query: { tab: 'showcase' },
        target: 'showcase-subtab-services',
        title: 'Add your services',
        body: 'Click **Services** to add the work your agency offers. They appear on your public Showcase page.',
        advanceOn: 'click-target',
      },
      {
        route: '/settings',
        query: { tab: 'showcase', sub: 'services' },
        target: 'showcase-services-manager',
        title: 'Build trust beyond listings',
        body: 'Add your services here. The nearby **Articles** tab works the same way for market updates and agency news.',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'set-bot-rules',
    title: 'Set bot reply rules',
    description:
      'Give the WhatsApp bot scoped instructions for how it should reply',
    triggers: [
      /(bot|whatsapp).{0,25}(rule|instruction|behave|reply|response)/i,
      /(rule|instruction).{0,25}(bot|whatsapp|reply|response)/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-settings',
        title: 'Open Settings',
        body: 'Bot reply rules live in **Settings**. Click it at the bottom of the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/settings',
        target: 'settings-tab-bot-rules',
        title: 'Open Bot Rules',
        body: 'Click **Bot Rules** in the Workspace section.',
        advanceOn: 'click-target',
      },
      {
        route: '/settings',
        query: { tab: 'bot-rules' },
        target: 'bot-rule-book',
        title: 'Give the bot a focused instruction',
        body: 'Write one clear instruction, choose where it applies, then add it as active. Rules guide replies only — they never send a new message by themselves.',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'review-conversation-gaps',
    title: 'Review conversation gaps',
    description:
      'See what may have been missed in yesterday’s WhatsApp conversations',
    triggers: [
      /(conversation|chat|whatsapp).{0,25}(gap|missed|dropped|unanswered)/i,
      /(gap|missed|dropped|unanswered).{0,25}(conversation|chat|whatsapp)/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-dashboard',
        title: 'Open the Dashboard',
        body: 'Your daily conversation review is on the **Dashboard**. Click it in the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/dashboard',
        target: 'dashboard-tab-gaps',
        title: 'Open Gaps',
        body: 'Click the **Gaps** tab to review what yesterday’s conversations may have left unfinished.',
        advanceOn: 'click-target',
      },
      {
        route: '/dashboard',
        query: { tab: 'gaps' },
        target: 'conversation-gaps',
        title: 'Resolve what needs attention',
        body: 'Every morning, ConvoReal reviews the previous day’s WhatsApp conversations. Open the important items first, then mark each one done or dismiss it — this screen never sends a message on its own.',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'use-inbox',
    title: 'Reply to customers in the Inbox',
    description:
      'Find every WhatsApp chat in one place, filter what needs a reply, and answer',
    triggers: [
      /\b(inbox|chats?|conversations?)\b.{0,30}\b(how|use|work|open|find|where|kaise|kahan|kya)\b/i,
      /\b(how|where)\b.{0,30}\b(inbox|chats?|conversations?)\b/i,
      /\breply\b.{0,25}\b(customer|lead|buyer|client|message|whatsapp)\b/i,
      /\b(customer|lead|buyer|client)\b.{0,20}\b(reply|jawab|jawaab)\b/i,
      /\b(message|msg|chat)\b.{0,20}\b(kaise dekhu|kahan|kaise karu)\b/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-inbox',
        title: 'Open the Inbox',
        body: 'Every WhatsApp chat with a customer lands in the **Inbox**. Click it in the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/inbox',
        target: 'conversation-list',
        title: 'Your conversations',
        body: 'Newest chats are at the top and unread ones are highlighted. Use the search box and the filters above the list to find the chats that still need a reply.',
        advanceOn: 'next',
      },
      {
        route: '/inbox',
        target: 'conversation-list',
        title: 'Open a chat and reply',
        body: 'Click any chat to read it and type your reply at the bottom. Inside 24 hours of the customer’s last message you can write anything; after that, pick an approved template and the chat opens again when they answer. \u{1F4AC}',
        advanceOn: 'next',
      },
    ],
    mobileSteps: [
      {
        screen: '/(app)/(tabs)',
        target: 'inbox-search',
        title: 'Your conversations',
        body: 'Every WhatsApp chat with a customer lands here, newest first. Search by name, phone or message to find one quickly.',
        advanceOn: 'next',
      },
      {
        screen: '/(app)/(tabs)',
        target: 'inbox-filters',
        title: 'Find what needs a reply',
        body: 'Tap **Needs reply** or **Unread** to see only the chats waiting on you, then open a chat and type your reply at the bottom. \u{1F4AC}',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'track-deals',
    title: 'Track a deal on the board',
    description:
      'Add a deal for a buyer and move it across pipeline stages as it progresses',
    triggers: [
      /\b(track|manage|move|add|create|open|use|start|record)\b.{0,20}\b(deals?|pipelines?|transactions?)\b/i,
      /\b(deals?|pipelines?|transactions?)\b.{0,25}\b(track|manage|kaise|kahan|where|how|add|create|stage)\b/i,
      /\bhow (do|can) i\b.{0,25}\b(deals?|pipeline)\b/i,
      /\bnay[ai] deal\b/i,
      /\bdeal\b.{0,20}\b(banau|banao|dalo|dalu|jodo)\b/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-deals',
        title: 'Open Transactions',
        body: 'Deals live on the pipeline board under **Transactions**. Click it in the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/deals',
        target: 'add-deal',
        title: 'Add a deal',
        body: 'Click **Add Deal** to put a buyer and a property on the board.',
        advanceOn: 'click-target',
      },
      {
        route: '/deals',
        target: 'add-deal',
        title: 'Move it as it progresses',
        body: 'Pick the contact, the property and the stage, then press Save. Drag the card between stages as the deal moves — the journey map and closing record follow it automatically. \u{1F4CB}',
        advanceOn: 'next',
      },
    ],
    mobileSteps: [
      {
        screen: '/(app)/deals',
        target: 'deals-stages',
        title: 'Your pipeline stages',
        body: 'Each stage shows how many deals sit in it and their value. Tap a stage to jump to its cards.',
        advanceOn: 'next',
      },
      {
        screen: '/(app)/deals',
        target: 'new-deal',
        title: 'Add a deal',
        body: 'Tap **+** to put a buyer and a property on the board. Long-press any card later to move it to the next stage.',
        advanceOn: 'press-target',
      },
    ],
  },
  {
    id: 'schedule-visit',
    title: 'Schedule a site visit',
    description:
      'Book a site visit or meeting on the calendar with automatic WhatsApp reminders',
    triggers: [
      /\b(schedule|book|plan|set ?up|add|create|fix)\b.{0,25}\b(site ?visit|visit|appointment|meeting|viewing)\b/i,
      /\b(site ?visit|visit|appointment|meeting|viewing)\b.{0,25}\b(schedule|book|kaise|kese|lagao|fix|add|create|rakho|rakhu)\b/i,
      /\b(how|where)\b.{0,25}\bcalendar\b/i,
      /\bcalendar\b.{0,25}\b(use|kaise|how|work|add)\b/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-calendar',
        title: 'Open the Calendar',
        body: 'Site visits and meetings live on the **Calendar**. Click it in the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/calendar',
        target: 'schedule-appointment',
        title: 'Schedule it',
        body: 'Click **Schedule** to open the appointment form.',
        advanceOn: 'click-target',
      },
      {
        route: '/calendar',
        target: 'schedule-appointment',
        title: 'Reminders go out by themselves',
        body: 'Pick the contact, the property, the date and the time, then press Save. The customer gets a WhatsApp reminder before the visit automatically, and a reply from them lands back in your Inbox. \u{1F4C5}',
        advanceOn: 'next',
      },
    ],
    mobileSteps: [
      {
        screen: '/(app)/(tabs)/calendar',
        target: 'new-appointment',
        title: 'Schedule a visit',
        body: 'Tap **+** to book a site visit or meeting.',
        advanceOn: 'press-target',
      },
      {
        screen: '/(app)/appointment-new',
        target: 'appointment-form',
        title: 'Reminders go out by themselves',
        body: 'Pick the contact, the property, the date and the time, then save. The customer gets a WhatsApp reminder before the visit automatically. \u{1F4C5}',
        advanceOn: 'next',
      },
    ],
  },
  {
    id: 'invite-team',
    title: 'Invite a teammate',
    description:
      'Add an agent or admin to your workspace so they can work the same inbox and inventory',
    triggers: [
      /\b(invite|add|onboard)\b.{0,25}\b(team ?mates?|team ?members?|agents?|colleagues?|members?|staff|users?|admins?)\b/i,
      /\b(team ?mates?|team ?members?|agents?|colleagues?|members?|staff)\b.{0,25}\b(invite|add|jodo|kaise|how)\b/i,
      /\bhow (do|can) i\b.{0,20}\b(invite|add)\b.{0,20}\b(team|agent|member|user)\b/i,
      /\b(team|agent)\b.{0,15}\b(ko )?(add|invite) (karu|karo|kare)\b/i,
    ],
    steps: [
      {
        ...ANYWHERE,
        target: 'nav-settings',
        title: 'Open Settings',
        body: 'Your team is managed in **Settings**. Click it at the bottom of the menu.',
        advanceOn: 'click-target',
        skipIfNextRouteActive: true,
        requiresSidebar: true,
      },
      {
        route: '/settings',
        routeMatch: 'prefix',
        target: 'settings-tab-members',
        title: 'Go to Members',
        body: 'Click the **Members** tab.',
        advanceOn: 'click-target',
      },
      {
        route: '/settings',
        routeMatch: 'prefix',
        query: { tab: 'members' },
        target: 'invite-member',
        title: 'Invite a teammate',
        body: 'Click **Invite member**. Only owners and admins see this button.',
        advanceOn: 'click-target',
      },
      {
        route: '/settings',
        routeMatch: 'prefix',
        query: { tab: 'members' },
        target: 'invite-member',
        title: 'Choose their role',
        body: 'Enter their email, pick a role — **Agent** works contacts, properties and chats; **Admin** also manages the team — and send. They get a link to join your workspace. \u{1F91D}',
        advanceOn: 'next',
      },
    ],
  },
];

export function getTour(id: string): Tour | undefined {
  return TOURS.find((t) => t.id === id);
}

export function tourSupportsMobile(id: string): boolean {
  const tour = getTour(id);
  return !!tour?.mobileSteps?.length;
}

/** First page a desktop-only tour lands on — the "open on desktop"
 *  link the app hands out when a tour can't run natively. */
export function tourWebEntryRoute(tour: Tour): string {
  return tour.steps.find((s) => s.route !== '/')?.route ?? '/dashboard';
}
