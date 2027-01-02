import {
  checkListingBeforeSend,
  isListingHidden,
  listingForBuyer,
  withheldListing,
} from '@/lib/moderation/listing-hold';
import { sendListingFeedbackPrompt } from '@/lib/whatsapp/listing-feedback';
import { accountPropertyShowcaseUrl } from '@/lib/showcase/account-showcase-url';
import { isLocationGuarded } from '@/lib/inventory/location-guard';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { buildSoldPriceReply } from '@/lib/whatsapp/sold-notification';
import { buildPropertyInterestQuestion } from '@/lib/whatsapp/property-interest';
import { logPropertyShare } from '@/lib/whatsapp/share-property-send';
import { recordJourneyLeadInterest } from '@/lib/journey/lead-interest';
import { replyListingUnavailableOnce } from '@/lib/whatsapp/inbound/unavailable-listing-reply';
import { formatCurrency, formatInrCompact } from '@/lib/format/currency';
import { truncate } from '@/lib/format/text';
import { INTERACTIVE_LIMITS } from '@/lib/whatsapp/meta-api';
import {
  buildPortfolioNudge,
  mirrorSharedListingsToPortfolio,
  portfolioLoginUrl,
} from '@/lib/buyer/shared-listings';
import {
  listingExceedsStatedBudget,
  STATED_BUDGET_COLUMNS,
  type StatedBudgetFields,
} from '@/lib/contacts/stated-budget';
import type { PropertyRow } from '@/lib/whatsapp/webhook-handler';

export const SHORTLIST_PROPERTY_PREFIX = 'shortlist_property:';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function similarPropertyButtons(propertyId: string) {
  return [
    { id: `${SHORTLIST_PROPERTY_PREFIX}${propertyId}`, title: '⭐ Shortlist' },
    { id: `lfb_y_${propertyId}`, title: '👍 Interested' },
  ];
}

