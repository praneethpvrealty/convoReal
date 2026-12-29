import { NextResponse } from 'next/server';
import { archivedWorkspaceResponse } from '@/lib/showcase/archived-workspace';
import { timingSafeEqual } from 'node:crypto';
import { normalizePhoneWithCountryCode } from '@/lib/whatsapp/phone-utils';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { resolveConversation } from '@/lib/conversations/resolve';
import { findEnquiryContact } from '@/lib/contacts/enquiry-contact';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  parseMimeEmail,
  decodeMimeSubject,
  decodeQuotedPrintable,
  isValidContactName,
  stripOwnerSuffix,
  classifyPortalLead,
  parseBudgetToINR,
  parsePortalLead,
  areaLabelFromListing,
} from './email-parser';
import { toSquareFeet } from '@/lib/ai/listing-derivations';
import { resolveHousingPhone } from './phone-resolver';
import { writeSyncLog, assignTagsToContact } from './db-utils';
import { sendLeadArrivalReplies } from './lead-replies';
import { portalKeyFromSource } from '@/lib/portals/listing-identity';
import { placeholderLeadName } from '@/lib/contacts/lead-placeholder';
import {
  isReopenedByNewEnquiry,
  reviveContact,
} from '@/lib/contacts/lifecycle';
import { runAutomationsForTrigger } from '@/lib/automations/engine';
import { recordJourneyLeadInterest } from '@/lib/journey/lead-interest';

// Re-export for route.test.ts and backward compatibility
export {
  decodeQuotedPrintable,
  decodeMimeSubject,
  parseMimeEmail,
  stripHtmlToText,
  stripOwnerSuffix,
  classificationFromNameSuffix,
  classifyPortalLead,
  isInquiryAboutOwnListing,
  isValidContactName,
  isUsableLocation,
  areaLabelFromListing,
  extractLeadPhone,
  parsePortalLead,
} from './email-parser';

export {
  resolvePhoneNumberFromUrl,
  extractHousingUrls,
  resolveHousingPhone,
} from './phone-resolver';

// Type for property matching in email webhooks
interface PropertyForMatching {
  id: string;
  title: string;
  type: string | null;
  location: string | null;
  sublocality: string | null;
  bedrooms: number | null;
  area_sqft: number | null;
  land_area: number | null;
  land_area_unit: string | null;
  price: number | null;
  property_code: string | null;
}

/** The size an enquiry's "4200 sq. ft." should be compared against.
 *  A house or plot records its site size in land_area (see the intake
 *  rules in src/lib/ai/gemini.ts), leaving area_sqft null — matching on
 *  area_sqft alone makes those listings invisible to the area signal. */
export function matchableSqft(
  p: Pick<PropertyForMatching, 'area_sqft' | 'land_area' | 'land_area_unit'>
): number | null {
  return p.area_sqft ?? toSquareFeet(p.land_area, p.land_area_unit);
}

/**
 * Coarse buyer-interest label for a property-type phrase — a lead's
 * requirement text ("4 BHK Villa in HSR"), the parsed listing type, or a
 * matched property's `type`. Specific structure keywords are checked
 * BEFORE the generic 'bhk'/'flat' catch-all, for the same reason as
 * extractPropertyType() in email-parser.ts: "4 BHK Villa" contains "bhk"
 * too, and with the catch-all first every villa/house lead was also
 * tagged 'Flat/ Apartment'. Villas and houses map to their own interests
 * rather than 'Vacant building'. A "site visit" request is not a plot
 * inquiry, and \b keeps 'landmark'/'website' from reading as land/site.
 */
export function interestFromTypeText(text: string): string | null {
  const lower = text.toLowerCase().replace(/site\s+visits?/g, ' ');
  if (
    lower.includes('industrial') ||
    lower.includes('industry') ||
    lower.includes('warehouse') ||
    lower.includes('factory') ||
    lower.includes('shed') ||
    lower.includes('godown')
  )
    return 'Industrial';
  if (
    lower.includes('commercial') ||
    lower.includes('office') ||
    lower.includes('shop') ||
    lower.includes('showroom')
  )
    return 'Commercial';
  if (lower.includes('villa')) return 'Villa';
  if (lower.includes('farm house') || lower.includes('farmhouse'))
    return 'Farm House';
  if (lower.includes('penthouse')) return 'Penthouse';
  if (lower.includes('house')) return 'Residential House';
  if (
    lower.includes('flat') ||
    lower.includes('apartment') ||
    lower.includes('bhk') ||
    lower.includes('studio')
  )
    return 'Flat/ Apartment';
  if (/\b(?:plots?|land|sites?)\b/.test(lower)) return 'Vacant plot';
  if (lower.includes('building')) return 'Vacant building';
  return null;
}

export function normalizeLocationString(str: string): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/\bix\b/g, '9')
    .replace(/\bviii\b/g, '8')
    .replace(/\bvii\b/g, '7')
    .replace(/\bvi\b/g, '6')
    .replace(/\bv\b/g, '5')
    .replace(/\biv\b/g, '4')
    .replace(/\biii\b/g, '3')
    .replace(/\bii\b/g, '2')
    .replace(/\bi\b/g, '1')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function checkLocationMatch(
  parsedLoc: string,
  propertyLoc: string
): boolean {
  if (!parsedLoc || !propertyLoc) return false;

  const normParsed = normalizeLocationString(parsedLoc);
  const normProperty = normalizeLocationString(propertyLoc);

  // 1. Direct substring match on normalized strings
  if (normProperty.includes(normParsed) || normParsed.includes(normProperty)) {
    return true;
  }

  // 2. Token overlap check
  const parsedWords = normParsed.split(' ').filter((w) => w.length > 1);
  const propertyWords = normProperty.split(' ').filter((w) => w.length > 1);

  if (parsedWords.length === 0 || propertyWords.length === 0) return false;

  // Check how many of the parsed location's words are in the property location
  const matchCount = parsedWords.filter((w) =>
    propertyWords.includes(w)
  ).length;

  // If the parsed location is longer (e.g. "Surya City Phase 2" has 4 words),
  // we require at least 75% of its words to be present in the property location.
  // If it's a short location (1 or 2 words), we require all of them to be present.
  const threshold =
    parsedWords.length <= 2
      ? parsedWords.length
      : Math.ceil(parsedWords.length * 0.75);

  return matchCount >= threshold;
}

