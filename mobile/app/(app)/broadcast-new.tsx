import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { Stack, router } from 'expo-router';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';

import {
  ClearableTextInput,
  ChoiceChip,
  Banner,
  PrimaryButton,
  SectionLabel,
  TextField,
} from '@/components/ui';
import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { TourTarget } from '@/components/copilot-tour';
import { AudienceWarningsCard } from '@/components/audience-warnings-card';
import { SendListSheet } from '@/components/send-list-sheet';
import { apiFetch, ApiError } from '@/lib/api';
import {
  buildAudience,
  buildCsvAudience,
  buildPickedAudience,
  draftChanged,
  readCsvAudience,
  type BroadcastDraft,
} from '@/lib/broadcast-compose';
import {
  audienceWarningLines,
  type AudienceWarnings,
} from '@shared/lib/broadcasts/audience-warnings';
import { MAX_CSV_CONTACTS } from '@shared/lib/broadcasts/csv-audience';
import { contactsLabel, recountOutcome } from '@shared/lib/broadcasts/recount';
import {
  clearBroadcastPrefill,
  pendingBroadcastPrefill,
  watchBroadcastPrefill,
  type BroadcastPrefill,
} from '@shared/lib/broadcasts/prefill';
import {
  BROADCAST_MESSAGE_MAX,
  broadcastMessageProblem,
  broadcastTemplateBlockReason,
  previewBroadcastUpdate,
  type BroadcastTemplateState,
} from '@shared/lib/broadcasts/carrier-template';
import { haptic } from '@/lib/haptics';
import { queryClient } from '@/lib/query';
import { supabase } from '@/lib/supabase';
import { radius, spacing, useTheme } from '@/lib/theme';
import { useDebounced } from '@/lib/use-debounced';
import type { Tag } from '@/lib/types';

/**
 * Compose and send a broadcast from the phone.
 *
 * The agent writes the message and picks who gets it; nothing here
 * asks for a WhatsApp template. The server does everything that
 * matters — POST /api/broadcasts carries the message on the account's
 * shared broadcast template, resolves the audience, writes the
 * recipient rows, enforces the per-user rate limit and sends — so this
 * screen only assembles the payload that route already accepts from
 * the web composer.
 *
 * Audience is All, by tag, or a pasted list of numbers; custom-field
 * filters stay on the web composer. Any audience but a pasted one can be
 * opened by name and edited, which turns it into "Your send list".
 */