export async function handlePropertyShareYesReply(
  propertyId: string,
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
  conversationId: string,
  toPhone: string,
  options: { followUp?: 'feedback' | 'questions' | 'none' } = {}
): Promise<boolean | 'unavailable'> {
  try {
    const { data: property, error } = await supabaseAdmin()
      .from('properties')
      .select('*')
      .eq('id', propertyId)
      .eq('account_id', accountId)
      .maybeSingle();

    const typedProperty = property
      ? listingForBuyer(property as PropertyRow)
      : null;

    if (error || !typedProperty) {
      console.error(
        '[webhook] Property not found for share yes reply:',
        propertyId,
        error
      );
      return false;
    }

    // A listing that has left the market is never detailed on request:
    // the lead hears it is not available and is pointed to the showcase.
    const unavailable = await replyListingUnavailableOnce({
      db: supabaseAdmin(),
      accountId,
      userId: configOwnerUserId,
      contactId,
      conversationId,
      toPhone,
      property: {
        title: typedProperty.title,
        status: typedProperty.status,
        listing_type: typedProperty.listing_type,
      },
    });
    if (unavailable === 'failed') return false;
    if (unavailable) return 'unavailable';

    let currency = 'INR';
    const { data: settings } = await supabaseAdmin()
      .from('showcase_settings')
      .select('currency')
      .eq('account_id', accountId)
      .maybeSingle();
    if (settings?.currency) {
      currency = settings.currency;
    }

    const amount = Number(typedProperty.price);
    let formattedPrice = '';
    if (!isNaN(amount) && amount > 0) {
      formattedPrice = formatCurrency(amount, currency);
    }

    const isLand =
      typedProperty.type?.includes('Land') ||
      typedProperty.type?.includes('Plot');
    const areaVal = isLand ? typedProperty.land_area : typedProperty.area_sqft;
    const unitVal = isLand
      ? typedProperty.land_area_unit
      : typedProperty.area_unit;
    const areaStr = areaVal ? `${areaVal} ${unitVal || 'Sq.Ft.'}` : '';

    const propertyGuarded = isLocationGuarded({
      type: typedProperty.type || '',
      location_privacy: typedProperty.location_privacy,
    });
    const locationParts =
      [typedProperty.sublocality?.trim(), typedProperty.city?.trim()]
        .filter(Boolean)
        .join(', ') || (propertyGuarded ? '' : typedProperty.location);

    // The account's own showcase (its subdomain when it has one) and
    // the listing's property code — same link the manual share builds,
    // rather than an unbranded convoreal.com/?property_id=<uuid>.
    // v= attributes Showcase Pulse engagement to this contact (never filters)
    const showcaseUrl = await accountPropertyShowcaseUrl(
      supabaseAdmin(),
      accountId,
      typedProperty,
      contactId
    );

    let detailsText = `🏠 *${typedProperty.title}*\n`;
    if (formattedPrice) detailsText += `💰 *Price:* ${formattedPrice}\n`;
    if (locationParts) detailsText += `📍 *Location:* ${locationParts}\n`;
    if (areaStr) detailsText += `📐 *Area:* ${areaStr}\n`;
    if (typedProperty.bedrooms)
      detailsText += `🛏️ *BHK:* ${typedProperty.bedrooms} BHK\n`;
    if (typedProperty.bathrooms)
      detailsText += `🛁 *Bathrooms:* ${typedProperty.bathrooms}\n`;
    if (typedProperty.description)
      detailsText += `\n📝 *Description:*\n${typedProperty.description}\n`;

    if (typedProperty.google_map_link && !propertyGuarded) {
      detailsText += `\n🗺️ *Google Maps:* ${typedProperty.google_map_link}\n`;
    }
    detailsText += `\n👇 *Click the link below to view photos, location map, and full details:*\n${showcaseUrl}`;

    const recheck = () =>
      checkListingBeforeSend(supabaseAdmin(), accountId, propertyId);
    const withdraw = async (): Promise<false | 'unavailable'> => {
      const { title, status } = withheldListing(typedProperty);
      const told = await replyListingUnavailableOnce({
        db: supabaseAdmin(),
        accountId,
        userId: configOwnerUserId,
        contactId,
        conversationId,
        toPhone,
        property: { title, status, listing_type: typedProperty.listing_type },
      });
      return told === 'failed' ? false : 'unavailable';
    };

    const firstImage = typedProperty.images?.find(
      (img: string) => img.trim().length > 0
    );
    if (firstImage) {
      const beforePhoto = await recheck();
      if (beforePhoto === 'unread') return false;
      if (beforePhoto !== 'ok') return withdraw();
      await sendWhatsAppMessageAndPersist({
        accountId,
        userId: configOwnerUserId,
        contactId,
        conversationId,
        toPhone,
        kind: 'media',
        mediaKind: 'image',
        mediaLink: firstImage,
        mediaCaption: `Showcase image for ${typedProperty.title}`,
        senderType: 'bot',
      });
    }

    const beforeDetails = await recheck();
    if (beforeDetails === 'unread') return false;
    if (beforeDetails !== 'ok') return withdraw();

    // Send property details
    const detailsResult = await sendWhatsAppMessageAndPersist({
      accountId,
      userId: configOwnerUserId,
      contactId,
      conversationId,
      toPhone,
      kind: 'text',
      text: detailsText,
      senderType: 'bot',
    });
    if (!detailsResult.success) {
      console.error(
        '[webhook] Property details send failed:',
        propertyId,
        detailsResult.error
      );
      return false;
    }

    await logPropertyShare(
      supabaseAdmin(),
      accountId,
      configOwnerUserId,
      propertyId,
      contactId
    );

    const followUp = options.followUp ?? 'feedback';
    if (followUp === 'none') return true;

    if (followUp === 'questions') {
      const beforeQuestion = await recheck();
      if (beforeQuestion === 'hidden' || beforeQuestion === 'gone')
        return withdraw();
      await sendWhatsAppMessageAndPersist({
        accountId,
        userId: configOwnerUserId,
        contactId,
        conversationId,
        toPhone,
        kind: 'text',
        text: buildPropertyInterestQuestion(),
        senderType: 'bot',
      });
      console.log(
        `[webhook] Successfully shared property ${propertyId} with contact ${contactId}`
      );
      return true;
    }

    const { data: budget } = await supabaseAdmin()
      .from('contacts')
      .select(STATED_BUDGET_COLUMNS)
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (
      listingExceedsStatedBudget(
        typedProperty,
        budget as unknown as StatedBudgetFields | null
      )
    )
      return true;

    // This is the first confirmed reply after an out-of-window template.
    // Ask for explicit listing feedback now that WhatsApp permits a
    // free-form interactive message. Explore actions stay in the same
    // list so the previous browse path remains available.
    const beforePrompt = await recheck();
    if (beforePrompt === 'hidden' || beforePrompt === 'gone') return withdraw();
    const feedbackSent =
      beforePrompt === 'ok' &&
      (await sendListingFeedbackPrompt({
        db: supabaseAdmin(),
        accountId,
        userId: configOwnerUserId,
        contactId,
        conversationId,
        matches: [{ property: typedProperty }],
        includeFormRow: true,
        includeExploreRows: true,
        sourcePropertyId: typedProperty.id,
      }));

    // Preserve the old browse controls if the richer feedback prompt
    // cannot be delivered for any reason.
    if (!feedbackSent) {
      await sendWhatsAppMessageAndPersist({
        accountId,
        userId: configOwnerUserId,
        contactId,
        conversationId,
        toPhone,
        kind: 'interactive',
        interactiveType: 'buttons',
        interactiveBody: 'Would you like to explore other properties?',
        interactiveButtons: [
          {
            id: `show_more_properties:${typedProperty.id}`,
            title: 'Show More Properties',
          },
          { id: 'browse_all_properties', title: 'Browse All' },
          { id: `share_property_no:${typedProperty.id}`, title: 'No Thanks' },
        ],
        senderType: 'bot',
      });
    }

    console.log(
      `[webhook] Successfully shared property ${propertyId} with contact ${contactId}`
    );
    return true;
  } catch (err) {
    console.error('[webhook] Failed in handlePropertyShareYesReply:', err);
    return false;
  }
}

