import { Ionicons } from '@expo/vector-icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  unavailableListingSharePrompt,
  type UnavailableShareChoice,
  type UnavailableSharePrompt,
} from '@shared/lib/inventory/listing-availability';
import {
  PERSONAL_CHAT_OPEN_ANYWAY,
  PERSONAL_CHAT_WARNING_TITLE,
  PERSONAL_SHARE_HINT,
  PERSONAL_SHARE_NOT_SENT,
  PERSONAL_SHARE_SENT,
  personalShareQuestion,
  SHARE_UNRECORDED_NOTICE,
} from '@shared/lib/inventory/share-log-request';
import {
  broadcastSuggestions,
  mergeListingSuggestions,
  scoreForListing,
} from '@shared/lib/inventory/share-recipients';
import {
  MATCH_CRITERIA,
  MATCH_CRITERION_LABELS,
  matchCriteriaParam,
  matchCriteriaSummary,
  toggleMatchCriterion,
  type MatchCriterion,
} from '@shared/lib/match-criteria';

import {
  AppDialog,
  type DialogAction,
  showAppDialog,
} from '@/components/app-dialog';
import { CatalogProductShare } from '@/components/catalog-product-share';
import { ContactPickerSheet } from '@/components/contact-picker-sheet';
import {
  ListingBuyersSheet,
  type BuyerSourceListing,
} from '@/components/listing-buyers-sheet';
import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import {
  ClearableTextInput,
  ChoiceChip,
  PrimaryButton,
  SectionLabel,
} from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { ENV } from '@/lib/env';
import { haptic } from '@/lib/haptics';
import { supabase } from '@/lib/supabase';
import {
  fetchSharePropertyPreview,
  logExternalShare,
  recentShareFor,
  sendPropertyViaEngine,
  sendPropertyViaEngineMany,
  shareProgressLabel,
  type ShareFanoutProgress,
  type SharePropertyPreview,
} from '@/lib/property-share-actions';
import { openPersonalChat } from '@/lib/personal-share';
import { propertyShareUrl } from '@/lib/property-share-link';
import {
  fetchPropertyMatches,
  fetchRankedMatches,
  propertyMatchesKey,
} from '@/lib/property-matches';
import {
  addRecipientGreeting,
  buildPropertyShareMessage,
  buildShareTargets,
  type ShareAudience,
  type ShareDetailLevel,
  type ShareTone,
} from '@/lib/share-message';
import { findContactThread } from '@/lib/open-chat';
import {
  RECENT_SHARE_WINDOW_HOURS,
  recentShareNotice,
} from '@shared/lib/inventory/recent-share';
import {
  pendingShareBubbles,
  settlePendingShare,
  shareOutcomeNotice,
  stagePendingShare,
} from '@/lib/pending-share';
import { fetchShowcaseSubdomain } from '@/lib/showcase-settings';
import { storagePublicUrl } from '@/lib/storage-url';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { Contact, Property } from '@/lib/types';
import { contactHandle } from '@/lib/reachability';
import { rankContactSearchResults } from '@/lib/contact-search-rank';

const TONES: { value: ShareTone; label: string }[] = [
  { value: 'professional', label: '💼 Professional' },
  { value: 'casual', label: '👋 Casual' },
  { value: 'friendly', label: '😊 Friendly' },
];

const DETAILS: { value: ShareDetailLevel; label: string }[] = [
  { value: 'quick', label: 'Quick' },
  { value: 'standard', label: 'Standard' },
  { value: 'complete', label: 'Complete' },
];

/**
 * Mobile port of the web share dialog: audience, tone and detail
 * pickers over the same message builder (lib/share-message mirrors
 * the web module 1:1), an editable draft, and channel buttons.
 * "Send from Engine" stays in the conversation thread's template picker,
 * except the WhatsApp catalog product card, which sends from here.
 *
 * Opened from a contact's linked listing the recipient is already
 * known, so `contact` preselects it: both send paths address that
 * contact directly instead of asking again through the picker.
 * `contacts` does the same for a set picked off the Matching Contacts
 * list, which the Engine channel then fans out to.
 */