export function checkIsNonLeadEmail(subject: string, sender: string): boolean {
  // System/notification emails
  if (/^noreply@|^no-reply@|^donotreply@|^mailer-daemon@/i.test(sender)) {
    // Exempt known portal lead senders even if they use a noreply address
    const isPortalSender =
      /housing-mailer\.com|99acres\.com|magicbricks\.com/i.test(sender);
    if (!isPortalSender) {
      return true;
    }
  }

  // Account-related notifications
  if (
    /account\s+(update|change|alert|notification|verify|security|suspension|deactivation)/i.test(
      subject
    )
  )
    return true;

  // Payment/billing notifications
  if (
    /(payment|billing|invoice|subscription|renewal|expiry|expir)/i.test(subject)
  )
    return true;

  // Newsletter/marketing blasts (not individual leads)
  if (
    /(newsletter|weekly\s+digest|daily\s+update|marketing|promotional|unsubscribe)/i.test(
      subject
    )
  )
    return true;

  // Password reset / OTP
  if (/(password|otp|one.time|reset.*password|forgot.*password)/i.test(subject))
    return true;

  // Property listing updates (not individual inquiries)
  if (
    /(new\s+listings?\s+in|property\s+alert|price\s+drop|listing\s+update)/i.test(
      subject
    ) &&
    !/buyer\s+wants/i.test(subject)
  )
    return true;

  // Listing-lifecycle mail from the portals about the agent's OWN ad —
  // posted, under review, live, refreshed. Never a lead, and the Housing
  // variant carries the agent's own registered phone number in the body,
  // which the phone extractor would file as a buyer. Real samples in
  // __fixtures__/; the portal-sync consumer that will read these is
  // Milestone 4 in FEATURE_ROADMAP.md, but the lead path must drop them.
  if (
    /(your\s+listing\s+is\s+(now\s+)?live|property\s+refreshed\s+successfully|thanks?\s+for\s+posting\s+the\s+property|received\s+your\s+request\s+to\s+publish|new\s+property\s+\([A-Z0-9]+\)\s+posted|get\s+more\s+responses\s+now)/i.test(
      subject
    )
  )
    return true;

  // Auto-generated reports
  if (/(weekly|monthly|daily)\s+report/i.test(subject)) return true;

  // LinkedIn notifications
  if (/linkedin/i.test(sender)) return true;
  if (
    /linkedin.*(?:notification|alert|update|connection|message|invite)/i.test(
      subject
    )
  )
    return true;

  // Social media notifications
  if (
    /(?:facebook|twitter|instagram|youtube|tiktok).*notification/i.test(sender)
  )
    return true;

  // Marketing/savings/promotional content in subject
  // Exclude common real estate lead keywords like "sale", "offer", and "deal" unless they are explicitly marketing.
  const isMarketing =
    /(exclusive|savings|discount|free|limited.time|act.now|buy.now)/i.test(
      subject
    ) ||
    /\b(clearance|flash|mega|big|super|promo|annual|holiday|seasonal)\s+sale\b/i.test(
      subject
    ) ||
    /\b(special|promo|limited|exclusive)\s+offer\b/i.test(subject) ||
    /\b(special|promo|limited|exclusive)\s+deal\b/i.test(subject);

  if (isMarketing) return true;

  // Help/support articles
  if (/^help\s*:/i.test(subject)) return true;
  if (/help.*\.(com|org|net)/i.test(subject)) return true;

  return false;
}

const LEAD_WEBHOOK_LIMIT = { limit: 60, windowMs: 60_000 };

/** Enough of the mail to re-read the enquiry when a match looks wrong.
 *  At 200 the preview held only the HTML doctype header, so a
 *  mis-matched lead could not be re-checked without the mailbox. */
const BODY_PREVIEW_CHARS = 4000;

/** Logged as the match score when the portal's own ad id resolved the
 *  property — well above anything the heuristic scorer can reach, so an
 *  exact attribution is recognisable in email_sync_logs. */
const EXACT_PORTAL_MATCH_SCORE = 100;