export async function handlePropertyShareNoReply(
  propertyId: string,
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
  conversationId: string,
  toPhone: string
) {
  try {
    const politeMessage = `No problem! If you would like to explore our other listings anytime, tap the button below.`;
    await sendWhatsAppMessageAndPersist({
      accountId,
      userId: configOwnerUserId,
      contactId,
      conversationId,
      toPhone,
      kind: 'interactive',
      interactiveType: 'buttons',
      interactiveBody: politeMessage,
      interactiveButtons: [
        { id: 'browse_all_properties', title: 'Browse Properties' },
      ],
      senderType: 'bot',
    });
    console.log(`[webhook] Handled share no reply for contact ${contactId}`);
  } catch (err) {
    console.error('[webhook] Failed in handlePropertyShareNoReply:', err);
  }
}

export async function handleBrowseAllProperties(
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
  conversationId: string,
  toPhone: string
) {
  try {
    const { data: properties, error } = await supabaseAdmin()
      .from('properties')
      .select('*')
      .eq('account_id', accountId)
      .eq('is_published', true)
      .eq('status', 'Available')
      .order('created_at', { ascending: false })
      .limit(10);

    const typedProperties = properties as PropertyRow[] | null;

    if (error || !typedProperties || typedProperties.length === 0) {
      await sendWhatsAppMessageAndPersist({
        accountId,
        userId: configOwnerUserId,
        contactId,
        conversationId,
        toPhone,
        kind: 'text',
        text: `We don't have any other active listings at the moment. Please check back later!`,
        senderType: 'bot',
      });
      return;
    }

    const rows = typedProperties.map((prop) => {
      let priceStr = '';
      const amount = Number(prop.price);
      if (!isNaN(amount) && amount > 0) {
        priceStr = formatInrCompact(amount);
      }

      const areaStr = prop.area_sqft
        ? `${prop.area_sqft} ${prop.area_unit || 'Sq.Ft.'}`
        : '';
      const details = [
        priceStr,
        areaStr,
        prop.bedrooms ? `${prop.bedrooms} BHK` : '',
      ]
        .filter(Boolean)
        .join(' | ');

      return {
        id: `share_property_yes:${prop.id}`,
        title: prop.title.substring(0, 24),
        description: details.substring(0, 72),
      };
    });

    await sendWhatsAppMessageAndPersist({
      accountId,
      userId: configOwnerUserId,
      contactId,
      conversationId,
      toPhone,
      kind: 'interactive',
      interactiveType: 'list',
      interactiveBody: `Explore our top available properties below. Tap a property to see full details and photos.`,
      interactiveButtonLabel: `View Properties`,
      interactiveSections: [
        {
          title: `Active Listings`,
          rows,
        },
      ],
      senderType: 'bot',
    });

    console.log(
      `[webhook] Sent interactive browse list to contact ${contactId}`
    );
  } catch (err) {
    console.error('[webhook] Failed to handle browse all properties:', err);
  }
}