export function PropertyShareSheet({
  property,
  visible,
  onClose,
  contact = null,
  contacts,
  onShared,
}: {
  property: Property;
  visible: boolean;
  onClose: () => void;
  /** Preselected recipient; when set, neither send path opens the picker. */
  contact?: Contact | null;
  /** Preselected recipients. Takes precedence over `contact`. */
  contacts?: Contact[];
  /** Fired with the recipients a share actually reached, so a caller
   *  showing per-contact share state can refresh it. */
  onShared?: (contactIds: string[]) => void;
}) {
  const { colors, fonts: f } = useTheme();
  const session = useAuthStore((s) => s.session);
  const fullName = useAuthStore((s) => s.profile?.full_name);
  const [audience, setAudience] = useState<ShareAudience>('client');
  const [tone, setTone] = useState<ShareTone>('professional');
  const [detail, setDetail] = useState<ShareDetailLevel>('standard');
  const [offerInventoryOnboarding, setOfferInventoryOnboarding] =
    useState(false);
  const [message, setMessage] = useState('');
  // A listing that has left the market is shared only once the agent has
  // said so, and said whether the message carries the availability note
  // (web parity: property-share-dialog).
  const [unavailableShare, setUnavailableShare] =
    useState<UnavailableShareChoice | null>(null);
  const sharePrompt = unavailableListingSharePrompt(
    property.status,
    property.listing_type
  );
  const sharePromptNote = sharePrompt?.note ?? null;
  const [askedFor, setAskedFor] = useState({ visible, id: property.id });
  if (askedFor.visible !== visible || askedFor.id !== property.id) {
    setAskedFor({ visible, id: property.id });
    setUnavailableShare(null);
  }
  const [copied, setCopied] = useState<'link' | 'message' | null>(null);
  const [picker, setPicker] = useState<
    'external' | 'engine' | 'inventory' | null
  >(null);
  const [engineSending, setEngineSending] = useState(false);
  const [openingChat, setOpeningChat] = useState(false);
  // Chats opened in the agent's own WhatsApp and not answered for yet. The
  // app cannot see whether they pressed send there, so only they can say.
  const [openedChats, setOpenedChats] = useState<
    { property: Property; contact: Contact }[]
  >([]);
  const unansweredChats = openedChats.filter(
    (chat) => chat.property.id === property.id
  );
  // The same ranked list the listing's Matching Contacts section shows,
  // read from the shared cache, so the broadcast picker opens on the
  // buyers this listing suits rather than whoever was messaged last.
  //
  // The agent can narrow that ranking to the criteria that matter for
  // this listing (area a must, budget ignored) and pull in the buyers
  // suggested for other listings; the server ranks both.
  const [criteria, setCriteria] = useState<MatchCriterion[]>([
    ...MATCH_CRITERIA,
  ]);
  const [buyerListings, setBuyerListings] = useState<BuyerSourceListing[]>([]);
  const [choosingListings, setChoosingListings] = useState(false);
  const [broadcastFor, setBroadcastFor] = useState({
    visible,
    id: property.id,
  });
  if (broadcastFor.visible !== visible || broadcastFor.id !== property.id) {
    setBroadcastFor({ visible, id: property.id });
    if (!visible || broadcastFor.id !== property.id) {
      setPicker(null);
      setBuyerListings([]);
      setChoosingListings(false);
      setCriteria([...MATCH_CRITERIA]);
    }
  }
  const criteriaParam = matchCriteriaParam(criteria);
  const matchesQuery = useQuery({
    queryKey: propertyMatchesKey(property.id, criteriaParam),
    queryFn: () => fetchPropertyMatches(property.id, criteriaParam),
    enabled: visible,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const suggestedBuyers = useMemo(
    () => broadcastSuggestions(matchesQuery.data?.matches ?? []),
    [matchesQuery.data]
  );
  const buyerListingIds = buyerListings.map((listing) => listing.id);
  const otherBuyersQuery = useQuery({
    queryKey: ['listing-buyer-suggestions', buyerListingIds, criteriaParam],
    enabled: visible && buyerListingIds.length > 0,
    staleTime: 60_000,
    placeholderData: (previous, previousQuery) =>
      String(previousQuery?.queryKey[1]) === String(buyerListingIds)
        ? previous
        : undefined,
    queryFn: async () => {
      const settled = await Promise.allSettled(
        buyerListingIds.map((id) => fetchRankedMatches(id, criteriaParam))
      );
      return {
        lists: settled.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value.matches] : []
        ),
        failed: settled.filter((result) => result.status === 'rejected').length,
      };
    },
  });
  const ownMatchesLoaded = matchesQuery.isSuccess;
  const otherBuyers = useMemo(
    () =>
      buyerListings.length === 0 || !ownMatchesLoaded
        ? []
        : scoreForListing(
            mergeListingSuggestions(
              otherBuyersQuery.data?.lists ?? [],
              (matchesQuery.data?.hidden ?? []).map((row) => row.contact.id)
            ),
            matchesQuery.data?.matches ?? []
          ),
    [
      buyerListings.length,
      ownMatchesLoaded,
      otherBuyersQuery.data,
      matchesQuery.data,
    ]
  );
  const extraSuggested = useMemo(
    () => ({
      label: `Suggested for ${buyerListings.length} other listing${buyerListings.length === 1 ? '' : 's'}`,
      rows: otherBuyers,
      autoSelect: true,
    }),
    [buyerListings.length, otherBuyers]
  );
  const [pickerOpenFor, setPickerOpenFor] = useState(picker);
  if (pickerOpenFor !== picker) {
    setPickerOpenFor(picker);
    if (picker !== 'engine') {
      setBuyerListings([]);
      setChoosingListings(false);
      setCriteria([...MATCH_CRITERIA]);
    }
  }
  const criteriaSummary = matchCriteriaSummary(criteria);
  const otherBuyersFailed = otherBuyersQuery.data?.failed ?? 0;
  const broadcastTools = (
    <View style={{ gap: spacing.sm }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 6, alignItems: 'center' }}
      >
        <Text
          style={{
            fontSize: 12,
            fontFamily: f.semibold,
            color: colors.textMuted,
          }}
        >
          Match on
        </Text>
        {MATCH_CRITERIA.map((criterion) => (
          <ChoiceChip
            key={criterion}
            multi
            label={MATCH_CRITERION_LABELS[criterion]}
            selected={criteria.includes(criterion)}
            onPress={() => {
              haptic.tap();
              setCriteria((prev) => toggleMatchCriterion(prev, criterion));
            }}
            accessibilityLabel={`Match on ${MATCH_CRITERION_LABELS[criterion]}`}
          />
        ))}
        {matchesQuery.isFetching || otherBuyersQuery.isFetching ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : null}
      </ScrollView>
      {criteriaSummary ? (
        <Text style={{ fontSize: 12, color: colors.textMuted }}>
          {criteriaSummary}
          {suggestedBuyers.length === 0 &&
          !matchesQuery.isFetching &&
          !matchesQuery.isError
            ? ' No buyer fits — select fewer criteria.'
            : ''}
        </Text>
      ) : null}
      <Pressable
        onPress={() => {
          haptic.tap();
          setChoosingListings(true);
        }}
        accessibilityRole="button"
        accessibilityLabel="Add buyers from other listings"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
          borderRadius: radius.md,
          paddingHorizontal: spacing.md,
          paddingVertical: 9,
          backgroundColor: colors.primarySoft,
        }}
      >
        <Ionicons name="albums-outline" size={15} color={colors.primary} />
        <Text
          numberOfLines={2}
          style={{
            flex: 1,
            fontSize: 12.5,
            fontFamily: f.semibold,
            color: colors.primary,
          }}
        >
          {buyerListings.length === 0
            ? 'Add buyers from other listings'
            : otherBuyersQuery.isLoading || matchesQuery.isError
              ? `Finding buyers for ${buyerListings.length} other listing${buyerListings.length === 1 ? '' : 's'}…`
              : `${otherBuyers.length} buyer${otherBuyers.length === 1 ? '' : 's'} selected from ${buyerListings.map((l) => l.propertyCode || l.title).join(', ')}`}
        </Text>
        <Ionicons name="chevron-forward" size={14} color={colors.primary} />
      </Pressable>
      {matchesQuery.isError ? (
        <Text style={{ fontSize: 12, color: colors.danger }}>
          Couldn&apos;t load this listing&apos;s matches, so no buyer was added.
          Check your connection and try again.
        </Text>
      ) : null}
      {otherBuyersFailed > 0 ? (
        <Text style={{ fontSize: 12, color: colors.danger }}>
          Couldn&apos;t load the buyers of {otherBuyersFailed} listing
          {otherBuyersFailed === 1 ? '' : 's'}. Check your connection and pick
          them again.
        </Text>
      ) : null}
    </View>
  );
  const [engineProgress, setEngineProgress] =
    useState<ShareFanoutProgress | null>(null);
  const [inventorySharing, setInventorySharing] = useState(false);
  const [headerImage, setHeaderImage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{
    title: string;
    message?: string;
    actions: DialogAction[];
  } | null>(null);

  // The account's showcase subdomain, so a link shared from a phone
  // lands on the agency's own showcase like the web dialog's does.
  // Until it resolves, the link falls back to `?ref=<account>` on the
  // shared domain, which still scopes the catalog to this account.
  const accountId = useAuthStore((s) => s.profile?.account_id) ?? null;
  const subdomain = useQuery({
    queryKey: ['showcase-subdomain', accountId],
    queryFn: () => fetchShowcaseSubdomain(accountId),
    enabled: Boolean(accountId),
    staleTime: 5 * 60_000,
  });

  // Client link opens the showcase (inquiry form); co-broker gets the
  // clean view-only page — same URLs the web dialog builds.
  const url = propertyShareUrl({
    siteUrl: ENV.apiBaseUrl,
    subdomain: subdomain.data ?? null,
    accountId,
    property,
    audience,
    offerInventoryOnboarding,
  });

  // Sign the message with the account's own name (Settings → profile),
  // reactive via the auth store, and fall back to the email handle only
  // until a name is set.
  const emailName = (session?.user.email?.split('@')[0] ?? '').split(
    /[._-]/
  )[0];
  const agentName =
    fullName?.trim() ||
    (emailName
      ? emailName.charAt(0).toUpperCase() + emailName.slice(1)
      : undefined);
  const agentPhone = session?.user.phone
    ? `+${session.user.phone.replace(/^\+/, '')}`
    : undefined;

  const generated = useMemo(() => {
    const base = buildPropertyShareMessage({
      property,
      url,
      audience,
      detail,
      tone,
      agentName,
      agentPhone,
    });
    const noted =
      unavailableShare === 'with_note' && sharePromptNote
        ? `${base}\n\n${sharePromptNote}`
        : base;
    return offerInventoryOnboarding && audience === 'agent'
      ? `${noted}\n\n♻️ Want to share this with your own name or agency? Open the property and tap “Request ConvoReal invite”. Once onboarded, it will be added to your inventory for review.`
      : noted;
  }, [
    property,
    url,
    audience,
    detail,
    tone,
    agentName,
    agentPhone,
    offerInventoryOnboarding,
    unavailableShare,
    sharePromptNote,
  ]);

  // Picker changes re-draft (discarding edits, same as the web dialog).
  useEffect(() => {
    setMessage(generated);
  }, [generated]);

  const targets = buildShareTargets(message, url, property.title);

  async function copy(kind: 'link' | 'message') {
    haptic.tap();
    await Clipboard.setStringAsync(kind === 'link' ? url : message);
    setCopied(kind);
    setTimeout(() => setCopied(null), 1500);
  }

  // External WhatsApp: address the deep link to the picked contact and tag
  // the showcase link so their activity is attributed in Pulse. The sheet
  // stays open to ask whether it was sent, which is what logs the share.
  async function shareExternalWithContact(contact: Contact, confirmed = false) {
    if (openingChat) return;
    setPicker(null);
    setOpeningChat(true);
    haptic.send();
    const phone = (contact.phone ?? '').replace(/\D/g, '');
    const trackedUrl = propertyShareUrl({
      siteUrl: ENV.apiBaseUrl,
      subdomain: subdomain.data ?? null,
      accountId,
      property,
      audience,
      offerInventoryOnboarding,
      recipientId: contact.id,
    });
    const linked = message.includes(url)
      ? message.split(url).join(trackedUrl)
      : `${message}\n\n📸 Photos & full details:\n${trackedUrl}`;
    const text = addRecipientGreeting(linked, contact.name);
    const { refusal, warning } = await openPersonalChat(
      contact.id,
      `https://wa.me/${phone}?text=${encodeURIComponent(text)}`,
      (chatUrl) => Linking.openURL(chatUrl),
      confirmed
    );
    setOpeningChat(false);
    if (warning) {
      haptic.warn();
      setDialog({
        title: PERSONAL_CHAT_WARNING_TITLE,
        message: warning,
        actions: [
          {
            label: 'Cancel',
            variant: 'muted',
            onPress: () => setDialog(null),
          },
          {
            label: PERSONAL_CHAT_OPEN_ANYWAY,
            variant: 'primary',
            onPress: () => {
              setDialog(null);
              void shareExternalWithContact(contact, true);
            },
          },
        ],
      });
      return;
    }
    if (refusal) {
      haptic.warn();
      setDialog({
        title: 'Chat not opened',
        message: refusal,
        actions: [
          { label: 'OK', variant: 'primary', onPress: () => setDialog(null) },
        ],
      });
      return;
    }
    setOpenedChats((chats) => [
      ...withoutChat(chats, property.id, contact.id),
      { property, contact },
    ]);
  }

  function answerOpenedChat(contact: Contact, sent: boolean) {
    setOpenedChats((chats) => withoutChat(chats, property.id, contact.id));
    if (!sent) {
      haptic.tap();
      return;
    }
    haptic.success();
    void logExternalShare(contact, property).then((recorded) => {
      if (!recorded)
        showAppDialog({
          title: 'Not recorded',
          message: SHARE_UNRECORDED_NOTICE,
        });
      onShared?.([contact.id]);
    });
    if (unansweredChats.length <= 1) onClose();
  }

  // ConvoReal WhatsApp: send from the account's business number so the
  // message is delivered and logged in the shared inbox thread. The
  // server sends free text inside the 24-hour window and falls back to
  // the pre-approved property template outside it — the dialog below
  // only appears when that template isn't approved yet.
  //
  // A contact with a thread already is handed to it straight away: the
  // photo and the message appear there as sending bubbles, the way the
  // composer's own sends do, and the request finishes behind them. Only
  // a first-ever message has to wait here, since the thread it will
  // land in does not exist until the server creates it.
  function askToResend(contact: Contact, draft: string, sharedAt: string) {
    const name = contact.name || contactHandle(contact);
    haptic.warn();
    setPicker(null);
    setDialog({
      title: 'Already sent',
      message: `${
        sharedAt
          ? recentShareNotice(name, sharedAt)
          : `${name} already got this listing in the last ${RECENT_SHARE_WINDOW_HOURS} hours.`
      } Send it again?`,
      actions: [
        {
          label: 'Don’t send',
          variant: 'muted',
          onPress: () => setDialog(null),
        },
        {
          label: 'Send again',
          variant: 'primary',
          onPress: () => {
            setDialog(null);
            void sendViaConvoReal(contact, draft, true);
          },
        },
      ],
    });
  }

  async function sendViaConvoReal(
    contact: Contact,
    draft = message,
    confirmResend = false
  ) {
    setEngineSending(true);
    haptic.send();
    if (!confirmResend) {
      const sharedAt = await recentShareFor(contact.id, property.id).catch(
        () => null
      );
      if (sharedAt) {
        setEngineSending(false);
        askToResend(contact, draft, sharedAt);
        return;
      }
    }
    const text = addRecipientGreeting(draft, contact.name);
    const threadId = await findContactThread(contact.id).catch(() => null);
    if (threadId) {
      const shareId = stagePendingShare(
        threadId,
        pendingShareBubbles({
          conversationId: threadId,
          text,
          image: leadImage ? storagePublicUrl(leadImage) : null,
          caption: property.title,
        })
      );
      setEngineSending(false);
      setPicker(null);
      onClose();
      router.push(`/(app)/conversation/${threadId}`);
      const outcome = await sendPropertyViaEngine(
        contact,
        property,
        text,
        leadImage,
        confirmResend
      );
      if (outcome.sent) onShared?.([contact.id]);
      settlePendingShare(shareId, outcome);
      return;
    }
    const outcome = await sendPropertyViaEngine(
      contact,
      property,
      text,
      leadImage,
      confirmResend
    );
    setEngineSending(false);
    setPicker(null);
    if (outcome.recentlySharedAt !== undefined) {
      askToResend(contact, draft, outcome.recentlySharedAt);
      return;
    }
    if (outcome.sent) {
      haptic.success();
      onShared?.([contact.id]);
      onClose();
      if (outcome.conversationId)
        router.push(`/(app)/conversation/${outcome.conversationId}`);
      return;
    }
    const notice = shareOutcomeNotice(
      outcome,
      contact.name || contact.phone || 'This contact'
    ) ?? { title: 'Could not send', message: 'Please try again.' };
    if (outcome.templateStatus) {
      haptic.warn();
      const convId = outcome.conversationId;
      setDialog({
        ...notice,
        actions: [
          {
            label: 'Not now',
            variant: 'muted',
            onPress: () => setDialog(null),
          },
          ...(convId
            ? [
                {
                  label: 'Open chat',
                  variant: 'primary' as const,
                  onPress: () => {
                    setDialog(null);
                    onClose();
                    router.push(`/(app)/conversation/${convId}`);
                  },
                },
              ]
            : []),
        ],
      });
      return;
    }
    haptic.warn();
    setDialog({
      ...notice,
      actions: [
        { label: 'OK', variant: 'primary', onPress: () => setDialog(null) },
      ],
    });
  }

  // Fan-out for the Engine channel. Each contact gets their own greeting and
  // their own 24-hour-window verdict, so sends are reported per person
  // rather than as one pass/fail — a closed window for one recipient must
  // not read as a failure for the rest.
  async function sendViaConvoRealMany(
    contacts: Contact[],
    draft?: string,
    confirmResend = false
  ) {
    if (contacts.length === 0) return;
    // A listing that has left the market is confirmed again here, where
    // the send reaches buyers from the business number: inside their
    // 24-hour window the note rides in the message, outside it the
    // approved template goes alone (web parity: property-share-dialog).
    if (sharePrompt && sharePromptNote && draft === undefined) {
      const base = message.split(`\n\n${sharePromptNote}`).join('');
      const many = contacts.length > 1;
      setPicker(null);
      setDialog({
        title: `${many ? 'Broadcast' : 'Send'} a listing that is ${sharePrompt.label.toLowerCase()}?`,
        message: `${sharePrompt.message}\n\nWith the note, it is added to the message for ${many ? `these ${contacts.length} buyers` : 'this buyer'}; a template sent outside the 24-hour window cannot carry it.`,
        actions: [
          {
            label: many ? 'Don’t broadcast' : 'Don’t send',
            variant: 'muted',
            onPress: () => setDialog(null),
          },
          {
            label: 'Without the note',
            onPress: () => {
              setDialog(null);
              void sendViaConvoRealMany(contacts, base);
            },
          },
          {
            label: 'With the note',
            variant: 'primary',
            onPress: () => {
              setDialog(null);
              void sendViaConvoRealMany(
                contacts,
                `${base}\n\n${sharePromptNote}`
              );
            },
          },
        ],
      });
      return;
    }
    const text = draft ?? message;
    // One recipient keeps the richer single-send path, which lands the
    // agent in the conversation thread afterwards.
    if (contacts.length === 1) {
      await sendViaConvoReal(contacts[0], text, confirmResend);
      return;
    }
    setEngineSending(true);
    setEngineProgress({ done: 0, total: contacts.length, retrying: 0 });
    haptic.send();
    const outcomes = await sendPropertyViaEngineMany(
      contacts,
      property,
      (c) => addRecipientGreeting(text, c.name),
      (done, total, retrying) => setEngineProgress({ done, total, retrying }),
      leadImage,
      confirmResend
    );
    const blocked: string[] = [];
    const alreadySent: Contact[] = [];
    const failed: string[] = [];
    const pending: string[] = [];
    const reached: string[] = [];
    for (const c of contacts) {
      const outcome = outcomes.get(c.id);
      if (outcome?.sent) {
        reached.push(c.id);
      } else if (outcome?.recentlySharedAt !== undefined) {
        alreadySent.push(c);
      } else if (outcome?.templateStatus) {
        blocked.push(c.name || contactHandle(c));
      } else if (outcome?.timedOut) {
        pending.push(c.name || contactHandle(c));
      } else {
        failed.push(c.name || contactHandle(c));
      }
    }
    const sent = reached.length;
    setEngineSending(false);
    setEngineProgress(null);
    setPicker(null);
    // Report the partial set too — the ones that did land are already
    // on the ledger and must show as shared.
    if (sent > 0) onShared?.(reached);

    if (sent === contacts.length) {
      haptic.success();
      onClose();
      return;
    }
    haptic.warn();
    setDialog({
      title: `Sent to ${sent} of ${contacts.length}`,
      message: [
        blocked.length
          ? `No message in the last 24 hours, so WhatsApp needs an approved template for: ${blocked.join(', ')}.`
          : null,
        pending.length
          ? `Still sending — WhatsApp hasn't answered yet, so these may still go out. Check the chats before resending: ${pending.join(', ')}.`
          : null,
        failed.length ? `Could not send to: ${failed.join(', ')}.` : null,
        alreadySent.length
          ? `Already got this listing in the last ${RECENT_SHARE_WINDOW_HOURS} hours, so not sent again: ${alreadySent
              .map((c) => c.name || contactHandle(c))
              .join(', ')}.`
          : null,
      ]
        .filter(Boolean)
        .join('\n\n'),
      actions: [
        ...(alreadySent.length
          ? [
              {
                label: `Send again to ${alreadySent.length}`,
                onPress: () => {
                  setDialog(null);
                  void sendViaConvoRealMany(alreadySent, text, true);
                },
              },
            ]
          : []),
        { label: 'OK', variant: 'primary', onPress: () => setDialog(null) },
      ],
    });
  }

  async function shareToInventoryMany(agentContacts: Contact[]) {
    if (agentContacts.length === 0) return;
    setInventorySharing(true);
    haptic.send();
    const shared: string[] = [];
    const failed: string[] = [];
    for (const agentContact of agentContacts) {
      try {
        await apiFetch(
          `/api/properties/${property.id}/share-to-agent-account`,
          {
            method: 'POST',
            body: JSON.stringify({ contact_id: agentContact.id }),
          }
        );
        shared.push(agentContact.name || contactHandle(agentContact));
      } catch (error) {
        failed.push(
          `${agentContact.name || contactHandle(agentContact)}: ${
            error instanceof Error ? error.message : 'failed'
          }`
        );
      }
    }
    setInventorySharing(false);
    setPicker(null);
    if (shared.length > 0) haptic.success();
    else haptic.warn();
    setDialog({
      title:
        failed.length === 0
          ? 'Sent for inventory review'
          : `Shared with ${shared.length} of ${agentContacts.length}`,
      message: [
        shared.length > 0
          ? `${shared.join(', ')} will see this under Listings to review. It enters inventory only after approval.`
          : null,
        failed.length > 0 ? failed.join('\n') : null,
      ]
        .filter(Boolean)
        .join('\n\n'),
      actions: [
        {
          label: 'OK',
          variant: 'primary',
          onPress: () => {
            setDialog(null);
            if (failed.length === 0) onClose();
          },
        },
      ],
    });
  }

  async function searchAgentContacts(query: string): Promise<Contact[]> {
    const term = `%${query}%`;
    const digits = query.replace(/\D/g, '');
    const or =
      digits.length >= 4
        ? `name.ilike.${term},name_tag.ilike.${term},phone.ilike.%${digits}%`
        : `name.ilike.${term},name_tag.ilike.${term}`;
    const columns = 'id, name, name_tag, phone, classification';
    const [exactResult, broadResult] = await Promise.all([
      supabase
        .from('contacts')
        .select(columns)
        .eq('classification', 'Agent')
        .eq('is_merged', false)
        .ilike('name', query)
        .limit(8),
      supabase
        .from('contacts')
        .select(columns)
        .eq('classification', 'Agent')
        .eq('is_merged', false)
        .or(or)
        .limit(50),
    ]);
    if (exactResult.error) throw exactResult.error;
    if (broadResult.error) throw broadResult.error;
    return rankContactSearchResults(
      [...(exactResult.data ?? []), ...(broadResult.data ?? [])] as Contact[],
      query,
      8
    );
  }

  // One list for both props: a single preselected contact is just a
  // one-recipient set, so every send path below reads `recipients` and
  // only falls back to the picker when nothing was preselected.
  const recipients = useMemo(
    () => (contacts?.length ? contacts : contact ? [contact] : []),
    [contacts, contact]
  );
  const recipientName =
    recipients.length === 0
      ? null
      : recipients.length === 1
        ? recipients[0].name || contactHandle(recipients[0])
        : `${recipients.length} contacts`;

  // What lands for a recipient outside the 24-hour window: the server's
  // own template pick, rendered with the same params it will send, so
  // the agent sees the real message rather than the draft above.
  const firstRecipientId = recipients[0]?.id ?? null;
  const enginePreview = useQuery({
    queryKey: ['share-property-preview', property.id, firstRecipientId],
    queryFn: () => fetchSharePropertyPreview(property.id, firstRecipientId),
    enabled: visible,
    staleTime: 60_000,
  });
  const previewImages = enginePreview.data?.images ?? [];
  const leadImage =
    headerImage && previewImages.includes(headerImage)
      ? headerImage
      : (previewImages[0] ?? null);

  const channels = [
    {
      key: 'whatsapp',
      icon: 'logo-whatsapp' as const,
      label: 'WhatsApp',
      color: colors.success,
      // WhatsApp's own deep link opens one chat, so a multi-recipient
      // share falls back to the picker here rather than pretending it
      // can address the whole set at once.
      onPress: () =>
        recipients.length === 1
          ? void shareExternalWithContact(recipients[0])
          : setPicker('external'),
    },
    {
      key: 'telegram',
      icon: 'paper-plane' as const,
      label: 'Telegram',
      color: colors.readTick,
      onPress: () => Linking.openURL(targets.telegram),
    },
    {
      key: 'email',
      icon: 'mail-outline' as const,
      label: 'Email',
      color: colors.primary,
      onPress: () => Linking.openURL(targets.email),
    },
    {
      key: 'sms',
      icon: 'chatbox-outline' as const,
      label: 'SMS',
      color: colors.primary,
      onPress: () => Linking.openURL(targets.sms),
    },
    {
      key: 'copy',
      icon: (copied === 'message' ? 'checkmark' : 'copy-outline') as
        'checkmark' | 'copy-outline',
      label: copied === 'message' ? 'Copied!' : 'Copy message',
      color: colors.primary,
      onPress: () => copy('message'),
    },
  ];

  return (
    <BottomSheet visible={visible} onClose={onClose} title="Share property">
      {sharePrompt && unavailableShare === null ? (
        <UnavailableShareGate
          prompt={sharePrompt}
          onChoose={setUnavailableShare}
          onCancel={onClose}
        />
      ) : null}
      {unansweredChats.length > 0 ? (
        <View
          testID="share-opened-chats"
          style={[
            styles.openedChats,
            {
              borderColor: colors.success,
              backgroundColor: colors.surfaceRaised,
            },
          ]}
        >
          <ScrollView style={{ maxHeight: 180, flexGrow: 0 }}>
            {unansweredChats.map(({ contact: opened }) => (
              <View key={opened.id} style={{ gap: spacing.sm }}>
                <Text
                  style={{
                    fontSize: 14,
                    fontFamily: f.bold,
                    color: colors.text,
                  }}
                >
                  {personalShareQuestion(opened.name || contactHandle(opened))}
                </Text>
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    gap: spacing.sm,
                    paddingBottom: spacing.sm,
                  }}
                >
                  {[true, false].map((sent) => (
                    <Pressable
                      key={String(sent)}
                      onPress={() => answerOpenedChat(opened, sent)}
                      accessibilityRole="button"
                      style={[
                        styles.channel,
                        {
                          backgroundColor: sent
                            ? colors.primary
                            : colors.surfaceSunken,
                          borderColor: sent ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontFamily: f.semibold,
                          color: sent ? colors.onPrimary : colors.text,
                        }}
                      >
                        {sent ? PERSONAL_SHARE_SENT : PERSONAL_SHARE_NOT_SENT}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
          </ScrollView>
          <Text style={{ fontSize: 11.5, color: colors.textMuted }}>
            {PERSONAL_SHARE_HINT}
          </Text>
        </View>
      ) : null}
      <ScrollView
        style={[
          sheetScrollArea,
          sharePrompt && unavailableShare === null ? { display: 'none' } : null,
        ]}
        contentContainerStyle={{
          paddingHorizontal: spacing.lg,
          gap: spacing.md,
          paddingBottom: spacing.sm,
        }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {sharePrompt && unavailableShare ? (
          <View
            testID="share-unavailable-choice"
            style={[
              styles.notice,
              {
                alignItems: 'center',
                borderColor: colors.warning,
                backgroundColor: colors.warningSoft,
              },
            ]}
          >
            <Ionicons name="warning-outline" size={18} color={colors.warning} />
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 12.5,
                  fontFamily: f.bold,
                  color: colors.text,
                }}
              >
                {sharePrompt.label} · availability note{' '}
                {unavailableShare === 'with_note' ? 'included' : 'left out'}
              </Text>
              <Text style={{ fontSize: 11.5, color: colors.textMuted }}>
                A template sent outside the 24-hour window cannot carry it.
              </Text>
            </View>
            <Pressable
              onPress={() =>
                setUnavailableShare((prev) =>
                  prev === 'with_note' ? 'without_note' : 'with_note'
                )
              }
              accessibilityRole="button"
              hitSlop={8}
            >
              <Text
                style={{
                  fontSize: 12.5,
                  fontFamily: f.semibold,
                  color: colors.warning,
                }}
              >
                {unavailableShare === 'with_note' ? 'Leave out' : 'Include'}
              </Text>
            </Pressable>
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <AudienceCard
            title="To Client"
            subtitle="Showcase page with inquiry form"
            active={audience === 'client'}
            onPress={() => setAudience('client')}
          />
          <AudienceCard
            title="To Co-Broker"
            subtitle="Clean page, no inquiry forms"
            active={audience === 'agent'}
            onPress={() => setAudience('agent')}
          />
        </View>

        {audience === 'client' ? (
          <>
            <SectionLabel text="Tone" />
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: spacing.sm,
              }}
            >
              {TONES.map((t) => (
                <ChoiceChip
                  key={t.value}
                  label={t.label}
                  selected={tone === t.value}
                  onPress={() => setTone(t.value)}
                />
              ))}
            </View>
          </>
        ) : null}

        <SectionLabel text="How much detail?" />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {DETAILS.map((d) => (
            <ChoiceChip
              key={d.value}
              label={d.label}
              selected={detail === d.value}
              onPress={() => setDetail(d.value)}
            />
          ))}
        </View>

        {audience === 'agent' ? (
          <Pressable
            onPress={() => setOfferInventoryOnboarding((value) => !value)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: offerInventoryOnboarding }}
            style={[
              styles.notice,
              {
                borderColor: offerInventoryOnboarding
                  ? colors.primary
                  : colors.border,
                backgroundColor: offerInventoryOnboarding
                  ? colors.primarySoft
                  : colors.surfaceSunken,
              },
            ]}
          >
            <Ionicons
              name={offerInventoryOnboarding ? 'checkbox' : 'square-outline'}
              size={20}
              color={
                offerInventoryOnboarding ? colors.primary : colors.textMuted
              }
            />
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 12.5,
                  fontFamily: f.bold,
                  color: colors.text,
                }}
              >
                Let them add and re-share this listing
              </Text>
              <Text
                style={{
                  marginTop: 2,
                  fontSize: 11.5,
                  lineHeight: 16,
                  color: colors.textMuted,
                }}
              >
                Adds a ConvoReal invite request. Joining with the same WhatsApp
                number places this listing in Pending Review with your
                attribution.
              </Text>
            </View>
          </Pressable>
        ) : null}

        <SectionLabel text="Message — tap to edit" />
        <ClearableTextInput
          multiline
          scrollEnabled={false}
          value={message}
          onChangeText={setMessage}
          accessibilityLabel="Share message"
          style={[
            styles.draft,
            {
              backgroundColor: colors.surfaceRaised,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
        />

        <Pressable
          onPress={() => copy('link')}
          accessibilityRole="button"
          accessibilityLabel="Copy link"
          style={[styles.linkRow, { backgroundColor: colors.surfaceSunken }]}
        >
          <Text
            style={{ flex: 1, fontSize: 12, color: colors.textMuted }}
            numberOfLines={1}
          >
            {url}
          </Text>
          <Ionicons
            name={copied === 'link' ? 'checkmark' : 'copy-outline'}
            size={15}
            color={copied === 'link' ? colors.success : colors.primary}
          />
        </Pressable>

        {audience === 'agent' ? (
          <Pressable
            disabled={inventorySharing}
            onPress={() => {
              const agents = recipients.filter(
                (row) => row.classification === 'Agent'
              );
              if (agents.length > 0) void shareToInventoryMany(agents);
              else setPicker('inventory');
            }}
            accessibilityRole="button"
            accessibilityState={{
              disabled: inventorySharing,
              busy: inventorySharing,
            }}
            accessibilityLabel="Share to a ConvoReal agent inventory"
            style={[
              styles.engineButton,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.primary,
              },
              inventorySharing && { opacity: 0.6 },
            ]}
          >
            <Ionicons
              name="folder-open-outline"
              size={20}
              color={colors.primary}
            />
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 14,
                  fontFamily: f.bold,
                  color: colors.primary,
                }}
              >
                {inventorySharing
                  ? 'Sharing to inventory…'
                  : 'Share to agent inventory'}
              </Text>
              <Text style={{ fontSize: 11.5, color: colors.textMuted }}>
                Sends to their review queue; approval adds the attributed
                listing
              </Text>
            </View>
            {inventorySharing ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Ionicons
                name="chevron-forward"
                size={16}
                color={colors.primary}
              />
            )}
          </Pressable>
        ) : null}

        <SectionLabel text="Send from ConvoReal" />
        <EngineTemplateCard
          preview={enginePreview.data ?? null}
          loading={enginePreview.isPending}
          headerImage={leadImage}
          onPickImage={setHeaderImage}
        />
        <Pressable
          disabled={engineSending}
          onPress={() =>
            recipients.length
              ? void sendViaConvoRealMany(recipients)
              : setPicker('engine')
          }
          accessibilityRole="button"
          accessibilityState={{ disabled: engineSending, busy: engineSending }}
          accessibilityLabel={
            recipientName
              ? `Send via ConvoReal WhatsApp to ${recipientName}`
              : 'Send via ConvoReal WhatsApp'
          }
          style={[
            styles.engineButton,
            {
              backgroundColor: colors.primarySoft,
              borderColor: colors.primary,
            },
            engineSending && { opacity: 0.6 },
          ]}
        >
          <Ionicons name="logo-whatsapp" size={20} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text
              style={{
                fontSize: 14,
                fontFamily: f.bold,
                color: colors.primary,
              }}
            >
              {engineSending
                ? engineProgress && engineProgress.total > 1
                  ? shareProgressLabel(engineProgress)
                  : 'Sending from ConvoReal…'
                : recipientName
                  ? `Send to ${recipientName}`
                  : 'Broadcast this property'}
            </Text>
            <Text style={{ fontSize: 11.5, color: colors.textMuted }}>
              Choose buyers; ConvoReal uses the approved property message
              automatically
            </Text>
          </View>
          {engineSending ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons name="chevron-forward" size={16} color={colors.primary} />
          )}
        </Pressable>

        <CatalogProductShare
          property={property}
          visible={visible}
          recipients={recipients}
          onShared={onShared}
          onDone={onClose}
          unavailablePrompt={sharePrompt}
        />

        <SectionLabel text="Send via" />
        <View style={styles.channelGrid}>
          {channels.map((c) => (
            <Pressable
              key={c.key}
              onPress={c.onPress}
              disabled={c.key === 'whatsapp' && openingChat}
              accessibilityRole="button"
              accessibilityLabel={c.label}
              accessibilityState={{
                busy: c.key === 'whatsapp' && openingChat,
              }}
              style={[
                styles.channel,
                {
                  backgroundColor: colors.glass,
                  borderColor: colors.glassBorder,
                },
              ]}
            >
              <Ionicons name={c.icon} size={17} color={c.color} />
              <Text
                style={{
                  fontSize: 13,
                  fontFamily: f.semibold,
                  color: colors.text,
                }}
              >
                {c.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text
          style={{
            fontSize: 11.5,
            color: colors.textFaint,
            textAlign: 'center',
          }}
        >
          {recipients.length > 1
            ? `Send from ConvoReal reaches all ${recipients.length} from your business number, each with their own greeting and their own 24-hour-window check. WhatsApp opens one chat at a time, so it asks who first.`
            : recipientName
              ? `Both send to ${recipientName}. ConvoReal WhatsApp delivers from your business number and is tracked in the conversation thread; WhatsApp opens your own app and logs the share on their timeline once you press Sent.`
              : 'Sending via ConvoReal WhatsApp delivers from your business number and is tracked in the conversation thread. Pick a contact on WhatsApp to send it from your own app; press Sent afterwards to log the share on their timeline.'}
        </Text>
      </ScrollView>

      <ContactPickerSheet
        visible={picker === 'external'}
        onClose={() => setPicker(null)}
        onSelect={(contact) => void shareExternalWithContact(contact)}
        title="Share on WhatsApp"
        recentWhenEmpty
        hint="Pick a contact to open WhatsApp addressed to them, then press Sent here to log the share on their timeline. WhatsApp opens one chat at a time — to reach several people at once, use Send via ConvoReal WhatsApp above."
        // Keep the property draft in this sheet and switch directly to
        // the multi-recipient Engine picker.
        nudge={{
          text: 'Send this property to several buyers from your business number. ConvoReal chooses the approved property message automatically.',
          onPress: () => setPicker('engine'),
        }}
      />
      <ContactPickerSheet
        visible={picker === 'engine'}
        onClose={() => setPicker(null)}
        multiSelect
        confirmLabel="Broadcast"
        onSelectMany={sendViaConvoRealMany}
        title="Broadcast this property"
        recentWhenEmpty
        suggested={matchesQuery.isError ? undefined : suggestedBuyers}
        suggestedHeader={broadcastTools}
        extraSuggested={extraSuggested}
        hint="Buyers this listing suits come first, ranked by match. The property stays attached and ConvoReal handles the approved WhatsApp template automatically. Search to add anyone else — your picks are kept."
        busy={engineSending}
        busyLabel="Sending from ConvoReal…"
      >
        <ListingBuyersSheet
          visible={choosingListings}
          onClose={() => setChoosingListings(false)}
          onConfirm={(listings) => {
            setBuyerListings(listings);
            setChoosingListings(false);
            // A listing that failed to load is asked for again rather
            // than served from the cached partial answer.
            if (otherBuyersFailed > 0) void otherBuyersQuery.refetch();
          }}
          excludePropertyId={property.id}
          initialSelected={buyerListings}
        />
      </ContactPickerSheet>
      <ContactPickerSheet
        visible={picker === 'inventory'}
        onClose={() => setPicker(null)}
        multiSelect
        confirmLabel="Send for review"
        onSelectMany={shareToInventoryMany}
        title="Share to agent inventory"
        hint="Choose registered agent contacts. Each listing enters their ConvoReal review queue and is added only after approval."
        busy={inventorySharing}
        busyLabel="Sharing to inventory…"
        searchContacts={searchAgentContacts}
        searchKey="agent-inventory-share"
      />
      <AppDialog
        visible={dialog !== null}
        onClose={() => setDialog(null)}
        title={dialog?.title ?? ''}
        message={dialog?.message}
        actions={dialog?.actions ?? []}
      />
    </BottomSheet>
  );
}

function withoutChat(
  chats: { property: Property; contact: Contact }[],
  propertyId: string,
  contactId: string
) {
  return chats.filter(
    (chat) => chat.property.id !== propertyId || chat.contact.id !== contactId
  );
}

function UnavailableShareGate({
  prompt,
  onChoose,
  onCancel,
}: {
  prompt: UnavailableSharePrompt;
  onChoose: (choice: UnavailableShareChoice) => void;
  onCancel: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <ScrollView
      testID="share-unavailable-gate"
      style={sheetScrollArea}
      contentContainerStyle={{
        paddingHorizontal: spacing.lg,
        paddingBottom: spacing.lg,
        gap: spacing.md,
      }}
    >
      <View
        style={[
          styles.notice,
          { borderColor: colors.warning, backgroundColor: colors.warningSoft },
        ]}
      >
        <Ionicons name="warning-outline" size={20} color={colors.warning} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text
            style={{ fontSize: 14, fontFamily: f.bold, color: colors.text }}
          >
            {prompt.title}
          </Text>
          <Text
            style={{ fontSize: 12.5, lineHeight: 18, color: colors.textMuted }}
          >
            {prompt.message}
          </Text>
        </View>
      </View>
      <View
        style={[
          styles.draft,
          {
            minHeight: 0,
            backgroundColor: colors.surfaceRaised,
            borderColor: colors.border,
          },
        ]}
      >
        <Text
          style={{
            fontSize: 11.5,
            fontFamily: f.semibold,
            color: colors.textMuted,
            marginBottom: 4,
          }}
        >
          The availability note, if you include it
        </Text>
        <Text style={{ fontSize: 13, lineHeight: 19, color: colors.text }}>
          {prompt.note}
        </Text>
      </View>
      <PrimaryButton
        label="Share with the note"
        onPress={() => onChoose('with_note')}
        testID="share-with-note"
      />
      <Pressable
        onPress={() => onChoose('without_note')}
        accessibilityRole="button"
        accessibilityLabel="Share without the note"
        style={[
          styles.notice,
          {
            justifyContent: 'center',
            borderColor: colors.border,
            backgroundColor: colors.surfaceSunken,
          },
        ]}
      >
        <Text
          style={{ fontSize: 14, fontFamily: f.semibold, color: colors.text }}
        >
          Share without the note
        </Text>
      </Pressable>
      <Pressable
        onPress={onCancel}
        accessibilityRole="button"
        accessibilityLabel="Don’t share"
        style={{ alignItems: 'center', paddingVertical: spacing.sm }}
      >
        <Text
          style={{
            fontSize: 14,
            fontFamily: f.semibold,
            color: colors.textMuted,
          }}
        >
          Don’t share
        </Text>
      </Pressable>
    </ScrollView>
  );
}

function EngineTemplateCard({
  preview,
  loading,
  headerImage,
  onPickImage,
}: {
  preview: SharePropertyPreview | null;
  loading: boolean;
  headerImage: string | null;
  onPickImage: (image: string) => void;
}) {
  const { colors, fonts: f } = useTheme();
  const [expanded, setExpanded] = useState(false);
  if (loading) {
    return (
      <View
        style={[
          styles.templateCard,
          { backgroundColor: colors.surfaceSunken, borderColor: colors.border },
        ]}
      >
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={{ fontSize: 12, color: colors.textMuted }}>
          Checking the listing template…
        </Text>
      </View>
    );
  }
  if (!preview) return null;
  if (!preview.template) {
    return (
      <View
        style={[
          styles.templateCard,
          { backgroundColor: colors.surfaceSunken, borderColor: colors.border },
        ]}
      >
        <Ionicons
          name="alert-circle-outline"
          size={18}
          color={colors.warning}
        />
        <Text
          style={{
            flex: 1,
            fontSize: 12,
            lineHeight: 17,
            color: colors.textMuted,
          }}
        >
          Contacts who messaged you in the last 24 hours get your message above.{' '}
          {preview.unsent_reason}, so everyone else cannot be reached from
          ConvoReal yet.
        </Text>
      </View>
    );
  }
  const showPhotos = preview.images.length > 0;
  return (
    <View
      style={[
        styles.templateBlock,
        { backgroundColor: colors.surfaceSunken, borderColor: colors.border },
      ]}
    >
      <Text style={{ fontSize: 13.5, fontFamily: f.bold, color: colors.text }}>
        {preview.template.label}
      </Text>
      <Text style={{ fontSize: 11.5, lineHeight: 16, color: colors.textMuted }}>
        Contacts who messaged you in the last 24 hours get your message above
        with the photo. Everyone else can only receive an approved WhatsApp
        template, so this one goes out with their name, the listing, the price
        and the map filled in.
      </Text>
      {showPhotos ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: spacing.sm }}
        >
          {preview.images.map((image, index) => {
            const selected = headerImage === image;
            return (
              <Pressable
                key={image}
                onPress={() => onPickImage(image)}
                accessibilityRole="button"
                accessibilityLabel={`Lead with photo ${index + 1}`}
                accessibilityState={{ selected }}
                style={[
                  styles.templatePhoto,
                  {
                    borderColor: selected ? colors.primary : colors.border,
                    borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
                  },
                ]}
              >
                <Image
                  source={{ uri: storagePublicUrl(image) }}
                  style={{ width: '100%', height: '100%' }}
                  resizeMode="cover"
                />
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {preview.preview ? (
        <Pressable
          onPress={() => setExpanded((value) => !value)}
          accessibilityRole="button"
          accessibilityLabel={
            expanded
              ? 'Collapse the template preview'
              : 'Expand the template preview'
          }
        >
          <Text
            numberOfLines={expanded ? undefined : 5}
            style={{
              fontSize: 12.5,
              lineHeight: 18,
              color: colors.text,
            }}
          >
            {preview.preview}
          </Text>
          <Text
            style={{
              marginTop: 4,
              fontSize: 11,
              fontFamily: f.semibold,
              color: colors.primary,
            }}
          >
            {expanded ? 'Show less' : 'Show the full message'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function AudienceCard({
  title,
  subtitle,
  active,
  onPress,
}: {
  title: string;
  subtitle: string;
  active: boolean;
  onPress: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ selected: active }}
      style={[
        styles.audience,
        {
          backgroundColor: active ? colors.primarySoft : colors.glass,
          borderColor: active ? colors.primary : colors.glassBorder,
        },
      ]}
    >
      <Text
        style={{
          fontSize: 14,
          fontFamily: f.bold,
          color: active ? colors.primary : colors.text,
        }}
      >
        {title}
      </Text>
      <Text style={{ fontSize: 11.5, color: colors.textMuted }}>
        {subtitle}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  openedChats: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.md,
    gap: 4,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
  },
  audience: {
    flex: 1,
    gap: 3,
    borderRadius: radius.md,
    borderWidth: 1.5,
    padding: spacing.md,
  },
  draft: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: 13.5,
    lineHeight: 19,
    minHeight: 140,
    textAlignVertical: 'top',
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
  },
  templateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
  },
  templateBlock: {
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
  },
  templatePhoto: {
    width: 56,
    height: 56,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  engineButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1.5,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
  },
  channelGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  channel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: radius.full,
    borderWidth: 1,
    paddingHorizontal: 14,
    minHeight: 42,
  },
});
