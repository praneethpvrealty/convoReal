import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';

import {
  AgentNotes,
  AgentProperties,
  AgentSchedule,
  ContactTags,
  InterestedProperties,
  PropertyPicker,
} from '@/components/agent-detail';
import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { BlockContactField } from '@/components/block-contact-field';
import {
  ApproveCelebration,
  type ApproveCelebrationState,
} from '@/components/approve-celebration';
import { useApproveListingPrompt } from '@/components/approve-listing-prompt';
import { AreasOfInterestInput } from '@/components/areas-of-interest-input';
import { ContactJourney } from '@/components/contact-journey';
import { AgentInventoryShareSheet } from '@/components/agent-inventory-share-sheet';
import { ConvoRealLoader } from '@/components/loader';
import { MoveToEngineSheet } from '@/components/move-to-engine-sheet';
import { OwnerDetailsRequestSheet } from '@/components/owner-details-request-sheet';
import { PortalInviteSheet } from '@/components/portal-invite-sheet';
import { PortfolioInviteSheet } from '@/components/portfolio-invite-sheet';
import { SellerPageSheet } from '@/components/seller-page-sheet';
import { ContactRequirementsSheet } from '@/components/contact-requirements-sheet';
import { ContactMergeSheet } from '@/components/contact-merge-sheet';
import { ContactPhotoButton } from '@/components/contact-photo-button';
import { ShowcaseShareSheet } from '@/components/showcase-share-sheet';
import { PulseRing } from '@/components/motion';
import { OptionSheet } from '@/components/option-sheet';
import { LoadErrorState } from '@/components/load-error';
import {
  ClearableTextInput,
  Avatar,
  Banner,
  ChoiceChip,
  EmptyState,
  PrimaryButton,
  SectionLabel,
  Tag,
  TextField,
} from '@/components/ui';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { useCallLog } from '@/lib/use-call-log';
import {
  approveAndSendDetails,
  type ApproveOutcome,
} from '@/lib/approve-contact';
import { noteWrite, referrerFields } from '@/lib/contact-form';
import { contactFullName } from '@/lib/contact-name';
import { storagePublicUrl } from '@/lib/storage-url';
import { phoneHints } from '@/lib/phone-hints';
import { useAccountCountryCode } from '@/lib/use-account-currency';
import { useHeaderHeight } from '@/lib/use-header-height';
import { useKeyboardReveal } from '@/lib/use-keyboard-reveal';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { contactPhone } from '@shared/lib/format/phone';
import {
  DO_NOT_CONTACT_HINT,
  DO_NOT_CONTACT_LABEL,
  DO_NOT_CONTACT_REASON_MAX,
} from '@shared/lib/contacts/do-not-contact';
import {
  LEAD_TEMP_NONE_LABEL,
  LEAD_TEMP_OPTIONS,
  leadTempLabel,
} from '@shared/lib/contacts/lead-temp';
import { auditDateTime, formatBudgetRange, formatInr } from '@/lib/format';
import { friendlyError } from '@/lib/errors';
import { mapPortalAd } from '@/lib/portal-ad-map';
import { haptic } from '@/lib/haptics';
import {
  BUDGET_UNIT_OPTIONS,
  budgetRangeError,
  budgetToRupees,
  rupeesToBudgetAmount,
  type BudgetUnit,
} from '@/lib/budget-amount';
import { resolveRequirementSource } from '@/lib/requirements-profile';
import {
  briefAreas,
  briefBudget,
  briefPrefPatch,
} from '@shared/lib/contacts/brief-edit';
import { queryClient } from '@/lib/query';
import { supabase } from '@/lib/supabase';
import {
  classificationColors,
  leadTempColors,
  radius,
  spacing,
  useTheme,
  fonts,
} from '@/lib/theme';
import {
  chooseWhatsAppPhone,
  contactPhoneNumbers,
  needsWhatsAppPhoneChoice,
  promotePhone,
} from '@/lib/phone-numbers';
import { openWelcomeWhatsApp } from '@/lib/welcome-message';
import { contactHandle, hasPhone } from '@/lib/reachability';
import {
  FOLLOW_ACCOUNT_DEFAULT_LABEL,
  LANGUAGE_CODES,
  isLanguageCode,
  languageDisplay,
  languageFromDisplay,
  type LanguageCode,
} from '@/lib/contact-languages';
import {
  CONSENT_HINTS,
  CONSENT_LABELS,
  CONSENT_OVERRIDE_WARNING,
  CONSENT_STATES,
  isConsentState,
  type AlertsConsent,
} from '@/lib/consent';
import {
  CLASSIFICATIONS,
  type AreaOfInterestGeo,
  type Classification,
  type Contact,
  type Property,
} from '@/lib/types';

// Mirrors src/lib/property-interests.ts on the web — the same strings
// land in contacts.property_interests and are read by the shared
// matching engine, so the two lists must not drift.
const PROPERTY_INTEREST_OPTIONS = [
  'Flat/ Apartment',
  'Villa',
  'Residential House',
  'Residential Land/ Plot',
  'Commercial Office Space',
  'Commercial Shop',
  'Agricultural Land',
  'Vacant plot',
  'Vacant building',
  'Rental building with some ROI',
  'Old building selling at site rate',
  'Builder Floor Apartment',
  'Penthouse',
  'Studio Apartment',
  'Residential Plot',
  'Residential Land',
  'Residential PG building',
  'PG/ Hostel',
  'Farm House',
  'Office in IT Park/ SEZ',
  'Commercial Showroom',
  'Commercial Building',
  'Commercial Plot',
  'Commercial Land',
  'Warehouse/ Godown',
  'Industrial Land',
  'Industrial Building',
  'Industrial Shed',
];

/** Who gets the budget/areas/interests block. An agent's own brief is
 *  free text in Requirements — they aren't shopping to a budget. */
const BUYER_PREF_CLASSIFICATIONS: string[] = ['Buyer', 'Owner & Buyer'];

/** Buy or rent, as the matcher reads it (contacts.pref_listing_types).
 *  Web parity: the "Looking to" select in src/components/contacts/
 *  contact-form.tsx. Left unset rather than defaulted — the matcher
 *  gates on it, so a guess hides half the inventory from the contact. */
const LISTING_INTENT_OPTIONS: { value: string[]; label: string }[] = [
  { value: ['Sale'], label: 'Buy' },
  { value: ['Rent'], label: 'Rent' },
  { value: ['Sale', 'Rent'], label: 'Either' },
];

type UpdateChannelValue = 'whatsapp_text' | 'whatsapp_audio' | 'voice_call';
const UPDATE_CHANNEL_OPTIONS: { value: UpdateChannelValue; label: string }[] = [
  { value: 'whatsapp_text', label: '💬 Text' },
  { value: 'whatsapp_audio', label: '🎙️ Voice note' },
  { value: 'voice_call', label: '📞 Call' },
];

function parseAmount(s: string): number | null {
  const n = Number(s.replace(/[^\d.]/g, ''));
  return s.trim() && !Number.isNaN(n) && n > 0 ? n : null;
}

async function fetchContact(id: string): Promise<Contact | null> {
  const { data, error } = await supabase
    .from('contacts')
    .select(
      'id, phone, secondary_phones, whatsapp_phone_confirmed_at, name, salutation, second_name, name_tag, email, company, classification, ' +
        'avatar_url, min_budget, max_budget, pref_budget_min, pref_budget_max, no_budget, pref_listing_types, areas_of_interest, pref_areas, areas_of_interest_geo, ' +
        'strict_area_match, min_roi, requires_tenanted, pref_requires_tenanted, pref_facing, pref_towers, pref_floor_min, pref_floor_max, requirements, lead_temp, status, referrer, referrer_contact_id, source, ' +
        'requirement_profiles, ' +
        'preferred_update_channel, preferred_language, buyer_alerts_consent, buyer_alerts_consent_requested_at, do_not_contact, do_not_contact_reason, ' +
        'property_interests, last_inquired_property_id, lead_portal, lead_portal_listing_id, ' +
        'is_favorite, user_id, created_at, updated_at'
    )
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data as Contact | null;
}