// ============================================================
// Sold Price Reveal Handler
// ============================================================

export async function handleSoldPriceReply(
  propertyId: string,
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
  conversationId: string,
  toPhone: string
) {
  try {
    const { data: property } = await supabaseAdmin()
      .from('properties')
      .select('title, status, sold_price, listing_type, moderation_hold_at')
      .eq('id', propertyId)
      .eq('account_id', accountId)
      .maybeSingle();

    if (!property) {
      console.error(
        '[webhook] Property not found for sold price reply:',
        propertyId
      );
      return;
    }

    if (isListingHidden(property)) {
      await replyListingUnavailableOnce({
        db: supabaseAdmin(),
        accountId,
        userId: configOwnerUserId,
        contactId,
        conversationId,
        toPhone,
        property: listingForBuyer(property),
      });
      return;
    }

    let currency = 'INR';
    const { data: settings } = await supabaseAdmin()
      .from('showcase_settings')
      .select('currency')
      .eq('account_id', accountId)
      .maybeSingle();
    if (settings?.currency) {
      currency = settings.currency;
    }

    await sendWhatsAppMessageAndPersist({
      accountId,
      userId: configOwnerUserId,
      contactId,
      conversationId,
      toPhone,
      kind: 'text',
      text: buildSoldPriceReply(
        (property.title as string) || 'This property',
        property.sold_price as number | null,
        currency,
        property.listing_type as string | null
      ),
      senderType: 'bot',
    });
  } catch (err) {
    console.error('[webhook] Failed in handleSoldPriceReply:', err);
  }
}

// ============================================================
// Show More Properties Handler
// ============================================================