export async function POST(request: Request) {
  let accountId = '';
  let sender = '';
  let subject = '';
  let bodyText = '';
  let htmlContent = '';
  let ledgerId: string | null = null;

  try {
    const { searchParams } = new URL(request.url);
    const token = searchParams.get('token') || '';
    accountId = searchParams.get('account_id') || '';

    // Token is REQUIRED — fail closed. A missing LEADS_WEBHOOK_TOKEN must
    // never leave the endpoint open, since it can create contacts and send
    // WhatsApp messages from a tenant's number.
    const expectedToken = process.env.LEADS_WEBHOOK_TOKEN;
    if (!expectedToken) {
      console.error(
        '[lead-webhook] LEADS_WEBHOOK_TOKEN is not set — rejecting request.'
      );
      return NextResponse.json(
        { error: 'Webhook not configured' },
        { status: 503 }
      );
    }
    const tokenBuf = Buffer.from(token);
    const expectedBuf = Buffer.from(expectedToken);
    if (
      tokenBuf.length !== expectedBuf.length ||
      !timingSafeEqual(tokenBuf, expectedBuf)
    ) {
      return NextResponse.json(
        { error: 'Unauthorized token' },
        { status: 401 }
      );
    }

    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';
    const limit = await checkRateLimit(
      `lead-webhook:${ip}`,
      LEAD_WEBHOOK_LIMIT
    );
    if (!limit.success) return rateLimitResponse(limit);

    const payload = await request.json();

    sender = payload.from || payload.sender || '';
    subject = payload.subject || '';
    ledgerId = typeof payload.ledger_id === 'string' ? payload.ledger_id : null;

    // Determine if the payload text/html contains raw MIME email headers
    const rawText = payload.text || payload.html || '';

    // If the payload appears to be a raw MIME email (contains headers like Content-Type/Received)
    const isMimeEmail =
      /Content-Type:/i.test(rawText) ||
      /MIME-Version:/i.test(rawText) ||
      /Received:/i.test(rawText);

    if (isMimeEmail) {
      console.log(
        '[lead-webhook] Raw MIME email detected. Parsing multipart MIME structure...'
      );
      const parsedMime = parseMimeEmail(rawText);
      htmlContent = parsedMime.html;
      bodyText = parsedMime.text || parsedMime.html; // Fallback to HTML body if plain text is empty

      // Extract subject from MIME headers if missing or MIME-encoded
      const subjectMatch = rawText.match(/^Subject:\s*([^\r\n]+)/im);
      if (subjectMatch && (!subject || subject.includes('=?'))) {
        subject = decodeMimeSubject(subjectMatch[1].trim());
      } else {
        subject = decodeMimeSubject(subject);
      }

      // Extract sender from MIME headers if missing or default generic
      if (!sender || sender.includes('unknown')) {
        const fromMatch = rawText.match(/^From:\s*([^\r\n]+)/im);
        if (fromMatch) {
          sender = fromMatch[1].trim();
        }
      }
    } else {
      subject = decodeMimeSubject(payload.subject || '');
      bodyText = payload.text || payload.html || '';
      htmlContent = payload.html || '';

      // Decode Quoted-Printable body and html if they contain soft line breaks
      if (/=\r?\n/.test(bodyText)) {
        bodyText = decodeQuotedPrintable(bodyText);
      }
      if (/=\r?\n/.test(htmlContent)) {
        htmlContent = decodeQuotedPrintable(htmlContent);
      }
    }

    if (!bodyText) {
      return NextResponse.json(
        { error: 'Empty email body text' },
        { status: 400 }
      );
    }

    // Auto-approve email forwarding confirmation request checks (e.g. Gmail forwarding setup)
    const isVerificationEmail =
      /forwarding.*confirm/i.test(subject) ||
      /verification/i.test(subject) ||
      /confirm.*forward/i.test(subject) ||
      /google.*forward/i.test(subject) ||
      /forwarding.*confirm/i.test(bodyText) ||
      /confirm.*forward/i.test(bodyText) ||
      /confirmation\s*code/i.test(bodyText) ||
      /automatically\s*forward/i.test(bodyText);
    if (isVerificationEmail) {
      console.log(
        `[lead-webhook] Forwarding verification email received. Subject: ${subject}`
      );

      // Parse Gmail confirmation code
      const codeMatch = bodyText.match(
        /(?:confirmation\s*code\s*:\s*|code\s*:\s*)(\d{8,12})/i
      );
      // Parse Gmail confirmation link
      const linkMatch = bodyText.match(
        /https:\/\/(?:mail|mail-settings)\.google\.com\/mail\/v?f-[^\s"'>]+/i
      );

      console.log(`[lead-webhook] ==========================================`);
      console.log(`[lead-webhook] GMAIL FORWARDING VERIFICATION RECEIVED`);
      const code = codeMatch ? codeMatch[1] : null;
      const link = linkMatch ? linkMatch[0] : null;

      console.log(
        `[lead-webhook] confirmation received (code: ${code ? 'yes' : 'no'}, link: ${link ? 'yes' : 'no'}) — value stored to DB, not logged`
      );
      console.log(`[lead-webhook] ==========================================`);

      if (accountId) {
        const supabase = supabaseAdmin();
        const { error: dbErr } = await supabase
          .from('email_sync_configs')
          .upsert(
            {
              account_id: accountId,
              last_verification_code: code,
              last_verification_link: link,
              last_verification_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
            {
              onConflict: 'account_id',
            }
          );

        if (dbErr) {
          console.error(
            `[lead-webhook] Failed to save verification to DB:`,
            dbErr
          );
        } else {
          console.log(
            `[lead-webhook] Saved forwarding verification to DB for account ${accountId}`
          );
        }

        await writeSyncLog({
          accountId,
          ledgerId,
          sender,
          subject,
          status: 'ignored',
          errorMessage: 'Verification email processed',
          bodyPreview: bodyText.slice(0, BODY_PREVIEW_CHARS),
        });
      } else {
        console.warn(
          `[lead-webhook] Received verification email but no account_id resolved.`
        );
      }

      return NextResponse.json({
        status: 'verification_received',
        message: 'Forwarding verification email successfully processed.',
      });
    }

    const isNonLeadEmail = checkIsNonLeadEmail(subject, sender);

    if (isNonLeadEmail) {
      console.log(
        `[lead-webhook] Non-lead email filtered out. Subject: ${subject}, From: ${sender}`
      );
      // Still log it for audit but don't create a contact/conversation
      if (accountId) {
        await writeSyncLog({
          accountId,
          ledgerId,
          sender,
          subject,
          status: 'ignored',
          errorMessage:
            'Filtered: non-lead email (notification/marketing/system)',
          bodyPreview: bodyText.slice(0, BODY_PREVIEW_CHARS),
        });
      }
      return NextResponse.json({
        status: 'filtered',
        message: 'Non-lead email filtered out.',
      });
    }

    const parsed = parsePortalLead(subject, bodyText, htmlContent, sender);

    // Ignore portal source emails (e.g. support@housing.com) — they are the
    // sender address, not the lead's actual email.
    if (parsed.email && parsed.email.toLowerCase() === 'support@housing.com') {
      parsed.email = null;
    }

    // Dynamic resolution for Housing.com lead phone number
    // Also try HTML URL resolution if phone looks suspicious (e.g., Property ID or URL)
    const isSuspiciousPhone =
      parsed.phone &&
      (/^(property\s*id|listing|ref)/i.test(parsed.phone) ||
        parsed.phone.includes('/') ||
        parsed.phone.includes('http') ||
        (parsed.housingPropertyId &&
          parsed.phone.replace(/\D/g, '') === parsed.housingPropertyId) ||
        parsed.phone.replace(/\D/g, '').length < 10);
    if (
      parsed.source === 'Housing' &&
      (!parsed.phone || parsed.phone === '' || isSuspiciousPhone)
    ) {
      const resolvedPhone = await resolveHousingPhone(htmlContent, bodyText);
      if (resolvedPhone) {
        parsed.phone = resolvedPhone;
      }
    }

    const supabase = supabaseAdmin();

    // 1. account_id must be provided explicitly. Never fall back to the
    //    "first whatsapp_config" — that let a lead be routed to (and an
    //    auto-reply sent from) an arbitrary tenant's WhatsApp number.
    if (!accountId) {
      return NextResponse.json(
        { error: 'account_id is required' },
        { status: 400 }
      );
    }

    const { data: accountConfig } = await supabase
      .from('whatsapp_config')
      .select('account_id')
      .eq('account_id', accountId)
      .maybeSingle();

    if (!accountConfig) {
      return NextResponse.json(
        { error: 'Invalid account ID' },
        { status: 400 }
      );
    }
    const archived = await archivedWorkspaceResponse(supabase, accountId);
    if (archived) return archived;

    if (!parsed.phone) {
      await writeSyncLog({
        accountId,
        ledgerId,
        sender,
        subject,
        extractedName: parsed.name,
        extractedEmail: parsed.email,
        status: 'failed',
        errorMessage: 'Failed to extract phone number from lead email',
        bodyPreview: bodyText.slice(0, BODY_PREVIEW_CHARS),
      });
      return NextResponse.json(
        { error: 'Failed to extract phone number from lead' },
        { status: 422 }
      );
    }

    const normalizedPhoneNum = normalizePhoneWithCountryCode(parsed.phone);
    if (!normalizedPhoneNum) {
      await writeSyncLog({
        accountId,
        ledgerId,
        sender,
        subject,
        extractedName: parsed.name,
        extractedPhone: parsed.phone,
        extractedEmail: parsed.email,
        status: 'failed',
        errorMessage: 'Extracted phone number is invalid',
        bodyPreview: bodyText.slice(0, BODY_PREVIEW_CHARS),
      });
      return NextResponse.json(
        { error: 'Extracted phone number is invalid' },
        { status: 422 }
      );
    }

    // 2. Check if email lead sync is active for this account
    const { data: syncConfig } = await supabase
      .from('email_sync_configs')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle();

    if (syncConfig && !syncConfig.is_active) {
      await writeSyncLog({
        accountId,
        ledgerId,
        sender,
        subject,
        extractedName: parsed.name,
        extractedPhone: normalizedPhoneNum,
        extractedEmail: parsed.email,
        status: 'ignored',
        errorMessage: 'Email lead synchronization is disabled for this account',
        bodyPreview: bodyText.slice(0, BODY_PREVIEW_CHARS),
      });
      return NextResponse.json(
        { error: 'Email lead synchronization is disabled for this account' },
        { status: 403 }
      );
    }

    // Read the role suffix (e.g. "Jaffar (Broker)") before stripping it —
    // it's the only signal we have for classifying the contact correctly
    // instead of defaulting every email lead to 'Buyer'. Deal-aware: on
    // an inquiry about the recipient's OWN listing ("…regarding your
    // plot"), an "(Owner)" suffix is the inquirer's portal account type,
    // not their role in this deal — they classify as Buyer.
    const classificationFromSuffix = classifyPortalLead(
      parsed.name,
      `${subject}\n${bodyText}`
    );

    // Strip owner/developer/builder suffixes from name
    // e.g. "Kg Subramanian (Owner)" -> "Kg Subramanian"
    const cleanName = stripOwnerSuffix(parsed.name);
    if (cleanName !== parsed.name) {
      console.log(
        `[lead-webhook] Stripped owner suffix: "${parsed.name}" -> "${cleanName}"`
      );
      parsed.name = cleanName;
    }

    // The phone is resolved and normalized by this point, so an unusable
    // name is never a reason to drop the lead — the number is the part
    // that matters and it cannot be recovered by hand once discarded
    // (portals hide it behind expiring click-through links). Housing
    // masks the inquirer outright as "Housing User", and the parser
    // sometimes grabs the listing's builder instead of the sender; both
    // are bad names attached to a real buyer. Substitute a placeholder
    // and leave the contact in pending_review for an agent to correct.
    let unusableName: string | null = null;
    if (!isValidContactName(parsed.name)) {
      unusableName = parsed.name;
      parsed.name = placeholderLeadName(parsed.source);
      console.log(
        `[lead-webhook] Unusable lead name "${unusableName}" — captured as "${parsed.name}"`
      );
    }

    // 3. Parse property preferences from requirement text.
    // Stated vs inferred: maxBudget/areasOfInterest hold what the buyer
    // wrote in their message and land in the explicit contact fields.
    // The listing's own price/locality (parsed from the ad, or from the
    // matched property) is an "inquired at this price" signal, not a
    // stated preference — it goes to pref_budget_max/pref_areas so the
    // UI shows it with AI provenance and a stated value always wins.
    let maxBudget: number | null = null;
    let inferredBudget: number | null = null;
    const areasOfInterest: string[] = [];
    const inferredAreas: string[] = [];
    const propertyInterests: string[] = [];

    // The listing the enquiry resolved to is the strongest statement of
    // what this lead wants: its own locality, type and price. The portal
    // phrases the locality its own way ("Dollars Colony" for a plot
    // inventory files under JP Nagar 4th Phase), so the listing's label
    // is recorded beside the portal's, or every later match runs against
    // a name the inventory never uses.
    const absorbListingFacts = (
      listings: Array<{
        price?: number | string | null;
        location?: string | null;
        sublocality?: string | null;
        type?: string | null;
      }>,
      /** True when the portal named this exact listing: its current
       *  price outranks the figure the ad quoted, which can be stale. */
      exact = false
    ) => {
      if (listings.length === 0) return;
      if (!inferredBudget || exact) {
        const maxPrice = Math.max(...listings.map((p) => Number(p.price) || 0));
        if (maxPrice > 0) inferredBudget = maxPrice;
      }
      for (const p of listings) {
        const mainArea = areaLabelFromListing(p);
        if (mainArea) {
          const areaLower = mainArea.toLowerCase();
          const formattedArea =
            areaLower === 'hsr' || areaLower === 'jp nagar'
              ? mainArea.toUpperCase()
              : mainArea.charAt(0).toUpperCase() + mainArea.slice(1);
          if (
            !areasOfInterest.includes(formattedArea) &&
            !inferredAreas.includes(formattedArea)
          ) {
            inferredAreas.push(formattedArea);
          }
        }
        if (p.type) {
          const interest = interestFromTypeText(p.type);
          if (interest && !propertyInterests.includes(interest)) {
            propertyInterests.push(interest);
          }
        }
      }
    };

    if (parsed.requirementText) {
      maxBudget = parseBudgetToINR(parsed.requirementText);

      // Extract property type keywords: one built-form interest via the
      // precedence in interestFromTypeText(), then asset classes that can
      // genuinely co-occur with it in the same requirement.
      const reqLower = parsed.requirementText.toLowerCase();
      const primaryInterest = interestFromTypeText(reqLower);
      if (primaryInterest) {
        propertyInterests.push(primaryInterest);
      }
      if (
        !propertyInterests.includes('Vacant plot') &&
        /\b(?:plots?|land|sites?)\b/.test(
          reqLower.replace(/site\s+visits?/g, ' ')
        )
      ) {
        propertyInterests.push('Vacant plot');
      }
      if (
        !propertyInterests.includes('Commercial') &&
        (reqLower.includes('commercial') ||
          reqLower.includes('office') ||
          reqLower.includes('shop'))
      ) {
        propertyInterests.push('Commercial');
      }
      if (
        !propertyInterests.includes('Industrial') &&
        (reqLower.includes('industrial') ||
          reqLower.includes('industry') ||
          reqLower.includes('warehouse') ||
          reqLower.includes('factory'))
      ) {
        propertyInterests.push('Industrial');
      }

      // Check for popular locations mentioned
      const popularLocalities = [
        'hsr',
        'whitefield',
        'koramangala',
        'indiranagar',
        'jayanagar',
        'jp nagar',
      ];
      popularLocalities.forEach((loc) => {
        if (reqLower.includes(loc)) {
          // Capitalize first letter
          const formatted =
            loc === 'hsr' || loc === 'jp nagar'
              ? loc.toUpperCase()
              : loc.charAt(0).toUpperCase() + loc.slice(1);
          areasOfInterest.push(formatted);
        }
      });
    }

    // Enhance from parsed property details directly
    if (parsed.propertyPrice) {
      inferredBudget = parsed.propertyPrice;
    }

    if (parsed.propertyLocation) {
      const mainArea = areaLabelFromListing({
        location: parsed.propertyLocation,
      });
      if (mainArea) {
        const areaLower = mainArea.toLowerCase();
        let formattedArea = mainArea;
        if (areaLower === 'hsr' || areaLower === 'jp nagar') {
          formattedArea = mainArea.toUpperCase();
        } else {
          formattedArea = mainArea.charAt(0).toUpperCase() + mainArea.slice(1);
        }
        if (
          !areasOfInterest.includes(formattedArea) &&
          !inferredAreas.includes(formattedArea)
        ) {
          inferredAreas.push(formattedArea);
        }
      }
    }

    if (parsed.propertyType) {
      const interest = interestFromTypeText(parsed.propertyType);
      if (interest && !propertyInterests.includes(interest)) {
        propertyInterests.push(interest);
      }
    }

    // Match properties from email against user's listings
    let matchedPropertyIds: string[] = [];
    // Score the winner took, logged so a coincidental match (a low score
    // with no parsed locality) is recognisable afterwards.
    let topMatchScore: number | null = null;

    // Exact attribution first: when the portal quotes its own ad id and
    // that id is on a property_portal_listings row, the lead belongs to
    // that property and no scoring is needed. Falls back to the listing
    // URL, which the same row carries.
    const leadPortal = portalKeyFromSource(parsed.source);
    if (leadPortal && parsed.portalListingId) {
      try {
        const { data: primaryLink } = await supabase
          .from('property_portal_listings')
          .select('property_id')
          .eq('account_id', accountId)
          .eq('portal', leadPortal)
          .eq('portal_listing_id', parsed.portalListingId)
          .maybeSingle();
        const { data: aliasLink } = primaryLink?.property_id
          ? { data: null }
          : await supabase
              .from('property_portal_listing_aliases')
              .select('property_id')
              .eq('account_id', accountId)
              .eq('portal', leadPortal)
              .eq('portal_listing_id', parsed.portalListingId)
              .maybeSingle();
        const link = primaryLink ?? aliasLink;
        if (link?.property_id) {
          matchedPropertyIds = [link.property_id];
          topMatchScore = EXACT_PORTAL_MATCH_SCORE;
          console.log(
            `[lead-webhook] Exact portal match: ${leadPortal} listing ${parsed.portalListingId} -> property ${link.property_id}`
          );
          const { data: exactListing } = await supabase
            .from('properties')
            .select('id, price, location, sublocality, type')
            .eq('account_id', accountId)
            .eq('id', link.property_id)
            .maybeSingle();
          if (exactListing && exactListing.id === link.property_id) {
            absorbListingFacts([exactListing], true);
          }
        }
      } catch (err) {
        console.error('[lead-webhook] Portal listing lookup failed:', err);
      }
    }

    if (
      matchedPropertyIds.length === 0 &&
      (parsed.propertyType ||
        parsed.propertyLocation ||
        parsed.housingPropertyId)
    ) {
      try {
        // Fetch user's published properties.
        const { data: properties } = await supabase
          .from('properties')
          .select(
            'id, title, type, location, sublocality, bedrooms, area_sqft, land_area, land_area_unit, price, property_code, created_at'
          )
          .eq('account_id', accountId)
          .eq('is_published', true);

        // Sort by newest first before scoring so ties (possible when two
        // listings share type/bedrooms/price bracket) resolve
        // deterministically to the newer listing, rather than whatever
        // order Postgres/the client happens to return rows in.
        properties?.sort((a, b) =>
          (b.created_at ?? '').localeCompare(a.created_at ?? '')
        );

        if (properties && properties.length > 0) {
          // Score and rank every property so the strongest location match is first.
          const scoredProperties = properties.map((p) => {
            let matchScore = 0;

            // Match by property type (Apartment, Flat, etc.)
            if (parsed.propertyType && p.type) {
              const typeLower = parsed.propertyType.toLowerCase();
              const pTypeLower = p.type.toLowerCase();
              if (
                typeLower.includes(pTypeLower) ||
                pTypeLower.includes(typeLower)
              ) {
                matchScore += 2;
              } else {
                // Fuzzy word overlap for near-misses (e.g. "Industrial Building" vs "Industry Building")
                const wordsA = typeLower
                  .split(/[^a-z0-9]+/)
                  .filter((w: string) => w.length > 2);
                const wordsB = pTypeLower
                  .split(/[^a-z0-9]+/)
                  .filter((w: string) => w.length > 2);
                const overlap = wordsA.filter((w: string) =>
                  wordsB.includes(w)
                ).length;
                if (overlap > 0) {
                  matchScore += overlap;
                }
              }
            }

            // Match by bedrooms
            if (parsed.bedrooms && p.bedrooms) {
              if (parsed.bedrooms === p.bedrooms) {
                matchScore += 2;
              }
            }

            // Match by location (fuzzy match) — highest weight. The
            // locality often lives in sublocality alone: `location` is a
            // full postal/plus-code line whose locality tokens can be
            // spelled differently ("Bengaluru" vs the parsed "Bangalore").
            let locationMatched = false;
            if (parsed.propertyLocation) {
              locationMatched = Boolean(
                (p.location &&
                  checkLocationMatch(parsed.propertyLocation, p.location)) ||
                (p.sublocality &&
                  checkLocationMatch(parsed.propertyLocation, p.sublocality))
              );
              if (locationMatched) {
                matchScore += 3;
              }
            }

            // Match by area (within 10% tolerance)
            let sizeMatched = false;
            const propertySqft = matchableSqft(p);
            if (parsed.areaSqft && propertySqft) {
              const areaDiff =
                Math.abs(parsed.areaSqft - propertySqft) / propertySqft;
              if (areaDiff <= 0.1) {
                matchScore += 2;
                sizeMatched = true;
              }
            }

            // Match by price (within 15% tolerance)
            let priceMatched = false;
            if (parsed.propertyPrice && p.price) {
              const priceDiff =
                Math.abs(parsed.propertyPrice - p.price) / p.price;
              if (priceDiff <= 0.15) {
                matchScore += 2;
                priceMatched = true;
              }
            }

            // Type and bedrooms describe a KIND of listing, never a
            // particular one, so they cannot carry a tag by themselves:
            // with only those the winner is whichever listing of that kind
            // is newest, which is how a Koramangala enquiry was filed
            // against a 4 BHK bungalow in HSR Layout. A listing is tagged
            // only when the enquiry points at it — its own locality, or
            // the ad's size and price together.
            const identifiesListing =
              locationMatched || (sizeMatched && priceMatched);

            return { property: p, score: matchScore, identifiesListing };
          });

          // Require at least 2 points so type-only near-matches still qualify
          const ranked = scoredProperties
            .filter((sp) => sp.score >= 2 && sp.identifiesListing)
            .sort((a, b) => b.score - a.score);
          const matchedProperties = ranked.map((sp) => sp.property);

          if (matchedProperties.length > 0) {
            matchedPropertyIds = matchedProperties.map((p) => p.id);
            topMatchScore = ranked[0].score;
            console.log(
              `[lead-webhook] Matched ${matchedProperties.length} properties: ${matchedProperties.map((p) => p.title).join(', ')} from ${parsed.source} inquiry`
            );

            // Find the maximum matching score
            const maxScore = ranked[0].score;

            // Only use high-confidence matched properties (score >= 3 and score === maxScore)
            // to enhance the contact's budget, areas, and interests. This prevents type-only matches
            // (e.g., matching every Plot in the account) from polluting the contact's details.
            const bestMatchedProperties = ranked
              .filter((sp) => sp.score >= 3 && sp.score === maxScore)
              .map((sp) => sp.property);

            absorbListingFacts(bestMatchedProperties);
          }
        }
      } catch (err) {
        console.error('[lead-webhook] Failed to match properties:', err);
      }
    }

    // What the buyer asked for, next to the listing the scorer chose —
    // the pair that makes a wrong match reviewable later (migration 200).
    const matchAudit = {
      parsedPropertyType: parsed.propertyType,
      parsedLocation: parsed.propertyLocation,
      parsedAreaSqft: parsed.areaSqft,
      parsedPrice: parsed.propertyPrice,
      parsedBedrooms: parsed.bedrooms,
      matchedPropertyId: matchedPropertyIds[0] ?? null,
      matchScore: topMatchScore,
      leadPortal: leadPortal && parsed.portalListingId ? leadPortal : null,
      leadPortalListingId:
        leadPortal && parsed.portalListingId ? parsed.portalListingId : null,
    };

    const cleanPhone = normalizedPhoneNum.replace(/\D/g, '');
    const existingContact = await findEnquiryContact(supabase, accountId, [
      normalizedPhoneNum,
      cleanPhone,
    ]);

    // Get user_id for tag creation (needed for both existing and new contacts)
    const { data: profile } = await supabase
      .from('profiles')
      .select('user_id')
      .eq('account_id', accountId)
      .limit(1)
      .maybeSingle();

    if (!profile) {
      await writeSyncLog({
        accountId,
        ledgerId,
        sender,
        subject,
        extractedName: parsed.name,
        extractedPhone: normalizedPhoneNum,
        extractedEmail: parsed.email,
        status: 'failed',
        errorMessage: 'No user profile found for this account',
        bodyPreview: bodyText.slice(0, BODY_PREVIEW_CHARS),
        match: matchAudit,
      });
      return NextResponse.json(
        { error: 'No user found for this account' },
        { status: 422 }
      );
    }
    const userId = profile.user_id;

    if (existingContact) {
      // Update existing contact preferences
      const updatePayload: {
        max_budget?: number | null;
        areas_of_interest?: string[];
        pref_areas?: string[];
        property_interests?: string[];
        company?: string;
        source?: string;
        last_inquired_property_id?: string | null;
        lead_portal?: string;
        lead_portal_listing_id?: string;
        stop_asked_at: null;
      } = {
        // Enquiring again is the buyer reaching out, which ends a STOP hold.
        stop_asked_at: null,
      };
      if (maxBudget) updatePayload.max_budget = maxBudget;
      if (areasOfInterest.length > 0)
        updatePayload.areas_of_interest = areasOfInterest;
      if (inferredAreas.length > 0) {
        const existingPrefAreas =
          (existingContact.pref_areas as string[] | null) ?? [];
        updatePayload.pref_areas = [
          ...existingPrefAreas,
          ...inferredAreas.filter((a) => !existingPrefAreas.includes(a)),
        ];
      }
      if (propertyInterests.length > 0)
        updatePayload.property_interests = propertyInterests;
      if (matchedPropertyIds.length > 0)
        updatePayload.last_inquired_property_id = matchedPropertyIds[0];
      // The ad this enquiry names, kept whether or not it resolved: an
      // unmapped id is exactly what the agent is asked to assert once.
      if (leadPortal && parsed.portalListingId) {
        updatePayload.lead_portal = leadPortal;
        updatePayload.lead_portal_listing_id = parsed.portalListingId;
      }

      // Tag source
      updatePayload.company = parsed.source;
      updatePayload.source = parsed.source;

      const { error: contactUpdateError } = await supabase
        .from('contacts')
        // Opportunistic enrichment from a portal email; the inquiry below
        // is the point of this webhook, not the backfill.
        .update(updatePayload)
        .eq('id', existingContact.id);
      if (contactUpdateError && existingContact.stop_asked_at) {
        // Still held, so the greeting would be refused; the reconcile
        // cron re-ingests the lead.
        return NextResponse.json(
          { error: contactUpdateError.message },
          { status: 500 }
        );
      }

      // A lead who closed their search from WhatsApp and then enquires
      // again on a portal has reopened it themselves. Revived before
      // anything is sent, so the welcome below and the reply to its
      // button agree on whether this lead may be messaged — the
      // dispatcher refuses every automated send to a dead contact,
      // including the answer to a button we just put in front of them.
      // The anchor follows the new enquiry, or is dropped when it matched
      // nothing, so the listing they dropped is not what the next matches
      // reply pins. A lead who replied STOP to every message stays
      // stopped until they say START ALERTS: an enquiry on a portal does
      // not opt them back in. A contact an agent took off automated sending
      // (manual or bulk cleanup) stays dead: the enquiry is still
      // recorded for them, but no greeting goes out, since the bulk
      // route's revive is that decision.
      const leadClosedOwnSearch =
        existingContact.is_dead &&
        isReopenedByNewEnquiry(existingContact.dead_reason);
      if (leadClosedOwnSearch) {
        const revived = await reviveContact({
          db: supabase,
          accountId,
          contactId: existingContact.id,
          lastInquiredPropertyId: matchedPropertyIds[0] ?? null,
          note: `Lead enquired again on ${parsed.source} — revived from closed enquiry`,
        });
        if (!revived) {
          // Greeting a lead who is still dead recreates the silence this
          // revival exists to end; the reconcile cron re-ingests the lead.
          return NextResponse.json(
            { error: 'Failed to revive closed lead' },
            { status: 500 }
          );
        }
      }
      const staysDead = existingContact.is_dead && !leadClosedOwnSearch;

      // The budget and its enquiry anchor land in one transaction, under
      // the row lock, so concurrent enquiries cannot pair one budget with
      // another's anchor (INB-029). A budget the lead already stated (one
      // with no anchor) is replaced but never anchored.
      if (!maxBudget && inferredBudget) {
        const { error: budgetError } = await supabase.rpc(
          'record_enquiry_budget',
          {
            p_account_id: accountId,
            p_contact_id: existingContact.id,
            p_budget: inferredBudget,
          }
        );
        if (budgetError)
          console.error(
            '[lead-webhook] Failed to record enquiry budget:',
            budgetError.message
          );
      }

      // Record the inquiry in the junction table. One portal email is an
      // inquiry about ONE listing — matchedPropertyIds is a ranked list of
      // guesses for which listing that is, so only the top match is
      // recorded. Inserting every fuzzy match (score >= 2) tagged contacts
      // with type-only near-misses across the whole inventory.
      if (matchedPropertyIds.length > 0) {
        const reopened = await Promise.all([
          supabase.from('contact_property_inquiries').upsert(
            {
              account_id: accountId,
              contact_id: existingContact.id,
              property_id: matchedPropertyIds[0],
              inquiry_source: parsed.source,
            },
            { onConflict: 'contact_id,property_id' }
          ),
          supabase.from('listing_feedback').upsert(
            {
              account_id: accountId,
              contact_id: existingContact.id,
              property_id: matchedPropertyIds[0],
              verdict: 'interested',
              reason: null,
            },
            { onConflict: 'contact_id,property_id' }
          ),
        ]);
        const reopenError = reopened.find((result) => result.error)?.error;
        if (reopenError) {
          console.error(
            '[lead-webhook] Enquiry not recorded for existing contact:',
            reopenError.message
          );
          return NextResponse.json(
            { error: reopenError.message },
            { status: 500 }
          );
        }
        await recordJourneyLeadInterest(supabase, {
          accountId,
          userId,
          contactId: existingContact.id,
          propertyId: matchedPropertyIds[0],
          source: 'portal_enquiry',
        });
      }

      // Auto-assign tags based on property interests and budget
      const tagsToAssign: string[] = [];

      // Add property type tags
      if (
        propertyInterests.includes('Flat/ Apartment') ||
        propertyInterests.includes('Penthouse')
      )
        tagsToAssign.push('Residential', 'Flat/Apartment');
      if (propertyInterests.includes('Villa'))
        tagsToAssign.push('Residential', 'Villa');
      if (
        propertyInterests.includes('Residential House') ||
        propertyInterests.includes('Farm House') ||
        propertyInterests.includes('Vacant building')
      )
        tagsToAssign.push('Residential');
      if (propertyInterests.includes('Vacant plot'))
        tagsToAssign.push('Plots/Land');
      if (propertyInterests.includes('Commercial'))
        tagsToAssign.push('Commercial');

      // Add source tag
      if (parsed.source) tagsToAssign.push(`${parsed.source} Lead`);

      // Add budget-based tags (ranges up to 150Cr+); stated budget first,
      // else the price point they inquired at
      const budgetForTags = maxBudget ?? inferredBudget;
      if (budgetForTags) {
        if (budgetForTags >= 1500000000) tagsToAssign.push('Budget 150Cr+');
        else if (budgetForTags >= 1000000000)
          tagsToAssign.push('Budget 100-150Cr');
        else if (budgetForTags >= 500000000)
          tagsToAssign.push('Budget 50-100Cr');
        else if (budgetForTags >= 250000000)
          tagsToAssign.push('Budget 25-50Cr');
        else if (budgetForTags >= 100000000)
          tagsToAssign.push('Budget 10-25Cr');
        else if (budgetForTags >= 50000000) tagsToAssign.push('Budget 5-10Cr');
        else if (budgetForTags >= 20000000) tagsToAssign.push('Budget 2-5Cr');
        else if (budgetForTags >= 10000000) tagsToAssign.push('Budget 1-2Cr');
        else if (budgetForTags >= 5000000) tagsToAssign.push('Budget 50L-1Cr');
        else if (budgetForTags >= 2000000) tagsToAssign.push('Budget 20L-50L');
        else tagsToAssign.push('Budget <20L');
      }

      if (tagsToAssign.length > 0) {
        await assignTagsToContact(
          supabase,
          accountId,
          userId,
          existingContact.id,
          tagsToAssign
        );
      }

      // Find or create conversation for existing contact
      let conversationId = '';
      const { data: profile } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('account_id', accountId)
        .limit(1)
        .maybeSingle();

      const leadPreview = `📥 New Lead from ${parsed.source}: ${parsed.requirementText || 'No comments'}`;
      // No `last_customer_message_at`: that column anchors Meta's
      // 24-hour free-form window, and a lead forwarded by a portal over
      // email has not written to us on WhatsApp. Stamping it here told
      // the inbox a window was open that Meta would refuse to honour.
      const leadState = {
        last_message_text: leadPreview,
        last_message_at: new Date().toISOString(),
        awaiting_reply: true,
      };

      if (profile) {
        const { conversation, created } = await resolveConversation<{
          id: string;
        }>(supabase, {
          accountId,
          contactId: existingContact.id,
          userId: profile.user_id,
          onCreate: leadState,
          columns: 'id',
        });
        if (conversation) {
          conversationId = conversation.id;
          if (!created) {
            await supabase
              .from('conversations')
              // Preview refresh on a conversation just resolved above; the
              // message insert below is what this webhook is for.
              .update({ ...leadState, updated_at: new Date().toISOString() })
              .eq('id', conversationId);
          }
        }
      }

      await writeSyncLog({
        accountId,
        ledgerId,
        sender,
        subject,
        extractedName: existingContact.name,
        extractedPhone: normalizedPhoneNum,
        extractedEmail: parsed.email,
        status: 'success',
        errorMessage: 'Existing contact preferences updated',
        bodyPreview: bodyText.slice(0, BODY_PREVIEW_CHARS),
        match: matchAudit,
      });

      if (existingContact.do_not_contact) {
        console.log(
          `[lead-webhook] Contact ${existingContact.id} is marked do not contact; enquiry recorded, no greeting sent`
        );
      } else if (staysDead) {
        console.log(
          `[lead-webhook] Contact ${existingContact.id} was taken off automated sending (${existingContact.dead_reason}); enquiry recorded, no greeting sent`
        );
        if (existingContact.dead_reason === 'stop_alerts') {
          const { error: noteError } = await supabase
            .from('contact_notes')
            .insert({
              contact_id: existingContact.id,
              account_id: accountId,
              user_id: null,
              note_text: `Lead enquired again on ${parsed.source}. They replied STOP to all messages, so nothing was sent automatically. Reply from the inbox or call them.`,
            });
          if (noteError)
            console.error(
              '[lead-webhook] Opt-out note failed:',
              noteError.message
            );
        }
      } else {
        await sendLeadArrivalReplies({
          supabase,
          accountId,
          userId,
          syncConfig,
          contactId: existingContact.id,
          conversationId: conversationId || null,
          cleanPhone,
          leadName: existingContact.name || '',
          leadSource: parsed.source || '',
          matchedPropertyId: matchedPropertyIds[0] ?? null,
        });
      }

      // Fire automations for existing contact getting a new lead
      void runAutomationsForTrigger({
        accountId,
        triggerType: 'new_message_received',
        contactId: existingContact.id,
      });

      return NextResponse.json({
        status: 'updated',
        contactId: existingContact.id,
        name: existingContact.name,
      });
    }

    // 4. Insert new contact — 'Buyer' is the correct default for most
    // portal leads, but a "(Broker)"/"(Owner)"/etc. suffix on the
    // sender's name overrides it when present.
    const { data: newContact, error: insertErr } = await supabase
      .from('contacts')
      .insert({
        account_id: accountId,
        user_id: userId,
        name: parsed.name,
        phone: normalizedPhoneNum,
        email: parsed.email || null,
        classification: classificationFromSuffix ?? 'Buyer',
        company: parsed.source, // Stashing the lead portal name in company field
        source: parsed.source, // Storing lead portal name in dedicated source field
        max_budget: maxBudget,
        pref_budget_max: inferredBudget,
        pref_budget_anchor: inferredBudget,
        areas_of_interest: areasOfInterest.length > 0 ? areasOfInterest : null,
        pref_areas: inferredAreas.length > 0 ? inferredAreas : null,
        property_interests:
          propertyInterests.length > 0 ? propertyInterests : null,
        last_inquired_property_id:
          matchedPropertyIds.length > 0 ? matchedPropertyIds[0] : null,
        lead_portal: leadPortal && parsed.portalListingId ? leadPortal : null,
        lead_portal_listing_id:
          leadPortal && parsed.portalListingId ? parsed.portalListingId : null,
        status: 'pending_review',
      })
      .select('id, name')
      .single();

    if (insertErr) {
      console.error('[lead-webhook] Error inserting contact:', insertErr);
      await writeSyncLog({
        accountId,
        ledgerId,
        sender,
        subject,
        extractedName: parsed.name,
        extractedPhone: normalizedPhoneNum,
        extractedEmail: parsed.email,
        status: 'failed',
        errorMessage: `Failed to insert contact: ${insertErr.message}`,
        bodyPreview: bodyText.slice(0, BODY_PREVIEW_CHARS),
        match: matchAudit,
      });
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    // Record the inquiry in the junction table — top-scored match only,
    // same reasoning as the existing-contact branch above.
    if (matchedPropertyIds.length > 0 && newContact) {
      const recorded = await Promise.all([
        supabase.from('contact_property_inquiries').upsert(
          {
            account_id: accountId,
            contact_id: newContact.id,
            property_id: matchedPropertyIds[0],
            inquiry_source: parsed.source,
          },
          { onConflict: 'contact_id,property_id' }
        ),
        supabase.from('listing_feedback').upsert(
          {
            account_id: accountId,
            contact_id: newContact.id,
            property_id: matchedPropertyIds[0],
            verdict: 'interested',
            reason: null,
          },
          { onConflict: 'contact_id,property_id' }
        ),
      ]);
      const recordError = recorded.find((result) => result.error)?.error;
      if (recordError) {
        console.error(
          '[lead-webhook] Enquiry not recorded for new contact:',
          recordError.message
        );
      } else {
        await recordJourneyLeadInterest(supabase, {
          accountId,
          userId,
          contactId: newContact.id,
          propertyId: matchedPropertyIds[0],
          source: 'portal_enquiry',
        });
      }
    }

    // Auto-assign tags based on property interests and budget
    if (newContact) {
      const tagsToAssign: string[] = [];

      // Add property type tags
      if (
        propertyInterests.includes('Flat/ Apartment') ||
        propertyInterests.includes('Penthouse')
      )
        tagsToAssign.push('Residential', 'Flat/Apartment');
      if (propertyInterests.includes('Villa'))
        tagsToAssign.push('Residential', 'Villa');
      if (
        propertyInterests.includes('Residential House') ||
        propertyInterests.includes('Farm House') ||
        propertyInterests.includes('Vacant building')
      )
        tagsToAssign.push('Residential');
      if (propertyInterests.includes('Vacant plot'))
        tagsToAssign.push('Plots/Land');
      if (propertyInterests.includes('Commercial'))
        tagsToAssign.push('Commercial');

      // Add source tag
      if (parsed.source) tagsToAssign.push(`${parsed.source} Lead`);

      // Add budget-based tags (ranges up to 150Cr+); stated budget first,
      // else the price point they inquired at
      const budgetForTags = maxBudget ?? inferredBudget;
      if (budgetForTags) {
        if (budgetForTags >= 1500000000) tagsToAssign.push('Budget 150Cr+');
        else if (budgetForTags >= 1000000000)
          tagsToAssign.push('Budget 100-150Cr');
        else if (budgetForTags >= 500000000)
          tagsToAssign.push('Budget 50-100Cr');
        else if (budgetForTags >= 250000000)
          tagsToAssign.push('Budget 25-50Cr');
        else if (budgetForTags >= 100000000)
          tagsToAssign.push('Budget 10-25Cr');
        else if (budgetForTags >= 50000000) tagsToAssign.push('Budget 5-10Cr');
        else if (budgetForTags >= 20000000) tagsToAssign.push('Budget 2-5Cr');
        else if (budgetForTags >= 10000000) tagsToAssign.push('Budget 1-2Cr');
        else if (budgetForTags >= 5000000) tagsToAssign.push('Budget 50L-1Cr');
        else if (budgetForTags >= 2000000) tagsToAssign.push('Budget 20L-50L');
        else tagsToAssign.push('Budget <20L');
      }

      if (tagsToAssign.length > 0) {
        await assignTagsToContact(
          supabase,
          accountId,
          userId,
          newContact.id,
          tagsToAssign
        );
      }
    }

    // 5. Create active conversation thread
    const { conversation, error: convErr } = await resolveConversation<{
      id: string;
    }>(supabase, {
      accountId,
      contactId: newContact.id,
      userId,
      onCreate: {
        last_message_text: `📥 New Lead from ${parsed.source}: ${parsed.requirementText || 'No comments'}`,
        last_message_at: new Date().toISOString(),
        awaiting_reply: true,
      },
      columns: 'id',
    });

    if (convErr) {
      console.error('[lead-webhook] Error creating conversation:', convErr);
    }

    await writeSyncLog({
      accountId,
      ledgerId,
      sender,
      subject,
      extractedName: newContact.name,
      extractedPhone: normalizedPhoneNum,
      extractedEmail: parsed.email,
      status: 'success',
      errorMessage: unusableName
        ? `New contact created — portal name "${unusableName}" was unusable, placeholder applied`
        : 'New contact created',
      bodyPreview: bodyText.slice(0, BODY_PREVIEW_CHARS),
      match: matchAudit,
    });

    await sendLeadArrivalReplies({
      supabase,
      accountId,
      userId,
      syncConfig,
      contactId: newContact.id,
      conversationId: conversation?.id || null,
      cleanPhone,
      leadName: parsed.name || '',
      leadSource: parsed.source || '',
      matchedPropertyId: matchedPropertyIds[0] ?? null,
    });

    // Fire automations for the new contact (e.g. welcome message, property info)
    void runAutomationsForTrigger({
      accountId,
      triggerType: 'new_contact_created',
      contactId: newContact.id,
    });

    return NextResponse.json({
      status: 'created',
      contactId: newContact.id,
      name: newContact.name,
    });
  } catch (err) {
    const error = err as Error;
    console.error('[lead-webhook] Request failed:', error);
    if (accountId) {
      await writeSyncLog({
        accountId,
        ledgerId,
        sender: sender || '',
        subject: subject || '',
        status: 'failed',
        errorMessage: error.message || 'Server error',
        bodyPreview: bodyText?.slice(0, BODY_PREVIEW_CHARS) || '',
      });
    }
    return NextResponse.json(
      { error: error.message || 'Server error' },
      { status: 500 }
    );
  }
}