export default function ContactDetailScreen() {
  const { colors, fonts: f } = useTheme();
  // `edit=1` opens straight in the editor — the phone import lands here
  // so a freshly created contact can be filled in without a second tap.
  const { id, edit } = useLocalSearchParams<{ id: string; edit?: string }>();
  const [editing, setEditing] = useState(edit === '1');
  const [dirty, setDirty] = useState(false);
  const { show, close, dialogProps } = useAppDialog();

  function confirmDiscard(discard: () => void) {
    haptic.warn();
    show({
      title: 'Discard changes?',
      message: 'Your edits to this contact have not been saved.',
      actions: [
        { label: 'Keep editing', variant: 'muted', onPress: close },
        {
          label: 'Discard',
          variant: 'destructive',
          onPress: () => {
            close();
            setDirty(false);
            discard();
          },
        },
      ],
    });
  }

  function finishEditing() {
    setDirty(false);
    setEditing(false);
  }

  function toggleEditing() {
    if (!editing) {
      setEditing(true);
      return;
    }
    if (dirty) {
      confirmDiscard(finishEditing);
      return;
    }
    finishEditing();
  }

  usePreventRemove(editing && dirty, ({ repeat }) => confirmDiscard(repeat));

  const {
    data: contact,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['contact', id],
    queryFn: () => fetchContact(id),
    enabled: Boolean(id),
    // Keep the previous contact (and the agent strip) rendered while
    // the switcher swaps the route param.
    placeholderData: (prev: Contact | null | undefined) => prev,
  });
  const source = contact ? resolveRequirementSource(contact) : null;

  // Agent switcher strip: from one agent's screen, hop straight to
  // another agent without going back through the contacts list.
  const isAgent = contact?.classification === 'Agent';
  const { data: agentPeers } = useQuery({
    queryKey: ['agent-peers'],
    enabled: isAgent,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('contacts')
        .select('id, name, phone, avatar_url')
        .eq('classification', 'Agent')
        .eq('is_merged', false)
        .order('name');
      if (error) throw error;
      return (data ?? []) as Pick<
        Contact,
        'id' | 'name' | 'phone' | 'avatar_url'
      >[];
    },
  });

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          headerShown: true,
          title:
            (contact ? contactFullName(contact) : '') ||
            contact?.phone ||
            'Contact',
          headerRight: () =>
            contact ? (
              <Pressable
                onPress={toggleEditing}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={editing ? 'Cancel editing' : 'Edit contact'}
              >
                <Text
                  style={{
                    color: colors.primary,
                    fontSize: 15.5,
                    fontFamily: f.bold,
                  }}
                >
                  {editing ? 'Cancel' : 'Edit'}
                </Text>
              </Pressable>
            ) : null,
        }}
      />
      {isLoading ? (
        <View
          style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
        >
          <ConvoRealLoader />
        </View>
      ) : !contact ? (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          {isError ? (
            <LoadErrorState
              title="Could not load this contact"
              onRetry={() => void refetch()}
            />
          ) : (
            <EmptyState
              icon="person-outline"
              title="Contact not found"
              subtitle="It may have been deleted or merged into another contact."
              action={
                <PrimaryButton label="Back" onPress={() => router.back()} />
              }
            />
          )}
        </View>
      ) : (
        <>
          {!editing && isAgent && (agentPeers?.length ?? 0) > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0 }}
              contentContainerStyle={styles.agentStrip}
            >
              {agentPeers!.map((a) => {
                const active = a.id === contact.id;
                return (
                  <Pressable
                    key={a.id}
                    onPress={() => {
                      if (!active) router.setParams({ id: a.id });
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Open agent ${a.name || contactHandle(a)}`}
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.agentChip,
                      {
                        backgroundColor: active
                          ? colors.primarySoft
                          : colors.glass,
                        borderColor: active
                          ? colors.primary
                          : colors.glassBorder,
                      },
                    ]}
                  >
                    <Avatar
                      name={a.name || contactHandle(a)}
                      size={20}
                      contact={a}
                    />
                    <Text
                      style={{
                        fontSize: 12,
                        fontFamily: f.semibold,
                        color: active ? colors.primary : colors.textMuted,
                      }}
                    >
                      {(a.name || contactHandle(a)).split(' ')[0]}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}
          {editing ? (
            <ContactEditor
              contact={contact}
              onDone={finishEditing}
              onDirtyChange={setDirty}
            />
          ) : (
            <ContactCard contact={contact} />
          )}
        </>
      )}
      <AppDialog {...dialogProps} />
    </View>
  );
}

function ContactCard({ contact }: { contact: Contact }) {
  const { colors, dark, fonts: f } = useTheme();
  const [celebration, setCelebration] =
    useState<ApproveCelebrationState | null>(null);
  const [moveToEngineOpen, setMoveToEngineOpen] = useState(false);
  const [inventoryShareOpen, setInventoryShareOpen] = useState(false);
  const [shareListingsOpen, setShareListingsOpen] = useState(false);
  const [detailsRequestOpen, setDetailsRequestOpen] = useState(false);
  const [portalInviteOpen, setPortalInviteOpen] = useState(false);
  const [portfolioInviteOpen, setPortfolioInviteOpen] = useState(false);
  const [portfolioInviteSide, setPortfolioInviteSide] = useState<
    'agent' | null
  >(null);
  const [sellerPageOpen, setSellerPageOpen] = useState(false);
  const [requirementsOpen, setRequirementsOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [favoriting, setFavoriting] = useState(false);
  const [languageOpen, setLanguageOpen] = useState(false);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const headerHeight = useHeaderHeight();
  const onScroll = useKeyboardReveal(scrollRef);
  const source = resolveRequirementSource(contact);
  const {
    show: showDialog,
    close: closeDialog,
    dialogProps: screenDialogProps,
  } = useAppDialog();
  const { startCall, callLogProps } = useCallLog();
  const pull = usePullRefresh(() =>
    queryClient.invalidateQueries({
      predicate: (query) => query.queryKey.includes(contact.id),
    })
  );
  const name = contact.name || contactHandle(contact);
  async function makePrimary(phone: string) {
    const failure = await promoteContactPhone(contact, phone);
    if (failure)
      showDialog({
        title: 'Could not change the primary number',
        message: failure,
      });
  }
  // Mirrors the contacts_delete RLS policy (migration 205): a manager may
  // delete anything in the account, everyone else only what they saved.
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const canEditPhoto = useAuthStore(
    (s) =>
      !!s.profile &&
      s.profile.account_role !== 'viewer' &&
      !s.profile.is_read_only
  );
  // The language a contact with no preference actually gets: the chip
  // names it so the record never just says "default" (web parity).
  const { data: accountDefaultLanguage } = useQuery({
    queryKey: ['account-default-language', accountId],
    enabled: Boolean(accountId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('accounts')
        .select('default_language')
        .eq('id', accountId)
        .single();
      if (error) throw error;
      return isLanguageCode(data.default_language)
        ? data.default_language
        : 'en';
    },
  });
  const accountDefaultDisplay = languageDisplay(accountDefaultLanguage ?? 'en');
  const isManager = useAuthStore((s) => s.profile?.org_role) === 'org_manager';
  const canMerge = useAuthStore((s) => s.profile?.account_role) !== 'viewer';
  const myUserId = useAuthStore((s) => s.session?.user.id);
  const canDelete = isManager || (!!myUserId && contact.user_id === myUserId);

  // Only needed to name the colleague in the refusal, so it stays off
  // until we already know this contact is not the caller's to delete.
  const { data: savedBy } = useQuery({
    queryKey: ['contact-owner', contact.user_id],
    enabled: !canDelete && Boolean(contact.user_id),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data } = await supabase
        .from('profiles')
        .select('full_name')
        .eq('user_id', contact.user_id)
        .maybeSingle();
      return (data?.full_name as string | null) ?? null;
    },
  });

  // Web parity: the star also sits on the contacts list row, but the
  // detail screen is where an agent decides a contact matters.
  async function toggleFavorite() {
    if (favoriting) return;
    const next = !contact.is_favorite;
    haptic.tap();
    setFavoriting(true);
    try {
      await apiFetch(`/api/contacts/${contact.id}/favorite`, {
        method: 'PATCH',
        body: JSON.stringify({ is_favorite: next }),
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['contact', contact.id] });
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
      queryClient.invalidateQueries({ queryKey: ['contact-counts'] });
    } catch (err) {
      haptic.warn();
      showDialog({
        title: 'Could not update favourite',
        message: friendlyError(
          err instanceof Error ? err.message : 'Try again.'
        ),
      });
    } finally {
      setFavoriting(false);
    }
  }

  // Web parity: the language chip under the name. One tap sets which
  // template variant every outbound message uses; clearing it hands the
  // contact back to the account default.
  async function setContactLanguage(next: LanguageCode | null) {
    if (savingLanguage) return;
    const current = isLanguageCode(contact.preferred_language)
      ? contact.preferred_language
      : null;
    if (current === next) return;
    haptic.tap();
    setSavingLanguage(true);
    try {
      await apiFetch(`/api/contacts/${contact.id}/language`, {
        method: 'PATCH',
        body: JSON.stringify({ preferred_language: next }),
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['contact', contact.id] });
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
    } catch (err) {
      haptic.warn();
      showDialog({
        title: 'Could not update language',
        message: friendlyError(
          err instanceof Error ? err.message : 'Try again.'
        ),
      });
    } finally {
      setSavingLanguage(false);
    }
  }
  function explainCannotDelete() {
    haptic.tap();
    showDialog({
      title: 'This one is not yours to delete',
      message: savedBy
        ? `${savedBy} saved ${name}, so it stays on their list. Ask them or your manager to remove it — everything else here is still yours to edit.`
        : `A teammate saved ${name}, so it stays on their list. Ask them or your manager to remove it — everything else here is still yours to edit.`,
    });
  }

  function confirmDelete() {
    showDialog({
      title: `Delete ${name}?`,
      message:
        'This permanently removes the contact, their tags, notes and interest links. Past broadcasts and deals are kept but lose their link to this contact. This cannot be undone.',
      actions: [
        { label: 'Cancel', variant: 'muted', onPress: closeDialog },
        {
          label: 'Delete',
          variant: 'destructive',
          onPress: () => {
            closeDialog();
            doDelete();
          },
        },
      ],
    });
  }

  async function doDelete() {
    if (deleting) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/contacts/${contact.id}`, { method: 'DELETE' });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
      queryClient.invalidateQueries({ queryKey: ['contact-counts'] });
      queryClient.removeQueries({ queryKey: ['contact', contact.id] });
      router.back();
    } catch (err) {
      haptic.warn();
      setDeleting(false);
      showDialog({
        title: 'Could not delete',
        message: friendlyError(
          err instanceof Error ? err.message : 'Try again.'
        ),
      });
    }
  }

  const clsColor = contact.classification
    ? classificationColors[contact.classification]?.[dark ? 'dark' : 'light']
    : undefined;

  const budgetBand = source ? briefBudget(source) : null;
  const budget = formatBudgetRange(
    budgetBand?.min,
    budgetBand?.max,
    source?.no_budget
  );
  const areaHints = source ? briefAreas(source) : [];
  const propertyHints = source
    ? Array.from(
        new Set([
          ...(source.property_interests ?? []),
          ...(source.pref_property_types ?? []),
          ...(source.pref_property_categories ?? []),
        ])
      )
    : [];

  return (
    <KeyboardAvoidingView
      testID="contact-detail-screen"
      style={{ flex: 1 }}
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={pull.refreshing}
            onRefresh={pull.onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {contact.status === 'pending_review' ? (
          <ReviewBanner
            contact={contact}
            onApproved={(outcome) => setCelebration({ contact, outcome })}
          />
        ) : null}
        <View style={styles.identity}>
          <ContactPhotoButton
            contact={contact}
            name={name}
            canEdit={canEditPhoto}
            onSaved={() => {
              queryClient.invalidateQueries({
                queryKey: ['contact', contact.id],
              });
              queryClient.invalidateQueries({ queryKey: ['contacts'] });
            }}
            onProblem={(message) =>
              showDialog({ title: 'Contact photo', message })
            }
          />
          <View style={styles.nameRow}>
            <Text
              style={[
                styles.name,
                { color: colors.text, fontFamily: f.extrabold },
              ]}
            >
              {name}
            </Text>
            <Pressable
              hitSlop={10}
              onPress={toggleFavorite}
              disabled={favoriting}
              accessibilityRole="button"
              accessibilityLabel={
                contact.is_favorite
                  ? `Remove ${name} from favourites`
                  : `Add ${name} to favourites`
              }
              accessibilityState={{ disabled: favoriting, busy: favoriting }}
            >
              <Ionicons
                name={contact.is_favorite ? 'star' : 'star-outline'}
                size={22}
                color={contact.is_favorite ? colors.warning : colors.textFaint}
              />
            </Pressable>
          </View>
          <View
            style={{
              flexDirection: 'row',
              gap: 6,
              flexWrap: 'wrap',
              justifyContent: 'center',
            }}
          >
            {contact.classification ? (
              <Tag label={contact.classification} color={clsColor} />
            ) : null}
            {contact.name_tag ? <Tag label={contact.name_tag} /> : null}
            {contact.lead_temp ? (
              <Tag
                label={leadTempLabel(contact.lead_temp) ?? contact.lead_temp}
                color={
                  leadTempColors[contact.lead_temp]?.[
                    dark ? 'dark' : 'light'
                  ] ?? colors.textMuted
                }
              />
            ) : null}
          </View>
          <Pressable
            onPress={() => setLanguageOpen(true)}
            disabled={savingLanguage}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Change the language messages to this contact go out in"
            accessibilityState={{
              disabled: savingLanguage,
              busy: savingLanguage,
            }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              borderRadius: radius.full,
              paddingHorizontal: 10,
              paddingVertical: 4,
              backgroundColor: isLanguageCode(contact.preferred_language)
                ? colors.primarySoft
                : colors.glass,
              borderWidth: 1,
              borderColor: isLanguageCode(contact.preferred_language)
                ? colors.primary
                : colors.glassBorder,
              opacity: savingLanguage ? 0.6 : 1,
            }}
          >
            <Ionicons
              name="language-outline"
              size={13}
              color={
                isLanguageCode(contact.preferred_language)
                  ? colors.primary
                  : colors.textMuted
              }
            />
            <Text
              style={{
                fontSize: 12,
                fontFamily: f.semibold,
                color: isLanguageCode(contact.preferred_language)
                  ? colors.primary
                  : colors.textMuted,
              }}
            >
              {isLanguageCode(contact.preferred_language)
                ? languageDisplay(contact.preferred_language)
                : `Language: account default (${accountDefaultDisplay})`}
            </Text>
            <Ionicons
              name="chevron-down"
              size={12}
              color={
                isLanguageCode(contact.preferred_language)
                  ? colors.primary
                  : colors.textFaint
              }
            />
          </Pressable>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.actionsStrip}
          contentContainerStyle={styles.actions}
        >
          {hasPhone(contact) ? (
            <>
              <ActionButton
                icon="call"
                label="Call"
                onPress={() => startCall(contact)}
              />
              <ActionButton
                icon="logo-whatsapp"
                label="WhatsApp"
                onPress={() => {
                  if (!needsWhatsAppPhoneChoice(contact)) {
                    openWelcomeWhatsApp(contact);
                    return;
                  }
                  // Asked once: the pick becomes the primary and is
                  // remembered, so the next tap goes straight through.
                  showDialog({
                    title: 'WhatsApp which number?',
                    message:
                      'Your pick becomes the primary number and is remembered.',
                    actions: [
                      ...contactPhoneNumbers(contact).map((phone) => ({
                        label:
                          phone === contact.phone
                            ? `${phone} · primary`
                            : phone,
                        onPress: async () => {
                          closeDialog();
                          await makePrimary(phone);
                          openWelcomeWhatsApp(contact, phone);
                        },
                      })),
                      {
                        label: 'Cancel',
                        variant: 'muted' as const,
                        onPress: closeDialog,
                      },
                    ],
                  });
                }}
              />
              <ActionButton
                icon="chatbubbles"
                label="Inbox"
                onPress={() => openConversation(contact.id)}
              />
              <ActionButton
                icon="swap-horizontal"
                label="To Engine"
                onPress={() => setMoveToEngineOpen(true)}
              />
              <ActionButton
                icon="globe-outline"
                label="Share Portal"
                onPress={() => setPortalInviteOpen(true)}
              />
              <ActionButton
                icon="key-outline"
                label="Portfolio Invite"
                onPress={() => {
                  setPortfolioInviteSide(null);
                  setPortfolioInviteOpen(true);
                }}
              />
              <ActionButton
                icon="person-add-outline"
                label="ConvoReal Invite"
                onPress={() => {
                  setPortfolioInviteSide('agent');
                  setPortfolioInviteOpen(true);
                }}
              />
              {contact.classification !== 'Agent' ? (
                <ActionButton
                  icon="paper-plane-outline"
                  label="Share Listings"
                  onPress={() => setShareListingsOpen(true)}
                />
              ) : null}
              {!BUYER_PREF_CLASSIFICATIONS.includes(
                contact.classification ?? 'Others'
              ) ? (
                <ActionButton
                  icon="clipboard-outline"
                  label="Ask Details"
                  onPress={() => setDetailsRequestOpen(true)}
                />
              ) : null}
            </>
          ) : null}
          {canMerge && contact.classification !== 'Agent' ? (
            <ActionButton
              icon="storefront-outline"
              label="Seller Page"
              onPress={() => setSellerPageOpen(true)}
            />
          ) : null}
          {BUYER_PREF_CLASSIFICATIONS.includes(
            contact.classification ?? 'Others'
          ) ? (
            <ActionButton
              icon="clipboard-outline"
              label="Requirements"
              onPress={() => setRequirementsOpen(true)}
            />
          ) : null}
          {contact.classification === 'Agent' ? (
            <>
              <ActionButton
                icon="paper-plane-outline"
                label="Share Inventory"
                onPress={() => setInventoryShareOpen(true)}
              />
              <ActionButton
                icon="map-outline"
                label="Journey"
                onPress={() =>
                  router.push(`/(app)/journey?contactId=${contact.id}`)
                }
              />
            </>
          ) : null}
        </ScrollView>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          ]}
        >
          {contact.phone ? (
            <InfoRow icon="call-outline" label="Phone" value={contact.phone} />
          ) : null}
          {contact.secondary_phones?.length ? (
            <OtherPhonesRow
              phones={contact.secondary_phones}
              onPress={(phone) =>
                showDialog({
                  title: phone,
                  actions: [
                    {
                      label: 'WhatsApp',
                      onPress: () => {
                        closeDialog();
                        openWelcomeWhatsApp(contact, phone);
                      },
                    },
                    {
                      label: 'Call',
                      onPress: () => {
                        closeDialog();
                        startCall({ ...contact, phone });
                      },
                    },
                    {
                      label: 'Make primary',
                      onPress: () => {
                        closeDialog();
                        void makePrimary(phone);
                      },
                    },
                    { label: 'Cancel', variant: 'muted', onPress: closeDialog },
                  ],
                })
              }
            />
          ) : null}
          {contact.email ? (
            <InfoRow icon="mail-outline" label="Email" value={contact.email} />
          ) : null}
          {contact.company ? (
            <InfoRow
              icon="business-outline"
              label="Company"
              value={contact.company}
            />
          ) : null}
          {contact.referrer ? (
            <InfoRow
              icon="person-add-outline"
              label="Reference"
              value={contact.referrer}
            />
          ) : null}
          <InfoRow
            icon="calendar-outline"
            label="Added"
            value={auditDateTime(contact.created_at)}
          />
          <InfoRow
            icon="time-outline"
            label="Modified"
            value={auditDateTime(contact.updated_at)}
          />
          {budget ? (
            <InfoRow icon="cash-outline" label="Budget" value={budget} />
          ) : null}
          {areaHints.length ? (
            <InfoRow
              icon="location-outline"
              label="Areas of interest"
              value={
                areaHints.join(', ') +
                (contact.strict_area_match ? ' · strict match' : '')
              }
            />
          ) : null}
          {propertyHints.length ? (
            <InfoRow
              icon="pricetags-outline"
              label="Property interests"
              value={propertyHints.join(', ')}
            />
          ) : null}
          {contact.min_roi ? (
            <InfoRow
              icon="trending-up-outline"
              label="Min ROI"
              value={`${contact.min_roi}%`}
            />
          ) : null}
          {(contact.requires_tenanted ?? contact.pref_requires_tenanted) ? (
            <InfoRow
              icon="business-outline"
              label="Occupancy"
              value="Already rented / pre-leased only"
            />
          ) : null}
          {source?.requirements ? (
            <InfoRow
              icon="list-outline"
              label="Requirements"
              value={source.requirements}
            />
          ) : null}
          <RecentNoteRow contactId={contact.id} />
          <BuysWithRow contactId={contact.id} />
        </View>

        {contact.classification &&
        ['Owner', 'Seller', 'Developer', 'Owner & Buyer', 'Agent'].includes(
          contact.classification
        ) ? (
          <AgentProperties
            contactId={contact.id}
            title={
              contact.classification === 'Agent'
                ? 'Showcase properties'
                : 'Managed properties'
            }
          />
        ) : null}
        {contact.classification &&
        ['Buyer', 'Agent', 'Owner & Buyer'].includes(contact.classification) ? (
          <InterestedProperties contact={contact} />
        ) : null}
        <ContactJourney
          contactId={contact.id}
          lastInquiredPropertyId={contact.last_inquired_property_id}
          showWhenEmpty={BUYER_PREF_CLASSIFICATIONS.includes(
            contact.classification ?? 'Others'
          )}
        />
        {contact.classification === 'Agent' ? (
          <AgentSchedule contact={contact} />
        ) : null}
        <ContactTags contactId={contact.id} />
        <AgentNotes
          contactId={contact.id}
          title={contact.classification === 'Agent' ? 'Agent notes' : 'Notes'}
          onComposerFocus={() => {
            setTimeout(
              () => scrollRef.current?.scrollToEnd({ animated: true }),
              250
            );
          }}
        />

        <Text
          style={{ fontSize: 12, color: colors.textFaint, textAlign: 'center' }}
        >
          {contact.classification === 'Agent'
            ? 'Tap Edit above to update their details and requirements.'
            : 'Tap Edit above to update budget, areas and buyer preferences.'}
        </Text>

        {canMerge ? (
          <Pressable
            onPress={() => setMergeOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={`Merge ${name} with another contact`}
            style={({ pressed }) => [
              styles.mergeContact,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.primary,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Ionicons
              name="git-merge-outline"
              size={17}
              color={colors.primary}
            />
            <Text
              style={{
                fontSize: 14,
                fontFamily: f.bold,
                color: colors.primary,
              }}
            >
              Merge with another contact
            </Text>
          </Pressable>
        ) : null}

        <Pressable
          onPress={canDelete ? confirmDelete : explainCannotDelete}
          disabled={deleting}
          accessibilityRole="button"
          accessibilityLabel={
            canDelete ? `Delete ${name}` : `Why ${name} cannot be deleted`
          }
          accessibilityState={{ disabled: deleting, busy: deleting }}
          style={({ pressed }) => [
            styles.deleteContact,
            {
              backgroundColor: canDelete ? colors.dangerSoft : colors.glass,
              borderColor: canDelete ? colors.danger : colors.glassBorder,
              opacity: deleting ? 0.55 : pressed ? 0.85 : 1,
            },
          ]}
        >
          <Ionicons
            name="trash-outline"
            size={16}
            color={canDelete ? colors.danger : colors.textFaint}
          />
          <Text
            style={{
              fontSize: 14,
              fontFamily: f.bold,
              color: canDelete ? colors.danger : colors.textFaint,
            }}
          >
            {deleting ? 'Deleting…' : 'Delete contact'}
          </Text>
        </Pressable>
      </ScrollView>
      <ApproveCelebration
        celebration={celebration}
        onClose={() => setCelebration(null)}
      />
      <MoveToEngineSheet
        visible={moveToEngineOpen}
        onClose={() => setMoveToEngineOpen(false)}
        contact={contact}
      />
      <ContactMergeSheet
        key={contact.id}
        visible={mergeOpen}
        contact={contact}
        onClose={() => setMergeOpen(false)}
        onMerged={(targetId) => {
          setMergeOpen(false);
          void Promise.all([
            queryClient.invalidateQueries({ queryKey: ['contacts'] }),
            queryClient.invalidateQueries({ queryKey: ['contact-counts'] }),
            queryClient.invalidateQueries({ queryKey: ['contact', targetId] }),
            queryClient.invalidateQueries({ queryKey: ['conversations'] }),
          ]);
          if (targetId !== contact.id) {
            queryClient.removeQueries({ queryKey: ['contact', contact.id] });
            router.replace({
              pathname: '/(app)/contact/[id]',
              params: { id: targetId },
            });
          }
        }}
      />
      {contact.classification === 'Agent' ? (
        <AgentInventoryShareSheet
          visible={inventoryShareOpen}
          onClose={() => setInventoryShareOpen(false)}
          contact={contact}
        />
      ) : null}
      {hasPhone(contact) && contact.classification !== 'Agent' ? (
        <ShowcaseShareSheet
          key={shareListingsOpen ? contact.id : 'closed'}
          visible={shareListingsOpen}
          onClose={() => setShareListingsOpen(false)}
          portfolioContact={contact}
        />
      ) : null}
      <OptionSheet
        visible={languageOpen}
        onClose={() => setLanguageOpen(false)}
        title="Language for messages"
        groups={[
          {
            options: [
              `${FOLLOW_ACCOUNT_DEFAULT_LABEL} (${accountDefaultDisplay})`,
              ...LANGUAGE_CODES.map(languageDisplay),
            ],
          },
        ]}
        selected={[
          isLanguageCode(contact.preferred_language)
            ? languageDisplay(contact.preferred_language)
            : `${FOLLOW_ACCOUNT_DEFAULT_LABEL} (${accountDefaultDisplay})`,
        ]}
        onChange={([picked]) =>
          void setContactLanguage(languageFromDisplay(picked))
        }
      />
      {hasPhone(contact) ? (
        <PortalInviteSheet
          visible={portalInviteOpen}
          onClose={() => setPortalInviteOpen(false)}
          contact={contact}
          onSent={() => {
            void queryClient.invalidateQueries({
              queryKey: ['contact', contact.id],
            });
            void queryClient.invalidateQueries({
              queryKey: ['contact-notes', contact.id],
            });
          }}
        />
      ) : null}
      {canMerge && contact.classification !== 'Agent' ? (
        <SellerPageSheet
          visible={sellerPageOpen}
          onClose={() => setSellerPageOpen(false)}
          contact={contact}
        />
      ) : null}
      {hasPhone(contact) ? (
        <PortfolioInviteSheet
          key={portfolioInviteSide ?? 'portfolio'}
          initialSide={portfolioInviteSide}
          visible={portfolioInviteOpen}
          onClose={() => setPortfolioInviteOpen(false)}
          contact={contact}
          onSent={() => {
            void queryClient.invalidateQueries({
              queryKey: ['contact', contact.id],
            });
            void queryClient.invalidateQueries({
              queryKey: ['contact-notes', contact.id],
            });
          }}
        />
      ) : null}
      {!BUYER_PREF_CLASSIFICATIONS.includes(
        contact.classification ?? 'Others'
      ) ? (
        <OwnerDetailsRequestSheet
          visible={detailsRequestOpen}
          onClose={() => setDetailsRequestOpen(false)}
          contact={contact}
        />
      ) : null}
      {BUYER_PREF_CLASSIFICATIONS.includes(
        contact.classification ?? 'Others'
      ) ? (
        <ContactRequirementsSheet
          key={`${contact.id}-${requirementsOpen}`}
          visible={requirementsOpen}
          onClose={() => setRequirementsOpen(false)}
          contact={contact}
          onChanged={() => {
            void queryClient.invalidateQueries({
              queryKey: ['contact', contact.id],
            });
          }}
        />
      ) : null}
      <AppDialog {...screenDialogProps} />
      <AppDialog {...callLogProps} />
    </KeyboardAvoidingView>
  );
}

/**
 * Web parity: contacts arriving from portals/imports land as
 * pending_review; approving flips them active and auto-sends the
 * inquired property's details via WhatsApp (contact-detail-view's
 * approveContact + sendPropertyDetailsHelper).
 */
function ReviewBanner({
  contact,
  onApproved,
}: {
  contact: Contact;
  onApproved: (outcome: ApproveOutcome) => void;
}) {
  const { colors, fonts: f } = useTheme();
  const [busy, setBusy] = useState(false);
  const { show, close, dialogProps } = useAppDialog();

  // Portal leads are matched by scoring the enquiry against inventory
  // when the ad itself isn't mapped yet, and a scorer can be wrong. This
  // is how the agent says so before approving sends the lead the details
  // of a listing they never asked about.
  function confirmWrongListing(propertyId: string) {
    show({
      title: 'Not this listing?',
      message:
        'The listing will be un-tagged from this lead. Map the portal ad below to the right one and every future enquiry on it lands correctly.',
      actions: [
        { label: 'Keep it', variant: 'muted', onPress: close },
        {
          label: 'Un-tag',
          variant: 'destructive',
          onPress: async () => {
            close();
            try {
              await apiFetch(
                `/api/contacts/${contact.id}/inquiries/${propertyId}`,
                {
                  method: 'DELETE',
                }
              );
              haptic.success();
              queryClient.invalidateQueries({
                queryKey: ['contact', contact.id],
              });
              queryClient.invalidateQueries({
                queryKey: ['interested-properties', contact.id],
              });
              queryClient.invalidateQueries({ queryKey: ['contacts'] });
            } catch (e) {
              haptic.warn();
              show({
                title: 'Could not un-tag',
                message: friendlyError(
                  e instanceof ApiError ? e.message : 'Try again.'
                ),
              });
            }
          },
        },
      ],
    });
  }

  async function approve(lead: Contact, propertyId?: string) {
    setBusy(true);
    const result = await approveAndSendDetails(lead, propertyId);
    setBusy(false);
    if (!result.ok) {
      haptic.warn();
      show({
        title: 'Could not approve',
        message: friendlyError(result.error ?? 'Try again.'),
      });
      return;
    }
    if (result.alreadyApproved) {
      show({
        title: 'Already approved',
        message: `${lead.name || 'This lead'} is approved. Check the chat to see whether the property details went out before sending them again.`,
      });
    } else {
      onApproved(result);
    }
    queryClient.invalidateQueries({ queryKey: ['contact', contact.id] });
    queryClient.invalidateQueries({ queryKey: ['contacts'] });
    queryClient.invalidateQueries({ queryKey: ['contact-counts'] });
    queryClient.invalidateQueries({
      queryKey: ['interested-properties', contact.id],
    });
  }
  const approval = useApproveListingPrompt(approve);

  return (
    <View
      style={[
        styles.reviewBanner,
        { backgroundColor: colors.warningSoft, borderColor: colors.warning },
      ]}
    >
      <View style={styles.reviewTop}>
        <PulseRing size={26} color={colors.warning}>
          <View
            style={{
              width: 26,
              height: 26,
              borderRadius: 13,
              backgroundColor: colors.warning,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons
              name="hourglass-outline"
              size={14}
              color={colors.onWarning}
            />
          </View>
        </PulseRing>
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{
              fontSize: 13.5,
              fontFamily: f.bold,
              color: colors.warning,
            }}
          >
            Needs review
          </Text>
          <Text
            style={{ fontSize: 12, color: colors.textMuted }}
            numberOfLines={2}
          >
            From {contact.referrer || contact.source || 'an external source'} —
            approve to move it into your active contacts
            {contact.last_inquired_property_id
              ? ' and send them the details below'
              : ''}
            .
          </Text>
        </View>
        <Pressable
          onPress={() => approval.requestApprove(contact)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Approve contact"
          style={[
            styles.approveButton,
            { backgroundColor: colors.warning, opacity: busy ? 0.6 : 1 },
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={colors.onWarning} />
          ) : (
            <>
              <Ionicons name="checkmark" size={16} color={colors.onWarning} />
              <Text
                style={{
                  fontSize: 13.5,
                  fontFamily: f.bold,
                  color: colors.onWarning,
                }}
              >
                Approve
              </Text>
            </>
          )}
        </Pressable>
      </View>
      {contact.last_inquired_property_id ? (
        <ContactedProperty
          propertyId={contact.last_inquired_property_id}
          onWrongListing={() =>
            confirmWrongListing(contact.last_inquired_property_id!)
          }
        />
      ) : null}
      <PortalAdMapping contact={contact} />
      <AppDialog {...dialogProps} />
      {approval.element}
    </View>
  );
}

/**
 * The portal ad this lead quoted, and the agent's one-time assertion of
 * which listing it is. Until that pair exists in property_portal_listings
 * the webhook can only score the enquiry against inventory; once it does,
 * every later lead on the same ad resolves exactly — and asserting it
 * settles the ones already waiting.
 */
function PortalAdMapping({ contact }: { contact: Contact }) {
  const { colors, fonts: f } = useTheme();
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const { show, dialogProps } = useAppDialog();
  const portal = contact.lead_portal;
  const listingId = contact.lead_portal_listing_id;

  const { data: mapped } = useQuery({
    queryKey: ['portal-ad-link', portal, listingId],
    enabled: Boolean(portal && listingId),
    queryFn: async () => {
      const { data: primary, error } = await supabase
        .from('property_portal_listings')
        .select('property_id, properties(title)')
        .eq('portal', portal!)
        .eq('portal_listing_id', listingId!)
        .maybeSingle();
      if (error) throw error;
      if (primary) {
        return primary as unknown as {
          property_id: string;
          properties: { title: string } | null;
        };
      }
      const { data: alias, error: aliasError } = await supabase
        .from('property_portal_listing_aliases')
        .select('property_id, properties(title)')
        .eq('portal', portal!)
        .eq('portal_listing_id', listingId!)
        .maybeSingle();
      if (aliasError) throw aliasError;
      return alias as {
        property_id: string;
        properties: { title: string } | null;
      } | null;
    },
  });

  if (!portal || !listingId) return null;

  const portalLabel = contact.source || portal;

  async function mapTo(propertyId: string) {
    setPicking(false);
    setBusy(true);
    try {
      const data = await mapPortalAd(contact.id, propertyId, {
        portal: portal!,
        portalListingId: listingId!,
      });
      haptic.success();
      const others = (data.taggedContacts ?? 1) - 1;
      show({
        title: 'Ad mapped',
        message:
          `${portalLabel} ad ${listingId} is now "${data.propertyTitle}". New enquiries on it match ` +
          `automatically.` +
          (others > 0
            ? ` ${others} lead${others === 1 ? '' : 's'} already waiting moved across too.`
            : ''),
      });
    } catch (e) {
      haptic.warn();
      show({
        title: 'Could not map the ad',
        message: friendlyError(
          e instanceof ApiError ? e.message : 'Try again.'
        ),
      });
    } finally {
      setBusy(false);
      queryClient.invalidateQueries({ queryKey: ['contact', contact.id] });
      queryClient.invalidateQueries({
        queryKey: ['portal-ad-link', portal, listingId],
      });
      queryClient.invalidateQueries({
        queryKey: ['interested-properties', contact.id],
      });
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
      queryClient.invalidateQueries({ queryKey: ['unmapped-portal-ads'] });
    }
  }

  // The correction: the ad was mapped to the wrong listing. Releasing
  // the id also drops the tags that mapping applied, so the ad and the
  // leads waiting on it come back together (web parity).
  async function unmap() {
    setBusy(true);
    try {
      const { data } = await apiFetch<{
        data: { untaggedContacts: number };
      }>(`/api/contacts/${contact.id}/portal-link`, { method: 'DELETE' });
      haptic.success();
      const others = data.untaggedContacts - 1;
      show({
        title: 'Ad unmapped',
        message:
          `${portalLabel} ad ${listingId} is free again — map it to the right listing.` +
          (others > 0
            ? ` ${others} other lead${others === 1 ? '' : 's'} untagged too.`
            : ''),
      });
      queryClient.invalidateQueries({ queryKey: ['contact', contact.id] });
      queryClient.invalidateQueries({
        queryKey: ['portal-ad-link', portal, listingId],
      });
      queryClient.invalidateQueries({
        queryKey: ['interested-properties', contact.id],
      });
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
    } catch (e) {
      haptic.warn();
      show({
        title: 'Could not unmap the ad',
        message: friendlyError(
          e instanceof ApiError ? e.message : 'Try again.'
        ),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View
      style={[
        styles.portalAdRow,
        {
          backgroundColor: colors.surfaceRaised,
          borderColor: colors.glassBorder,
        },
      ]}
    >
      <Ionicons
        name={mapped ? 'link' : 'help-circle-outline'}
        size={16}
        color={mapped ? colors.success : colors.warning}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          style={{ fontSize: 12.5, fontFamily: f.bold, color: colors.text }}
          numberOfLines={1}
        >
          {portalLabel} ad {listingId}
        </Text>
        <Text style={{ fontSize: 11.5, color: colors.textMuted }}>
          {mapped
            ? `Mapped to ${mapped.properties?.title ?? 'a listing'} — enquiries on it match automatically.`
            : 'Not mapped yet. Say which listing this ad is and every future enquiry on it matches exactly.'}
        </Text>
      </View>
      {mapped ? (
        <Pressable
          onPress={() => {
            haptic.tap();
            unmap();
          }}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`Unmap ${portalLabel} ad ${listingId} — wrong listing`}
          style={[
            styles.mapAdButton,
            { borderColor: colors.danger, opacity: busy ? 0.6 : 1 },
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={colors.danger} />
          ) : (
            <Text
              style={{
                fontSize: 12,
                fontFamily: f.bold,
                color: colors.danger,
              }}
            >
              Unmap
            </Text>
          )}
        </Pressable>
      ) : (
        <Pressable
          onPress={() => {
            haptic.tap();
            setPicking(true);
          }}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`Map ${portalLabel} ad ${listingId} to a listing`}
          style={[
            styles.mapAdButton,
            { borderColor: colors.primary, opacity: busy ? 0.6 : 1 },
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Text
              style={{
                fontSize: 12,
                fontFamily: f.bold,
                color: colors.primary,
              }}
            >
              Map
            </Text>
          )}
        </Pressable>
      )}
      <PropertyPicker
        visible={picking}
        excludeIds={[]}
        onClose={() => setPicking(false)}
        onSelect={mapTo}
      />
      <AppDialog {...dialogProps} />
    </View>
  );
}

/** The listing the lead contacted about — shown in the review banner so
 *  the agent sees the inquiry before approving (web parity). */
function ContactedProperty({
  propertyId,
  onWrongListing,
}: {
  propertyId: string;
  onWrongListing: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const { data: property } = useQuery({
    queryKey: ['contacted-property', propertyId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('properties')
        .select('id, title, location, images')
        .eq('id', propertyId)
        .maybeSingle();
      if (error) throw error;
      return data as Pick<
        Property,
        'id' | 'title' | 'location' | 'images'
      > | null;
    },
  });
  if (!property) return null;

  return (
    <Pressable
      onPress={() => router.push(`/(app)/property/${property.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`Contacted about ${property.title}`}
      style={[
        styles.contactedProperty,
        {
          backgroundColor: colors.surfaceRaised,
          borderColor: colors.glassBorder,
        },
      ]}
    >
      {property.images?.[0] ? (
        <Image
          source={{ uri: storagePublicUrl(property.images[0]) }}
          style={styles.contactedThumb}
        />
      ) : (
        <View
          style={[
            styles.contactedThumb,
            {
              backgroundColor: colors.surfaceSunken,
              alignItems: 'center',
              justifyContent: 'center',
            },
          ]}
        >
          <Ionicons name="home-outline" size={18} color={colors.textFaint} />
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          style={{
            fontSize: 10.5,
            fontFamily: f.bold,
            color: colors.warning,
            letterSpacing: 0.3,
          }}
        >
          CONTACTED ABOUT
        </Text>
        <Text
          style={{ fontSize: 13.5, fontFamily: f.bold, color: colors.text }}
          numberOfLines={1}
        >
          {property.title}
        </Text>
        {property.location ? (
          <Text
            style={{ fontSize: 12, color: colors.textMuted }}
            numberOfLines={1}
          >
            {property.location}
          </Text>
        ) : null}
        <Pressable
          onPress={onWrongListing}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="This is the wrong listing — un-tag it"
          style={{ alignSelf: 'flex-start' }}
        >
          <Text
            style={{ fontSize: 11.5, fontFamily: f.bold, color: colors.danger }}
          >
            Wrong listing?
          </Text>
        </Pressable>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
    </Pressable>
  );
}

async function openConversation(contactId: string) {
  const { data } = await supabase
    .from('conversations')
    .select('id')
    .eq('contact_id', contactId)
    .order('last_message_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (data?.id) {
    router.push(`/(app)/conversation/${data.id}`);
  }
}

function ContactEditor({
  contact,
  onDone,
  onDirtyChange,
}: {
  contact: Contact;
  onDone: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { colors, dark, fonts: f } = useTheme();
  const headerHeight = useHeaderHeight();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const onScroll = useKeyboardReveal(scrollRef);
  const source = resolveRequirementSource(contact);
  const [name, setName] = useState(contact.name ?? '');
  const [salutation, setSalutation] = useState(contact.salutation ?? '');
  const [secondName, setSecondName] = useState(contact.second_name ?? '');
  const [nameTag, setNameTag] = useState(contact.name_tag ?? '');
  const [primaryPhone, setPrimaryPhone] = useState(contact.phone ?? '');
  const [secondaryPhones, setSecondaryPhones] = useState<string[]>(
    contact.secondary_phones ?? []
  );
  const [email, setEmail] = useState(contact.email ?? '');
  const [company, setCompany] = useState(contact.company ?? '');
  const [referrer, setReferrer] = useState(contact.referrer ?? '');
  const [requirements, setRequirements] = useState(source.requirements ?? '');
  const session = useAuthStore((s) => s.session);
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const {
    data: recentNote,
    isSuccess: recentNoteLoaded,
    isError: recentNoteFailed,
  } = useRecentNote(contact.id);
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const notes = notesDraft ?? recentNote?.note_text ?? '';
  const [classification, setClassification] = useState<
    Classification | undefined
  >(CLASSIFICATIONS.find((value) => value === contact.classification));
  const [leadTemp, setLeadTemp] = useState<string | null>(
    contact.lead_temp ?? null
  );
  const [openedBrief] = useState(() => (source === contact ? contact : null));
  const openedBudget = briefBudget(source);
  const initialMinBudget = rupeesToBudgetAmount(openedBudget.min);
  const initialMaxBudget = rupeesToBudgetAmount(openedBudget.max);
  const [minBudget, setMinBudget] = useState(initialMinBudget.amount);
  const [minBudgetUnit, setMinBudgetUnit] = useState<BudgetUnit>(
    initialMinBudget.unit
  );
  const [maxBudget, setMaxBudget] = useState(initialMaxBudget.amount);
  const [maxBudgetUnit, setMaxBudgetUnit] = useState<BudgetUnit>(
    initialMaxBudget.unit
  );
  const [noBudget, setNoBudget] = useState(Boolean(source.no_budget));
  const [listingTypes, setListingTypes] = useState<string[]>(
    source.pref_listing_types ?? []
  );
  const [areas, setAreas] = useState<string[]>(() => briefAreas(source));
  const [areasGeo, setAreasGeo] = useState<AreaOfInterestGeo[]>(
    contact.areas_of_interest_geo ?? []
  );
  const [strictArea, setStrictArea] = useState(
    Boolean(contact.strict_area_match)
  );
  const [propertyInterests, setPropertyInterests] = useState<string[]>([
    ...(source.property_interests ?? []),
    ...(source.pref_property_types ?? []),
    ...(source.pref_property_categories ?? []),
  ]);
  const [minRoi, setMinRoi] = useState(
    contact.min_roi != null ? String(contact.min_roi) : ''
  );
  const [requiresTenanted, setRequiresTenanted] = useState(
    contact.requires_tenanted ?? contact.pref_requires_tenanted ?? false
  );
  const [updateChannel, setUpdateChannel] = useState<UpdateChannelValue | null>(
    UPDATE_CHANNEL_OPTIONS.find(
      (option) => option.value === contact.preferred_update_channel
    )?.value ?? null
  );
  const [askedChannel, setAskedChannel] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const countryCode = useAccountCountryCode();
  const hints = phoneHints(countryCode);

  const snapshot = JSON.stringify([
    name,
    salutation,
    secondName,
    nameTag,
    primaryPhone,
    secondaryPhones,
    email,
    company,
    referrer,
    requirements,
    notesDraft,
    classification,
    leadTemp,
    minBudget,
    minBudgetUnit,
    maxBudget,
    maxBudgetUnit,
    noBudget,
    listingTypes,
    areas,
    areasGeo,
    strictArea,
    propertyInterests,
    minRoi,
    requiresTenanted,
    updateChannel,
  ]);
  const [initialSnapshot] = useState(snapshot);
  const dirty = snapshot !== initialSnapshot;
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  function fail(message: string) {
    haptic.warn();
    setError(message);
  }

  const showPrefs = Boolean(
    classification && BUYER_PREF_CLASSIFICATIONS.includes(classification)
  );

  function toggleInterest(option: string) {
    setPropertyInterests((prev) =>
      prev.includes(option)
        ? prev.filter((o) => o !== option)
        : [...prev, option]
    );
  }

  async function save() {
    const cleanEmail = email.trim();
    if (cleanEmail && !/^\S+@\S+\.\S+$/.test(cleanEmail)) {
      fail(
        'That email address doesn\u2019t look right \u2014 check it and try again.'
      );
      return;
    }
    // Blank rows are just an unused "Add another number" tap, so they drop
    // silently; anything actually typed has to be a usable number, since a
    // half-entered one would be saved and later messaged.
    const typedPhones = secondaryPhones.map((p) => p.trim()).filter(Boolean);
    const normalizedPhones: string[] = [];
    for (const entry of typedPhones) {
      const normalized = contactPhone(entry, countryCode);
      if (!normalized) {
        fail(hints.invalid(entry));
        return;
      }
      if (normalized === primaryPhone || normalizedPhones.includes(normalized))
        continue;
      normalizedPhones.push(normalized);
    }
    const minBudgetValue = noBudget
      ? null
      : budgetToRupees(minBudget, minBudgetUnit);
    const maxBudgetValue = noBudget
      ? null
      : budgetToRupees(maxBudget, maxBudgetUnit);
    const budgetError = budgetRangeError(minBudgetValue, maxBudgetValue);
    if (budgetError) {
      fail(budgetError);
      return;
    }
    setSaving(true);
    setError(null);
    const { data: saved, error: updateError } = await supabase
      .from('contacts')
      .update({
        name: name.trim() || null,
        salutation: salutation || null,
        second_name: secondName.trim() || null,
        name_tag: nameTag.trim() || null,
        phone: primaryPhone.trim() || null,
        secondary_phones: normalizedPhones,
        ...(primaryPhone.trim() && primaryPhone.trim() !== contact.phone
          ? { whatsapp_phone_confirmed_at: new Date().toISOString() }
          : {}),
        email: email.trim() || null,
        company: company.trim() || null,
        ...referrerFields(contact, referrer),
        requirements: requirements.trim() || null,
        classification: classification ?? null,
        lead_temp: leadTemp,
        min_budget: minBudgetValue,
        max_budget: maxBudgetValue,
        no_budget: noBudget,
        pref_listing_types: listingTypes,
        areas_of_interest: areas,
        // Drop coordinates for any area no longer in the list (web parity).
        areas_of_interest_geo: areasGeo.filter((g) =>
          areas.some(
            (a) => a.trim().toLowerCase() === g.name.trim().toLowerCase()
          )
        ),
        ...(openedBrief
          ? briefPrefPatch(
              openedBrief,
              {
                areas,
                minBudget: minBudgetValue,
                maxBudget: maxBudgetValue,
                noBudget,
              },
              contact
            )
          : {}),
        strict_area_match: strictArea,
        property_interests: propertyInterests,
        min_roi: parseAmount(minRoi),
        requires_tenanted: requiresTenanted,
        preferred_update_channel: updateChannel,
      })
      .eq('id', contact.id)
      .select('id');
    if (updateError || !saved?.length) {
      setSaving(false);
      haptic.warn();
      setError(
        updateError
          ? friendlyError(updateError.message)
          : 'That contact is no longer there. Go back and reopen it.'
      );
      return;
    }
    const write =
      recentNoteLoaded && notesDraft !== null
        ? noteWrite(recentNote ?? null, notesDraft)
        : ({ kind: 'none' } as const);
    let noteError: string | null = null;
    if (write.kind === 'insert') {
      if (!session || !accountId) {
        noteError = 'Your session has expired. Sign in again to save the note.';
      } else {
        const { error } = await supabase.from('contact_notes').insert({
          contact_id: contact.id,
          user_id: session.user.id,
          account_id: accountId,
          note_text: write.text,
        });
        noteError = error ? error.message : null;
      }
    } else if (write.kind === 'update') {
      const { data: rows, error } = await supabase
        .from('contact_notes')
        .update({ note_text: write.text })
        .eq('id', write.id)
        .select('id');
      noteError = error
        ? error.message
        : rows?.length
          ? null
          : 'That note is no longer there.';
    } else if (write.kind === 'delete') {
      const { error } = await supabase
        .from('contact_notes')
        .delete()
        .eq('id', write.id)
        .select('id');
      noteError = error ? error.message : null;
    }
    setSaving(false);
    if (write.kind !== 'none') {
      queryClient.invalidateQueries({
        queryKey: ['contact-recent-note', contact.id],
      });
      queryClient.invalidateQueries({
        queryKey: ['contact-notes', contact.id],
      });
    }
    if (noteError) {
      haptic.warn();
      queryClient.invalidateQueries({ queryKey: ['contact', contact.id] });
      setError(
        `Details saved, but the note was not: ${friendlyError(noteError)}`
      );
      return;
    }
    haptic.success();
    queryClient.invalidateQueries({ queryKey: ['contact', contact.id] });
    queryClient.invalidateQueries({ queryKey: ['contacts'] });
    queryClient.invalidateQueries({ queryKey: ['conversations'] });
    queryClient.invalidateQueries({ queryKey: ['agents-directory'] });
    onDone();
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        <View style={{ gap: spacing.sm }}>
          <SectionLabel text="Title" style={{ color: colors.textMuted }} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {(['Mr.', 'Mrs.'] as const).map((option) => {
              const selected = salutation === option;
              return (
                <Pressable
                  key={option}
                  accessibilityRole="radio"
                  accessibilityLabel={option}
                  accessibilityState={{ selected, checked: selected }}
                  hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                  onPress={() => {
                    haptic.tap();
                    setSalutation(selected ? '' : option);
                  }}
                  style={{
                    minHeight: 40,
                    justifyContent: 'center',
                    borderWidth: 1,
                    borderColor: selected ? colors.primary : colors.border,
                    backgroundColor: selected
                      ? colors.primarySoft
                      : colors.surface,
                    borderRadius: 10,
                    paddingHorizontal: spacing.lg,
                    paddingVertical: spacing.sm,
                  }}
                >
                  <Text
                    style={{
                      color: selected ? colors.primary : colors.text,
                      fontWeight: '700',
                    }}
                  >
                    {option}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        <TextField
          label="Name"
          value={name}
          onChangeText={setName}
          placeholder="First name"
        />
        <TextField
          label="Second Name"
          value={secondName}
          onChangeText={setSecondName}
          placeholder="Surname"
        />
        <TextField
          label="Name Tag"
          value={nameTag}
          onChangeText={setNameTag}
          placeholder='Short qualifier, e.g. "Bank DSA"'
        />
        {/* The primary is the number every WhatsApp path addresses. The
            extra numbers (a second mobile, a WhatsApp-only number) can be
            swapped into its place with the arrow. */}
        <View style={{ gap: spacing.sm }}>
          <SectionLabel
            text="Other numbers"
            style={{ color: colors.textMuted }}
          />
          <Text
            style={{
              fontSize: 11.5,
              color: colors.textFaint,
              marginTop: -spacing.xs,
            }}
          >
            Primary: {primaryPhone || '\u2014'}
          </Text>
          {secondaryPhones.map((value, idx) => (
            <View
              key={idx}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.sm,
              }}
            >
              <View style={{ flex: 1 }}>
                <TextField
                  value={value}
                  onChangeText={(next) =>
                    setSecondaryPhones((prev) =>
                      prev.map((p, i) => (i === idx ? next : p))
                    )
                  }
                  placeholder={hints.international}
                  keyboardType="phone-pad"
                  autoCapitalize="none"
                />
              </View>
              <Pressable
                hitSlop={10}
                onPress={() => {
                  const candidate = contactPhone(value, countryCode);
                  if (!candidate) {
                    fail(hints.invalid(value));
                    return;
                  }
                  haptic.tap();
                  setError(null);
                  const next = promotePhone(
                    { phone: primaryPhone, secondary_phones: secondaryPhones },
                    candidate
                  );
                  setPrimaryPhone(next.phone);
                  setSecondaryPhones(next.secondary_phones);
                }}
                accessibilityRole="button"
                accessibilityLabel="Make this the primary number"
              >
                <Ionicons
                  name="arrow-up-circle-outline"
                  size={22}
                  color={colors.primary}
                />
              </Pressable>
              <Pressable
                hitSlop={10}
                onPress={() => {
                  haptic.tap();
                  setSecondaryPhones((prev) =>
                    prev.filter((_, i) => i !== idx)
                  );
                }}
                accessibilityRole="button"
                accessibilityLabel={`Remove number ${idx + 1}`}
              >
                <Ionicons
                  name="close-circle-outline"
                  size={22}
                  color={colors.textMuted}
                />
              </Pressable>
            </View>
          ))}
          <Pressable
            onPress={() => {
              haptic.tap();
              setSecondaryPhones((prev) => [...prev, '']);
            }}
            accessibilityRole="button"
            accessibilityLabel="Add another number"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
          >
            <Ionicons
              name="add-circle-outline"
              size={18}
              color={colors.primary}
            />
            <Text
              style={{
                fontSize: 13.5,
                fontFamily: f.semibold,
                color: colors.primary,
              }}
            >
              Add another number
            </Text>
          </Pressable>
        </View>

        <TextField
          label="Email"
          value={email}
          onChangeText={setEmail}
          placeholder="email@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <TextField
          label="Company"
          value={company}
          onChangeText={setCompany}
          placeholder="Company"
        />
        <TextField
          label="Reference"
          value={referrer}
          onChangeText={setReferrer}
          placeholder="Who referred them?"
          autoCapitalize="words"
        />
        <TextField
          label="Requirements"
          value={requirements}
          onChangeText={setRequirements}
          placeholder="What are they looking for?"
          multiline
        />
        <TextField
          label="Notes"
          value={notes}
          onChangeText={setNotesDraft}
          editable={recentNoteLoaded}
          placeholder={
            recentNoteLoaded
              ? 'Add any notes about the contact'
              : recentNoteFailed
                ? 'Notes could not load \u2014 reopen the contact to edit them'
                : 'Loading notes\u2026'
          }
          multiline
        />

        <View style={{ gap: spacing.sm }}>
          <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
            Classification
          </Text>
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
          >
            {CLASSIFICATIONS.map((c) => {
              const active = classification === c;
              const hue = classificationColors[c]?.[dark ? 'dark' : 'light'];
              return (
                <Pressable
                  key={c}
                  onPress={() => setClassification(active ? undefined : c)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: radius.full,
                    backgroundColor: active
                      ? colors.primarySoft
                      : colors.surface,
                    borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
                    borderColor: active ? colors.primary : colors.border,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontFamily: f.semibold,
                      color: active
                        ? colors.primary
                        : (hue ?? colors.textMuted),
                    }}
                  >
                    {c}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ gap: spacing.sm }}>
          <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
            Lead Temperature / Status
          </Text>
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
          >
            <ChoiceChip
              testID="contact-lead-temp-none"
              label={LEAD_TEMP_NONE_LABEL}
              selected={!leadTemp}
              onPress={() => setLeadTemp(null)}
            />
            {LEAD_TEMP_OPTIONS.map((option) => (
              <ChoiceChip
                key={option.value}
                testID={`contact-lead-temp-${option.value.toLowerCase().replace(/ /g, '-')}`}
                label={option.label}
                selected={leadTemp === option.value}
                onPress={() => setLeadTemp(option.value)}
              />
            ))}
          </View>
        </View>

        <View style={{ gap: spacing.sm }}>
          <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
            Preferred update channel
          </Text>
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
          >
            {UPDATE_CHANNEL_OPTIONS.map((opt) => {
              const active = updateChannel === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => setUpdateChannel(active ? null : opt.value)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: radius.full,
                    backgroundColor: active
                      ? colors.primarySoft
                      : colors.surface,
                    borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
                    borderColor: active ? colors.primary : colors.border,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontFamily: f.semibold,
                      color: active ? colors.primary : colors.textMuted,
                    }}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={[styles.hint, { color: colors.textFaint }]}>
            How announcements and reminders reach them. Nothing selected lets
            each send pick its own default.
          </Text>
          <Pressable
            onPress={async () => {
              try {
                await apiFetch(
                  `/api/contacts/${contact.id}/ask-update-channel`,
                  {
                    method: 'POST',
                  }
                );
                haptic.success();
                setAskedChannel(true);
                setError(null);
              } catch (err) {
                haptic.warn();
                setError(
                  err instanceof Error
                    ? friendlyError(err.message)
                    : 'Failed to send'
                );
              }
            }}
            accessibilityRole="button"
            accessibilityLabel="Ask them on WhatsApp"
          >
            <Text
              style={{
                fontSize: 12.5,
                fontFamily: f.semibold,
                color: colors.primary,
              }}
            >
              {askedChannel
                ? 'Asked ✓ — their tap sets it automatically'
                : 'Ask them on WhatsApp instead →'}
            </Text>
          </Pressable>
        </View>

        <DoNotContactField
          contactId={contact.id}
          enabled={contact.do_not_contact}
          reason={contact.do_not_contact_reason}
        />

        <BlockContactField contactId={contact.id} />

        <AlertsConsentField
          contactId={contact.id}
          consent={contact.buyer_alerts_consent}
        />

        {showPrefs ? (
          <View style={{ gap: spacing.md, marginTop: spacing.sm }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
              Buyer preferences
            </Text>

            <View style={{ gap: spacing.sm }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                Looking to
              </Text>
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: spacing.sm,
                }}
              >
                {LISTING_INTENT_OPTIONS.map((opt) => {
                  const active =
                    listingTypes.length === opt.value.length &&
                    opt.value.every((v) => listingTypes.includes(v));
                  return (
                    <Pressable
                      key={opt.label}
                      onPress={() => setListingTypes(active ? [] : opt.value)}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 7,
                        borderRadius: radius.full,
                        backgroundColor: active
                          ? colors.primarySoft
                          : colors.surface,
                        borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
                        borderColor: active ? colors.primary : colors.border,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontFamily: f.semibold,
                          color: active ? colors.primary : colors.textMuted,
                        }}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <CheckRow
              label="No budget limit"
              checked={noBudget}
              onToggle={() => setNoBudget((v) => !v)}
            />
            {!noBudget ? (
              <View style={{ flexDirection: 'row', gap: spacing.md }}>
                <View style={{ flex: 1, gap: spacing.xs }}>
                  <TextField
                    label="Min budget"
                    value={minBudget}
                    onChangeText={setMinBudget}
                    placeholder="e.g. 5"
                    keyboardType="decimal-pad"
                  />
                  <BudgetUnitPicker
                    value={minBudgetUnit}
                    onChange={setMinBudgetUnit}
                  />
                  {budgetToRupees(minBudget, minBudgetUnit) ? (
                    <Text style={[styles.hint, { color: colors.textFaint }]}>
                      {formatInr(budgetToRupees(minBudget, minBudgetUnit))}
                    </Text>
                  ) : null}
                </View>
                <View style={{ flex: 1, gap: spacing.xs }}>
                  <TextField
                    label="Max budget"
                    value={maxBudget}
                    onChangeText={setMaxBudget}
                    placeholder="e.g. 5"
                    keyboardType="decimal-pad"
                  />
                  <BudgetUnitPicker
                    value={maxBudgetUnit}
                    onChange={setMaxBudgetUnit}
                  />
                  {budgetToRupees(maxBudget, maxBudgetUnit) ? (
                    <Text style={[styles.hint, { color: colors.textFaint }]}>
                      {formatInr(budgetToRupees(maxBudget, maxBudgetUnit))}
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : null}

            <View style={{ gap: spacing.sm }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                Areas of interest
              </Text>
              <AreasOfInterestInput
                areas={areas}
                geo={areasGeo}
                onChange={(nextAreas, nextGeo) => {
                  setAreas(nextAreas);
                  setAreasGeo(nextGeo);
                }}
              />
            </View>

            <CheckRow
              label="Strict area match (within 5 km)"
              checked={strictArea}
              onToggle={() => setStrictArea((v) => !v)}
            />

            <View style={{ gap: spacing.sm }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                Property interests
              </Text>
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: spacing.sm,
                }}
              >
                {PROPERTY_INTEREST_OPTIONS.map((option) => {
                  const active = propertyInterests.includes(option);
                  return (
                    <Pressable
                      key={option}
                      onPress={() => toggleInterest(option)}
                      accessibilityRole="button"
                      accessibilityLabel={option}
                      accessibilityState={{ selected: active }}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 7,
                        borderRadius: radius.full,
                        backgroundColor: active
                          ? colors.primarySoft
                          : colors.surface,
                        borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
                        borderColor: active ? colors.primary : colors.border,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontFamily: f.semibold,
                          color: active ? colors.primary : colors.textMuted,
                        }}
                      >
                        {option}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <TextField
              label="Expected min ROI (%)"
              value={minRoi}
              onChangeText={setMinRoi}
              placeholder="e.g. 4"
              keyboardType="decimal-pad"
            />

            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: requiresTenanted }}
              onPress={() => setRequiresTenanted((value) => !value)}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: spacing.sm,
                padding: spacing.md,
                borderRadius: radius.md,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: requiresTenanted ? colors.primary : colors.border,
                backgroundColor: requiresTenanted
                  ? colors.primarySoft
                  : colors.surface,
              }}
            >
              <Ionicons
                name={requiresTenanted ? 'checkbox-outline' : 'square-outline'}
                size={20}
                color={requiresTenanted ? colors.primary : colors.textMuted}
              />
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontFamily: f.semibold,
                    fontSize: 14,
                    color: colors.text,
                  }}
                >
                  Already rented / pre-leased only
                </Text>
                <Text
                  style={{
                    marginTop: 3,
                    fontFamily: f.regular,
                    fontSize: 12,
                    lineHeight: 17,
                    color: colors.textMuted,
                  }}
                >
                  Exclude vacant properties even when projected rent or ROI is
                  available.
                </Text>
              </View>
            </Pressable>
          </View>
        ) : null}

        <View style={{ marginTop: spacing.sm, gap: spacing.sm }}>
          {error ? <Banner kind="error" text={error} /> : null}
          <PrimaryButton label="Save changes" busy={saving} onPress={save} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/**
 * Do not contact. Saves immediately like consent: it changes what the
 * dispatcher, bot, reminders and calls may do, not a draft field.
 */
function DoNotContactField({
  contactId,
  enabled,
  reason,
}: {
  contactId: string;
  enabled?: boolean | null;
  reason?: string | null;
}) {
  const { colors, fonts: f } = useTheme();
  const { show, dialogProps } = useAppDialog();
  const [value, setValue] = useState(enabled === true);
  const [savedReason, setSavedReason] = useState(reason ?? '');
  const [draftReason, setDraftReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  const apply = async (next: boolean) => {
    if (saving) return;
    setSaving(true);
    try {
      await apiFetch(`/api/contacts/${contactId}/do-not-contact`, {
        method: 'PATCH',
        body: JSON.stringify({
          enabled: next,
          reason: next ? draftReason : undefined,
        }),
      });
      setValue(next);
      setSavedReason(next ? draftReason.trim() : '');
      setDraftReason('');
      setConfirming(false);
      haptic.success();
    } catch (err) {
      haptic.warn();
      show({
        title: 'Could not update',
        message: err instanceof Error ? err.message : 'Could not update',
      });
    } finally {
      setSaving(false);
    }
  };

  const onToggle = (next: boolean) => {
    if (next) setConfirming(true);
    else if (confirming) {
      setConfirming(false);
      setDraftReason('');
    } else void apply(false);
  };

  return (
    <View
      style={{
        gap: spacing.xs,
        padding: spacing.md,
        borderRadius: radius.md,
        borderWidth: value ? 1 : StyleSheet.hairlineWidth,
        borderColor: value ? colors.danger : colors.border,
        backgroundColor: value ? colors.dangerSoft : colors.surface,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing.sm,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Ionicons name="ban-outline" size={16} color={colors.danger} />
          <Text
            style={{ fontSize: 14, fontFamily: f.semibold, color: colors.text }}
          >
            {DO_NOT_CONTACT_LABEL}
          </Text>
        </View>
        <Switch
          value={value || confirming}
          disabled={saving}
          onValueChange={onToggle}
          accessibilityLabel={DO_NOT_CONTACT_LABEL}
        />
      </View>
      <Text style={[styles.hint, { color: colors.textFaint }]}>
        {DO_NOT_CONTACT_HINT}
      </Text>
      {value && savedReason ? (
        <Text style={[styles.hint, { color: colors.danger }]}>
          Reason: {savedReason}
        </Text>
      ) : null}
      {confirming && !value ? (
        <View style={{ gap: spacing.sm, marginTop: spacing.xs }}>
          <ClearableTextInput
            value={draftReason}
            onChangeText={setDraftReason}
            maxLength={DO_NOT_CONTACT_REASON_MAX}
            placeholder="Why? (optional) — e.g. deals only through his son"
            placeholderTextColor={colors.textFaint}
            style={{
              fontSize: 14,
              fontFamily: f.regular,
              color: colors.text,
              paddingHorizontal: spacing.sm,
              paddingVertical: 8,
              borderRadius: radius.sm,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.border,
              backgroundColor: colors.surface,
            }}
          />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Pressable
              disabled={saving}
              onPress={() => void apply(true)}
              accessibilityRole="button"
              style={{
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: radius.full,
                backgroundColor: colors.danger,
                opacity: saving ? 0.6 : 1,
              }}
            >
              <Text
                style={{ fontSize: 13, fontFamily: f.semibold, color: '#fff' }}
              >
                {saving ? 'Saving…' : 'Stop all communication'}
              </Text>
            </Pressable>
            <Pressable
              disabled={saving}
              onPress={() => onToggle(false)}
              accessibilityRole="button"
              style={{
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: radius.full,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.border,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontFamily: f.semibold,
                  color: colors.textMuted,
                }}
              >
                Cancel
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      <AppDialog {...dialogProps} />
    </View>
  );
}

/**
 * WhatsApp marketing consent. Saves immediately rather than with the
 * rest of the editor: it is a compliance record, and the server decides
 * whether undoing a contact's own opt-out needs acknowledging.
 */
function AlertsConsentField({
  contactId,
  consent,
}: {
  contactId: string;
  consent?: string | null;
}) {
  const { colors, fonts: f } = useTheme();
  const { show, close, dialogProps } = useAppDialog();
  const [value, setValue] = useState<AlertsConsent>(
    isConsentState(consent) ? consent : 'pending'
  );
  const [saving, setSaving] = useState(false);

  const apply = async (next: AlertsConsent, acknowledgeOverride = false) => {
    if (next === value || saving) return;
    setSaving(true);
    try {
      await apiFetch(`/api/contacts/${contactId}/consent`, {
        method: 'PATCH',
        body: JSON.stringify({ consent: next, acknowledgeOverride }),
      });
      setValue(next);
      haptic.success();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update';
      if (message.includes('opted out themselves')) {
        haptic.warn();
        show({
          title: 'Undo their opt-out?',
          message: CONSENT_OVERRIDE_WARNING,
          actions: [
            {
              label: 'Opt them back in',
              variant: 'primary',
              onPress: () => {
                close();
                void apply(next, true);
              },
            },
            { label: 'Cancel', variant: 'muted', onPress: close },
          ],
        });
      } else {
        haptic.warn();
        show({ title: 'Could not update', message });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ gap: spacing.sm }}>
      <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
        WhatsApp marketing consent
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {CONSENT_STATES.map((state) => {
          const active = value === state;
          return (
            <Pressable
              key={state}
              disabled={saving}
              onPress={() => apply(state)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: radius.full,
                backgroundColor: active ? colors.primarySoft : colors.surface,
                borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
                borderColor: active ? colors.primary : colors.border,
                opacity: saving ? 0.6 : 1,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontFamily: f.semibold,
                  color: active ? colors.primary : colors.textMuted,
                }}
              >
                {CONSENT_LABELS[state]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.hint, { color: colors.textFaint }]}>
        {CONSENT_HINTS[value]}
      </Text>
      <Text style={[styles.hint, { color: colors.textFaint }]}>
        Their own STOP ALERTS reply updates this too, and is the stronger record
        — set it here only for what they told you directly.
      </Text>
      <AppDialog {...dialogProps} />
    </View>
  );
}

function BudgetUnitPicker({
  value,
  onChange,
}: {
  value: BudgetUnit;
  onChange: (unit: BudgetUnit) => void;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: spacing.xs }}>
      {BUDGET_UNIT_OPTIONS.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ selected: active }}
            style={{
              paddingHorizontal: spacing.sm,
              paddingVertical: spacing.xs,
              borderRadius: radius.sm,
              backgroundColor: active ? colors.primarySoft : colors.surface,
              borderWidth: active ? 1 : StyleSheet.hairlineWidth,
              borderColor: active ? colors.primary : colors.border,
            }}
          >
            <Text
              style={{
                fontSize: 12.5,
                fontFamily: active ? f.bold : f.medium,
                color: active ? colors.primary : colors.textMuted,
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function CheckRow({
  label,
  checked,
  onToggle,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: radius.sm,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: checked ? colors.primary : colors.surface,
          borderWidth: checked ? 0 : StyleSheet.hairlineWidth,
          borderColor: colors.border,
        }}
      >
        {checked ? (
          <Ionicons name="checkmark" size={15} color={colors.onPrimary} />
        ) : null}
      </View>
      <Text
        style={{ fontSize: 14.5, fontFamily: f.medium, color: colors.text }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function ActionButton({
  icon,
  label,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.actionButton,
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
      ]}
    >
      <Ionicons name={icon} size={20} color={colors.primary} />
      <Text
        numberOfLines={1}
        style={{ fontSize: 12.5, fontFamily: f.semibold, color: colors.text }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Who this contact buys with — a spouse, partner or colleague sharing
 * one requirement (migration 288). Read-only here: linking is done on
 * the web, and the rule that matters (one follow-up card per party, a
 * silence clock that counts a reply from any member) is server-side, so
 * both surfaces already behave the same. Showing it stops an agent on
 * the phone wondering why only one of the two was carded.
 */
function BuysWithRow({ contactId }: { contactId: string }) {
  const { data } = useQuery({
    queryKey: ['contact-party', contactId],
    queryFn: () =>
      apiFetch<{
        data: {
          members: {
            contact_id: string;
            name: string | null;
            is_primary: boolean;
          }[];
        } | null;
      }>(`/api/contacts/${contactId}/party`),
  });

  const members = (data?.data?.members ?? []).filter(
    (m) => m.contact_id !== contactId
  );
  if (!members.length) return null;

  const names = members
    .map((m) => (m.name ?? '').trim() || 'Unnamed')
    .join(', ');
  return <InfoRow icon="people-outline" label="Buys with" value={names} />;
}

/** Make one of the numbers the primary — the number every WhatsApp path
 *  addresses — swapping the old primary into its slot, and record the
 *  choice so the WhatsApp action stops asking. */
async function promoteContactPhone(
  contact: Contact,
  phone: string
): Promise<string | null> {
  const { data, error } = await supabase
    .from('contacts')
    .update(chooseWhatsAppPhone(contact, phone))
    .eq('id', contact.id)
    .select('id');
  if (error || !data?.length) {
    haptic.warn();
    return error
      ? friendlyError(error.message)
      : 'You do not have permission to edit this contact.';
  }
  haptic.success();
  queryClient.invalidateQueries({ queryKey: ['contact', contact.id] });
  queryClient.invalidateQueries({ queryKey: ['contacts'] });
  return null;
}

function OtherPhonesRow({
  phones,
  onPress,
}: {
  phones: string[];
  onPress: (phone: string) => void;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <View style={[styles.infoRow, { borderTopColor: colors.border }]}>
      <Ionicons
        name="call-outline"
        size={17}
        color={colors.textMuted}
        style={{ marginTop: 2 }}
      />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontSize: 12, color: colors.textFaint }}>
          Other phones
        </Text>
        {phones.map((phone) => (
          <Pressable
            key={phone}
            onPress={() => onPress(phone)}
            accessibilityRole="button"
            accessibilityLabel={`Options for ${phone}`}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingVertical: 2,
            }}
          >
            <Text
              style={{
                fontSize: 14.5,
                fontFamily: f.medium,
                color: colors.text,
              }}
            >
              {phone}
            </Text>
            <Ionicons
              name="ellipsis-horizontal"
              size={16}
              color={colors.textFaint}
            />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function useRecentNote(contactId: string) {
  return useQuery({
    queryKey: ['contact-recent-note', contactId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('contact_notes')
        .select('id, note_text')
        .eq('contact_id', contactId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data as { id: string; note_text: string | null } | null;
    },
  });
}

function RecentNoteRow({ contactId }: { contactId: string }) {
  const { data } = useRecentNote(contactId);
  const text = data?.note_text?.trim();
  if (!text) return null;
  return <InfoRow icon="document-text-outline" label="Notes" value={text} />;
}

function InfoRow({
  icon,
  label,
  value,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value: string;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <View style={[styles.infoRow, { borderTopColor: colors.border }]}>
      <Ionicons
        name={icon}
        size={17}
        color={colors.textMuted}
        style={{ marginTop: 2 }}
      />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontSize: 12, color: colors.textFaint }}>{label}</Text>
        <Text
          style={{ fontSize: 14.5, fontFamily: f.medium, color: colors.text }}
        >
          {value}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, gap: spacing.lg },
  deleteContact: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    paddingVertical: 12,
  },
  mergeContact: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    paddingVertical: 12,
  },
  identity: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  name: {
    fontSize: 22,
    fontFamily: fonts.extrabold,
    textAlign: 'center',
    flexShrink: 1,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  actionsStrip: {
    flexGrow: 0,
    marginHorizontal: -spacing.lg,
  },
  actions: {
    flexGrow: 1,
    flexDirection: 'row',
    gap: spacing.md,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  actionButton: {
    alignItems: 'center',
    gap: 4,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    minWidth: 92,
  },
  card: {
    borderWidth: 1,
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  infoRow: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontFamily: fonts.bold,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  hint: { fontSize: 12, fontFamily: fonts.medium, paddingHorizontal: 2 },
  reviewBanner: {
    gap: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
  },
  reviewTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  contactedProperty: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 8,
  },
  portalAdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
  },
  mapAdButton: {
    borderRadius: radius.full,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  contactedThumb: {
    width: 46,
    height: 46,
    borderRadius: radius.sm,
  },
  approveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: radius.full,
    paddingHorizontal: 14,
    minHeight: 38,
    minWidth: 104,
  },
  agentStrip: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  agentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    paddingLeft: 4,
    paddingRight: 12,
    paddingVertical: 4,
  },
});