export async function handleShowMoreProperties(
  currentPropertyId: string,
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
  conversationId: string,
  toPhone: string
) {
  try {
    // Get current property to find similar ones
    const { data: currentProperty } = await supabaseAdmin()
      .from('properties')
      .select('*')
      .eq('id', currentPropertyId)
      .eq('account_id', accountId)
      .maybeSingle();

    if (!currentProperty) {
      console.error(
        '[webhook] Current property not found for show more:',
        currentPropertyId
      );
      return;
    }

    // Find similar properties based on type, location, or price range
    const price = Number(currentProperty.price) || 0;
    const minPrice = price * 0.7; // 30% below
    const maxPrice = price * 1.3; // 30% above

    const { data: similarProperties, error } = await supabaseAdmin()
      .from('properties')
      .select('*')
      .eq('account_id', accountId)
      .eq('is_published', true)
      .eq('status', 'Available')
      .neq('id', currentPropertyId) // Exclude current property
      .or(
        `type.eq.${currentProperty.type},and(price.gte.${minPrice},price.lte.${maxPrice})`
      )
      .order('created_at', { ascending: false })
      .limit(5);

    if (error || !similarProperties || similarProperties.length === 0) {
      // No similar properties, fall back to browse all
      await handleBrowseAllProperties(
        accountId,
        configOwnerUserId,
        contactId,
        conversationId,
        toPhone
      );
      return;
    }

    // Send properties one by one
    let currency = 'INR';
    const { data: settings } = await supabaseAdmin()
      .from('showcase_settings')
      .select('currency')
      .eq('account_id', accountId)
      .maybeSingle();
    if (settings?.currency) {
      currency = settings.currency;
    }

    // Send intro message
    await sendWhatsAppMessageAndPersist({
      accountId,
      userId: configOwnerUserId,
      contactId,
      conversationId,
      toPhone,
      kind: 'text',
      text: 'Here are similar properties you might like:',
      senderType: 'bot',
    });

    // Send each property
    const shownIds: string[] = [];
    for (const prop of similarProperties) {
      const typedProp = prop as PropertyRow;
      const sendable = async () =>
        (await checkListingBeforeSend(
          supabaseAdmin(),
          accountId,
          typedProp.id
        )) === 'ok';

      const amount = Number(typedProp.price);
      let formattedPrice = '';
      if (!isNaN(amount) && amount > 0) {
        formattedPrice = formatCurrency(amount, currency);
      }

      const isLand =
        typedProp.type?.includes('Land') || typedProp.type?.includes('Plot');
      const areaVal = isLand ? typedProp.land_area : typedProp.area_sqft;
      const unitVal = isLand ? typedProp.land_area_unit : typedProp.area_unit;
      const areaStr = areaVal ? `${areaVal} ${unitVal || 'Sq.Ft.'}` : '';

      const locationParts =
        [typedProp.sublocality?.trim(), typedProp.city?.trim()]
          .filter(Boolean)
          .join(', ') ||
        (isLocationGuarded({
          type: typedProp.type || '',
          location_privacy: typedProp.location_privacy,
        })
          ? ''
          : typedProp.location);

      // Account showcase + property code, as the manual share builds.
      // v= attributes Showcase Pulse engagement to this contact (never filters)
      const showcaseUrl = await accountPropertyShowcaseUrl(
        supabaseAdmin(),
        accountId,
        typedProp,
        contactId
      );

      const firstImage = typedProp.images?.find(
        (img: string) => img.trim().length > 0
      );

      let detailsText = `🏠 *${typedProp.title}*\n`;
      if (formattedPrice) detailsText += `💰 *Price:* ${formattedPrice}\n`;
      if (locationParts) detailsText += `📍 *Location:* ${locationParts}\n`;
      if (areaStr) detailsText += `📐 *Area:* ${areaStr}\n`;
      if (typedProp.bedrooms)
        detailsText += `🛏️ *BHK:* ${typedProp.bedrooms} BHK\n`;
      const linkText = `\n👇 *Click the link below to view photos, location map, and full details:*\n${showcaseUrl}`;
      const cardBody =
        truncate(
          detailsText,
          INTERACTIVE_LIMITS.bodyMaxLength - linkText.length
        ) + linkText;
      detailsText += linkText;

      if (!(await sendable())) continue;
      const card = await sendWhatsAppMessageAndPersist({
        accountId,
        userId: configOwnerUserId,
        contactId,
        conversationId,
        toPhone,
        kind: 'interactive',
        interactiveType: 'buttons',
        interactiveBody: cardBody,
        headerImageLink: firstImage ?? null,
        interactiveButtons: similarPropertyButtons(typedProp.id),
        senderType: 'bot',
      });
      if (card.success || card.reachedMeta) {
        shownIds.push(typedProp.id);
        continue;
      }

      if (firstImage) {
        if (!(await sendable())) continue;
        await sendWhatsAppMessageAndPersist({
          accountId,
          userId: configOwnerUserId,
          contactId,
          conversationId,
          toPhone,
          kind: 'media',
          mediaKind: 'image',
          mediaLink: firstImage,
          mediaCaption: typedProp.title,
          senderType: 'bot',
        });
      }

      if (!(await sendable())) continue;
      await sendWhatsAppMessageAndPersist({
        accountId,
        userId: configOwnerUserId,
        contactId,
        conversationId,
        toPhone,
        kind: 'text',
        text: detailsText,
        senderType: 'bot',
      });
      shownIds.push(typedProp.id);
    }

    if (shownIds.length === 0) {
      await handleBrowseAllProperties(
        accountId,
        configOwnerUserId,
        contactId,
        conversationId,
        toPhone
      );
      return;
    }

    // Final follow-up with options
    await sendWhatsAppMessageAndPersist({
      accountId,
      userId: configOwnerUserId,
      contactId,
      conversationId,
      toPhone,
      kind: 'interactive',
      interactiveType: 'buttons',
      interactiveBody: `Would you like to see more properties or get in touch?`,
      interactiveButtons: [
        {
          id: `show_more_properties:${shownIds[shownIds.length - 1]}`,
          title: 'Show More',
        },
        { id: 'browse_all_properties', title: 'Browse All' },
      ],
      senderType: 'bot',
    });

    console.log(
      `[webhook] Sent ${shownIds.length} similar properties to contact ${contactId}`
    );
  } catch (err) {
    console.error('[webhook] Failed in handleShowMoreProperties:', err);
  }
}