export default function NewBroadcastScreen() {
  const { colors, fonts: f } = useTheme();
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [audienceType, setAudienceType] = useState<
    'all' | 'tags' | 'contacts' | 'csv' | null
  >(null);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [csvText, setCsvText] = useState('');
  const [excludeTagIds, setExcludeTagIds] = useState<string[]>([]);
  const [optedInOnly, setOptedInOnly] = useState(false);
  const [skipLimited, setSkipLimited] = useState(true);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offered = useSyncExternalStore(
    watchBroadcastPrefill,
    pendingBroadcastPrefill,
    () => null
  );
  const [prefill, setPrefill] = useState<BroadcastPrefill | null>(null);
  const [editedIds, setEditedIds] = useState<string[] | null>(null);
  const [onEditedList, setOnEditedList] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  if (offered && offered !== prefill) {
    setPrefill(offered);
    setName(offered.name);
    setMessage(offered.message);
    setAudienceType('contacts');
    setEditedIds(null);
    setOnEditedList(false);
    setListOpen(false);
  }
  useEffect(() => {
    if (offered) clearBroadcastPrefill(offered);
  }, [offered]);
  const helperIds = prefill?.contactIds;
  const pickedIds = onEditedList ? editedIds : helperIds;
  const dialog = useAppDialog();
  const scrollRef = useRef<ScrollViewInstance>(null);

  // The template every hand-written broadcast rides on. An account
  // with no row yet gets one submitted to Meta here, on its own, and a
  // pending row is re-read every half minute so approval unlocks the
  // screen without reopening it.
  const {
    data: template,
    isLoading: loadingTemplate,
    isError: templateFailed,
    refetch: recheckTemplate,
  } = useQuery({
    queryKey: ['broadcast-template'],
    queryFn: async () => {
      const read = async (method: 'GET' | 'POST') =>
        (
          await apiFetch<{ data: BroadcastTemplateState }>(
            '/api/broadcasts/template',
            { method }
          )
        ).data;
      const current = await read('GET');
      return current.status === null ? read('POST') : current;
    },
    refetchInterval: (query) =>
      query.state.data?.status === 'PENDING' ? 30_000 : false,
    staleTime: 30_000,
  });

  const { data: tags } = useQuery({
    queryKey: ['tags'],
    queryFn: async () => {
      const { data, error: err } = await supabase
        .from('tags')
        .select('id, name, color')
        .order('name');
      if (err) throw err;
      return (data ?? []) as Tag[];
    },
  });

  // A sample contact so the preview shows a real name rather than a
  // placeholder — the agent should see what a recipient will see.
  const { data: sample } = useQuery({
    queryKey: ['broadcast-sample-contact'],
    queryFn: async () => {
      const { data } = await supabase
        .from('contacts')
        .select('name')
        .not('name', 'is', null)
        .limit(1)
        .maybeSingle();
      return (data ?? {}) as { name?: string | null };
    },
  });

  const { data: optedInCount } = useQuery({
    queryKey: ['contacts', 'consent-counts'],
    queryFn: async () =>
      (
        await apiFetch<{ data: { granted: number } }>(
          '/api/contacts/consent-counts'
        )
      ).data.granted,
  });

  const csvDraft = useMemo(() => readCsvAudience(csvText), [csvText]);

  const audience = useMemo(() => {
    if (audienceType === 'csv')
      return buildCsvAudience(csvDraft, excludeTagIds);
    if (audienceType === 'contacts')
      return buildPickedAudience(pickedIds ?? [], excludeTagIds);
    return audienceType === 'all' ||
      (audienceType === 'tags' && tagIds.length > 0)
      ? buildAudience(audienceType, tagIds, excludeTagIds)
      : null;
  }, [audienceType, tagIds, excludeTagIds, csvDraft, pickedIds]);

  const {
    data: recipientCount,
    isFetching: counting,
    isError: countFailed,
    refetch: recount,
  } = useQuery({
    queryKey: ['broadcast-audience-count', audience, optedInOnly, skipLimited],
    enabled: audience !== null,
    queryFn: async () =>
      (
        await apiFetch<{ data: { count: number } }>(
          '/api/broadcasts/audience-count',
          {
            method: 'POST',
            body: JSON.stringify({ audience, optedInOnly, skipLimited }),
          }
        )
      ).data.count,
  });

  const settledMessage = useDebounced(message, 600);
  const {
    data: warnings,
    isLoading: checking,
    isError: checkFailed,
    refetch: recheck,
  } = useQuery({
    queryKey: [
      'broadcast-audience-warnings',
      audience,
      optedInOnly,
      settledMessage,
    ],
    enabled: audience !== null,
    retry: 1,
    staleTime: 30_000,
    queryFn: async () =>
      (
        await apiFetch<{ data: AudienceWarnings }>(
          '/api/broadcasts/audience-warnings',
          {
            method: 'POST',
            body: JSON.stringify({
              audience,
              optedInOnly,
              message: settledMessage,
            }),
          }
        )
      ).data,
  });

  const messageProblem = broadcastMessageProblem(message);
  const blocked = broadcastTemplateBlockReason(template ?? null);

  function toggle(
    list: string[],
    setList: (next: string[]) => void,
    id: string
  ) {
    haptic.tap();
    setList(list.includes(id) ? list.filter((t) => t !== id) : [...list, id]);
  }

  const ready =
    Boolean(template) &&
    blocked === null &&
    messageProblem === null &&
    name.trim().length > 0 &&
    audience !== null &&
    !counting &&
    !checking &&
    settledMessage === message &&
    !countFailed &&
    (recipientCount ?? 0) > 0;

  const recipientsLabel = contactsLabel(recipientCount ?? 0);

  const latestDraft = useRef<BroadcastDraft | null>(null);
  useEffect(() => {
    latestDraft.current = {
      name: name.trim(),
      message,
      audience,
      optedInOnly,
      skipLimited,
    };
  }, [name, message, audience, optedInOnly, skipLimited]);

  async function confirmSend() {
    if (!ready || !audience) return;
    haptic.tap();
    const snapshot = {
      name: name.trim(),
      message,
      audience,
      optedInOnly,
      skipLimited,
    };
    setConfirming(true);
    const outcome = recountOutcome(await recount());
    setConfirming(false);
    if (!latestDraft.current || draftChanged(snapshot, latestDraft.current)) {
      dialog.show({
        title: 'The broadcast changed',
        message:
          'You edited the broadcast while the audience was being counted. Nothing was sent. Check it and tap Send again.',
      });
      return;
    }
    if (outcome.kind === 'failed') {
      dialog.show({
        title: 'Could not count recipients',
        message:
          'Nothing was sent. Check your connection and try again, so you confirm the current number.',
      });
      return;
    }
    if (outcome.kind === 'empty') {
      dialog.show({
        title: 'Nobody to send to',
        message:
          'No contacts in this audience can receive this broadcast right now. Nothing was sent.',
      });
      return;
    }
    dialog.show({
      title: 'Send this broadcast?',
      message: [
        `“${snapshot.name}” goes to ${outcome.label} now. Sending cannot be undone.`,
        ...(warnings ? audienceWarningLines(warnings) : []),
      ].join('\n\n'),
      actions: [
        { label: 'Cancel', variant: 'muted', onPress: dialog.close },
        {
          label: `Send to ${outcome.label}`,
          variant: 'primary',
          onPress: () => {
            dialog.close();
            void send(snapshot);
          },
        },
      ],
    });
  }

  async function send(payload: {
    name: string;
    message: string;
    audience: NonNullable<typeof audience>;
    optedInOnly: boolean;
    skipLimited: boolean;
  }) {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await apiFetch<{ broadcastId: string }>('/api/broadcasts', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['broadcasts'] });
      // Straight to the campaign so its delivery counts are watched as
      // they land, rather than back to a list that says "sending".
      router.replace(`/(app)/broadcast/${res.broadcastId}`);
    } catch (err) {
      haptic.warn();
      setSending(false);
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not start this broadcast. Check your connection and try again.'
      );
      requestAnimationFrame(() =>
        scrollRef.current?.scrollToEnd({ animated: true })
      );
    }
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: true, title: 'New broadcast' }} />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{
            padding: spacing.lg,
            gap: spacing.lg,
            paddingBottom: spacing.xl,
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {prefill ? (
            <Banner
              kind="info"
              text={`The Helper wrote this message and picked ${prefill.contactIds.length} ${prefill.contactIds.length === 1 ? 'person' : 'people'} from your request. Nothing has been sent. Check the message and the audience, then send it yourself.`}
            />
          ) : null}
          <TourTarget id="broadcast-compose">
            <View style={{ gap: spacing.sm }}>
              <TextField
                label="Your message"
                value={message}
                onChangeText={(next) =>
                  setMessage(next.slice(0, BROADCAST_MESSAGE_MAX))
                }
                multiline
                placeholder="e.g. Site visits at Lakeview Residences are open this Saturday and Sunday, 10 am to 5 pm. Reply to book a slot."
              />
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                }}
              >
                <Text style={{ fontSize: 11, color: colors.textFaint }}>
                  Sent as one paragraph, greeting each person by name.
                </Text>
                <Text style={{ fontSize: 11, color: colors.textFaint }}>
                  {`${message.length}/${BROADCAST_MESSAGE_MAX}`}
                </Text>
              </View>
              {loadingTemplate ? (
                <ActivityIndicator color={colors.primary} />
              ) : templateFailed ? (
                <View
                  style={[
                    styles.notice,
                    { backgroundColor: colors.warningSoft },
                  ]}
                >
                  <Text
                    style={{ flex: 1, fontSize: 12.5, color: colors.textMuted }}
                  >
                    Could not check WhatsApp setup.
                  </Text>
                  <Pressable
                    onPress={() => recheckTemplate()}
                    accessibilityRole="button"
                    accessibilityLabel="Retry checking WhatsApp setup"
                    hitSlop={8}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontFamily: f.semibold,
                        color: colors.primary,
                      }}
                    >
                      Retry
                    </Text>
                  </Pressable>
                </View>
              ) : blocked ? (
                <View
                  accessibilityLiveRegion="polite"
                  style={[
                    styles.notice,
                    { backgroundColor: colors.warningSoft },
                  ]}
                >
                  <Text
                    style={{ flex: 1, fontSize: 12.5, color: colors.textMuted }}
                  >
                    {blocked}
                  </Text>
                </View>
              ) : null}
            </View>
          </TourTarget>

          <TextField
            label="Campaign name"
            value={name}
            onChangeText={setName}
            placeholder="What is this campaign called?"
          />

          <View style={{ gap: spacing.sm }}>
            <SectionLabel
              text="Who receives it"
              style={{ color: colors.textMuted }}
            />
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: spacing.sm,
              }}
            >
              {helperIds?.length ? (
                <ChoiceChip
                  label={`Picked by the Helper (${helperIds.length})`}
                  selected={audienceType === 'contacts' && !onEditedList}
                  onPress={() => {
                    haptic.tap();
                    setOnEditedList(false);
                    setAudienceType('contacts');
                  }}
                />
              ) : null}
              {editedIds?.length ? (
                <ChoiceChip
                  label={`Your send list (${editedIds.length})`}
                  selected={audienceType === 'contacts' && onEditedList}
                  onPress={() => {
                    haptic.tap();
                    setOnEditedList(true);
                    setAudienceType('contacts');
                  }}
                />
              ) : null}
              <ChoiceChip
                label="All contacts"
                selected={audienceType === 'all'}
                onPress={() => {
                  haptic.tap();
                  setAudienceType('all');
                }}
              />
              <ChoiceChip
                label="By tag"
                selected={audienceType === 'tags'}
                onPress={() => {
                  haptic.tap();
                  setAudienceType('tags');
                }}
              />
              <ChoiceChip
                label="CSV / pasted numbers"
                selected={audienceType === 'csv'}
                onPress={() => {
                  haptic.tap();
                  setAudienceType('csv');
                }}
              />
            </View>

            {audienceType === 'tags' ? (
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: spacing.sm,
                }}
              >
                {(tags ?? []).map((tag) => (
                  <ChoiceChip
                    multi
                    key={tag.id}
                    label={tag.name}
                    selected={tagIds.includes(tag.id)}
                    onPress={() => toggle(tagIds, setTagIds, tag.id)}
                  />
                ))}
              </View>
            ) : null}

            {audienceType === 'csv' ? (
              <View style={{ gap: spacing.sm }}>
                <ClearableTextInput
                  value={csvText}
                  onChangeText={setCsvText}
                  multiline
                  autoCapitalize="none"
                  autoCorrect={false}
                  accessibilityLabel="Paste phone numbers"
                  placeholder={
                    'One per line: phone, name (optional)\n9876543210, Asha\n+91 98765 43211'
                  }
                  placeholderTextColor={colors.textFaint}
                  style={[
                    styles.csvInput,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.text,
                      fontFamily: f.regular,
                    },
                  ]}
                />
                <Text
                  accessibilityLiveRegion="polite"
                  style={{ fontSize: 12, color: colors.textMuted }}
                >
                  {`${csvDraft.contacts.length.toLocaleString('en-IN')} valid, ${csvDraft.skipped.toLocaleString('en-IN')} skipped`}
                </Text>
                {csvDraft.overCap ? (
                  <Text
                    style={{
                      fontSize: 12,
                      fontFamily: f.semibold,
                      color: colors.danger,
                    }}
                  >
                    {`A list can hold up to ${MAX_CSV_CONTACTS.toLocaleString('en-IN')} numbers. Split it into smaller broadcasts.`}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {audience !== null && audienceType !== 'csv' ? (
              <Pressable
                onPress={() => {
                  haptic.tap();
                  setListOpen(true);
                }}
                accessibilityRole="button"
                accessibilityLabel="See and edit the send list"
                style={[
                  styles.editList,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="create-outline"
                  size={18}
                  color={colors.primary}
                />
                <View style={{ flex: 1, gap: 1 }}>
                  <Text
                    style={{
                      fontSize: 13.5,
                      fontFamily: f.semibold,
                      color: colors.primary,
                    }}
                  >
                    Edit send list
                  </Text>
                  <Text style={{ fontSize: 11.5, color: colors.textMuted }}>
                    See everyone by name, take people off or add more
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={colors.textFaint}
                />
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => {
                haptic.tap();
                setOptedInOnly((v) => !v);
              }}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: optedInOnly }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.sm,
              }}
            >
              <Ionicons
                name={optedInOnly ? 'checkbox' : 'square-outline'}
                size={20}
                color={optedInOnly ? colors.primary : colors.textFaint}
              />
              <Text style={{ fontSize: 13, color: colors.textMuted }}>
                Only clients who explicitly opted in
                {typeof optedInCount === 'number' ? ` (${optedInCount})` : ''}
              </Text>
            </Pressable>
            <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
              Clients are asked to opt in the first time they message you on
              WhatsApp. Without this, the broadcast goes to everyone except
              contacts who replied STOP ALERTS.
            </Text>

            <SectionLabel
              text="Skip anyone tagged"
              style={{ color: colors.textMuted }}
            />
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: spacing.sm,
              }}
            >
              {(tags ?? []).map((tag) => (
                <ChoiceChip
                  multi
                  key={tag.id}
                  label={tag.name}
                  selected={excludeTagIds.includes(tag.id)}
                  onPress={() =>
                    toggle(excludeTagIds, setExcludeTagIds, tag.id)
                  }
                />
              ))}
            </View>

            <View
              style={[styles.count, { backgroundColor: colors.surfaceSunken }]}
            >
              <Ionicons
                name="people-outline"
                size={16}
                color={colors.primary}
              />
              <Text style={{ flex: 1, fontSize: 13, color: colors.text }}>
                {audienceType === null
                  ? 'Choose who receives it'
                  : audienceType === 'tags' && tagIds.length === 0
                    ? 'Pick at least one tag'
                    : audienceType === 'csv' && audience === null
                      ? csvDraft.overCap
                        ? 'Too many numbers for one broadcast'
                        : 'Paste at least one valid number'
                      : counting
                        ? 'Counting recipients…'
                        : countFailed
                          ? 'Couldn’t count the audience'
                          : `${recipientCount ?? 0} recipient${(recipientCount ?? 0) === 1 ? '' : 's'}`}
              </Text>
              {countFailed && !counting ? (
                <Pressable
                  onPress={() => recount()}
                  accessibilityRole="button"
                  accessibilityLabel="Retry counting recipients"
                  hitSlop={8}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontFamily: f.semibold,
                      color: colors.primary,
                    }}
                  >
                    Retry
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {audience !== null ? (
            <AudienceWarningsCard
              warnings={warnings}
              loading={checking}
              failed={checkFailed}
              onRetry={() => void recheck()}
              skipLimited={skipLimited}
              onSkipLimitedChange={setSkipLimited}
            />
          ) : null}

          <View style={{ gap: spacing.sm }}>
            <SectionLabel text="Preview" style={{ color: colors.textMuted }} />
            <View
              style={[styles.preview, { backgroundColor: colors.primarySoft }]}
            >
              <Text
                style={{ fontSize: 14, lineHeight: 20, color: colors.text }}
              >
                {previewBroadcastUpdate({
                  bodyText: template?.bodyText,
                  message,
                  agencyName: template?.agencyName ?? '',
                  contactName: sample?.name,
                })}
              </Text>
              {template?.footerText ? (
                <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
                  {template.footerText}
                </Text>
              ) : null}
            </View>
            <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
              Shown with a sample contact. Each recipient gets their own values.
            </Text>
          </View>

          {error ? <Banner kind="error" text={error} /> : null}
          <PrimaryButton
            label={
              sending
                ? 'Starting…'
                : messageProblem !== null
                  ? 'Write your message'
                  : audience === null
                    ? 'Choose an audience'
                    : `Send to ${recipientsLabel}`
            }
            onPress={() => void confirmSend()}
            disabled={!ready || sending || confirming}
            busy={sending || confirming}
          />
          <Text
            style={{
              fontSize: 11.5,
              color: colors.textFaint,
              textAlign: 'center',
            }}
          >
            You confirm the recipient count before anything is sent.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
      {listOpen && audience !== null ? (
        <SendListSheet
          audience={audience}
          optedInOnly={optedInOnly}
          skipLimited={skipLimited}
          onClose={() => setListOpen(false)}
          onSave={(contactIds) => {
            setEditedIds(contactIds);
            setOnEditedList(true);
            setAudienceType('contacts');
            setListOpen(false);
          }}
        />
      ) : null}
      <AppDialog {...dialog.dialogProps} />
    </View>
  );
}

const styles = StyleSheet.create({
  editList: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  count: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  preview: {
    gap: 6,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  csvInput: {
    minHeight: 120,
    maxHeight: 240,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    textAlignVertical: 'top',
  },
});