// ============================================================
// Shortlist Tap Handler
// ============================================================

export async function handleShortlistPropertyReply(
  propertyId: string,
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
  conversationId: string,
  toPhone: string
): Promise<boolean> {
  if (!UUID_RE.test(propertyId)) return false;
  try {
    const db = supabaseAdmin();
    const { data } = await db
      .from('properties')
      .select('id, title, status, listing_type, moderation_hold_at')
      .eq('id', propertyId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (!data) return false;
    const property = listingForBuyer(data);

    const unavailable = await replyListingUnavailableOnce({
      db,
      accountId,
      userId: configOwnerUserId,
      contactId,
      conversationId,
      toPhone,
      property: {
        title: property.title,
        status: property.status,
        listing_type: property.listing_type,
      },
    });
    if (unavailable) return unavailable !== 'failed';

    const tappedAt = new Date().toISOString();
    const { error: likeError } = await db.from('property_likes').upsert(
      {
        account_id: accountId,
        property_id: propertyId,
        contact_id: contactId,
        session_key: `wa:${contactId}`,
        created_at: tappedAt,
        updated_at: tappedAt,
      },
      { onConflict: 'session_key,property_id' }
    );
    const likeSaved = !likeError;
    if (!likeSaved) {
      console.error('[webhook] Shortlist like insert failed:', likeError);
    }

    let linked = false;
    let mirrored = false;
    try {
      ({ linked } = await mirrorSharedListingsToPortfolio(db, {
        accountId,
        contactId,
        propertyIds: [propertyId],
      }));
      mirrored = linked;
    } catch (err) {
      console.error('[webhook] Shortlist portfolio mirror failed:', err);
    }

    if (!likeSaved && !mirrored) {
      await sendWhatsAppMessageAndPersist({
        accountId,
        userId: configOwnerUserId,
        contactId,
        conversationId,
        toPhone,
        kind: 'text',
        text: `Sorry, I couldn't save *${property.title}* just now. Please tap ⭐ Shortlist again in a moment.`,
        senderType: 'bot',
      });
      return true;
    }

    if (likeSaved) {
      await recordJourneyLeadInterest(db, {
        accountId,
        userId: configOwnerUserId,
        contactId,
        propertyId,
        source: 'whatsapp_shortlist',
      });
    }

    await sendWhatsAppMessageAndPersist({
      accountId,
      userId: configOwnerUserId,
      contactId,
      conversationId,
      toPhone,
      kind: 'interactive',
      interactiveType: 'buttons',
      interactiveBody: `⭐ Saved *${property.title}* to your shortlist.\n\n${buildPortfolioNudge(
        { linked, url: portfolioLoginUrl(), count: 1 }
      )}`,
      interactiveButtons: [
        { id: `lfb_y_${propertyId}`, title: '👍 Interested' },
      ],
      senderType: 'bot',
    });
    return true;
  } catch (err) {
    console.error('[webhook] Failed in handleShortlistPropertyReply:', err);
    return false;
  }
}
