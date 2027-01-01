import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';

import {
  AppDialog,
  showAppDialog,
  useAppDialog,
} from '@/components/app-dialog';
import { ContactPickerSheet } from '@/components/contact-picker-sheet';
import { BottomSheet } from '@/components/sheet';
import {
  ChoiceChip,
  EmptyState,
  PrimaryButton,
  SectionLabel,
  TextField,
} from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import {
  GREETING_MESSAGE_MAX,
  GREETING_TONES,
  buildGreetingAudience,
  buildPersonalGreetingMessage,
  canSendGreeting,
  occasionCountdown,
  templateBlockReason,
  type AudienceType,
  type Greeting,
  type GreetingTone,
  type UpcomingOccasion,
} from '@/lib/greetings';
import { queryClient } from '@/lib/query';
import { storagePublicUrl } from '@/lib/storage-url';
import { supabase } from '@/lib/supabase';
import { radius, spacing, useTheme } from '@/lib/theme';
import { useAppConfig } from '@/lib/use-app-config';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import { recountOutcome } from '@shared/lib/broadcasts/recount';
import {
  GREETING_IN_FLIGHT_POLL_MS,
  greetingInFlightWarning,
  greetingStatusDisplay,
  isGreetingDeliveryInFlight,
} from '@shared/lib/greetings/delivery';
import {
  GREETING_COMPOSE_BUSY,
  GREETING_COMPOSING,
  GREETING_NEW,
  takeGreetingCompose,
} from '@shared/lib/greetings/live-compose';
import type { Contact } from '@/lib/types';

interface OccasionOption {
  id: string;
  label: string;
  emoji: string;
}

interface TemplateState {
  status: string | null;
  category: string | null;
  rejectionReason: string | null;
  planBlockReason?: string | null;
}

interface Tag {
  id: string;
  name: string;
}

export default function GreetingsScreen() {
  const { colors, fonts: f } = useTheme();
  const dialog = useAppDialog();
  const canManage = useAuthStore((s) => s.profile?.account_role) !== 'viewer';
  const [composeOpen, setComposeOpen] = useState(false);
  const [presetOccasion, setPresetOccasion] = useState<string | null>(null);
  const params = useLocalSearchParams<{ greeting?: string; ask?: string }>();
  const ask = canManage && params.greeting ? (params.ask ?? null) : null;
  const [seenAsk, setSeenAsk] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<Greeting | null>(null);
  const [sendTarget, setSendTarget] = useState<Greeting | null>(null);
  const [cardPreview, setCardPreview] = useState<Greeting | null>(null);

  if (ask !== seenAsk) {
    setSeenAsk(ask);
    if (ask && !composeOpen) {
      setPresetOccasion(
        params.greeting === GREETING_NEW ? null : (params.greeting ?? null)
      );
      setComposeOpen(true);
    }
  }

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['occasion-greetings'],
    queryFn: async () =>
      (await apiFetch<{ data: Greeting[] }>('/api/greetings')).data,
    refetchInterval: (query) =>
      query.state.data?.some((g) => isGreetingDeliveryInFlight(g.delivery))
        ? GREETING_IN_FLIGHT_POLL_MS
        : false,
  });
  const pull = usePullRefresh(refetch);

  const { data: occasions } = useQuery({
    queryKey: ['greeting-occasions'],
    queryFn: async () =>
      (
        await apiFetch<{
          data: { occasions: OccasionOption[]; upcoming: UpcomingOccasion[] };
        }>('/api/greetings/occasions')
      ).data,
    staleTime: 6 * 60 * 60 * 1000,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/greetings/${id}`, { method: 'DELETE' }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['occasion-greetings'] }),
    onError: (err: Error) =>
      dialog.show({ title: 'Could not delete', message: err.message }),
  });

  const confirmDelete = (greeting: Greeting) =>
    dialog.show({
      title: `Delete "${greeting.occasion_label}"?`,
      message: 'The greeting is removed. Messages already sent are unaffected.',
      actions: [
        {
          label: 'Delete',
          variant: 'destructive',
          onPress: () => {
            dialog.close();
            deleteMutation.mutate(greeting.id);
          },
        },
        { label: 'Cancel', variant: 'muted', onPress: dialog.close },
      ],
    });

  const upcoming = occasions?.upcoming.slice(0, 6) ?? [];

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Greetings',
          headerRight: () =>
            canManage ? (
              <Pressable
                onPress={() => {
                  setPresetOccasion(null);
                  setComposeOpen(true);
                }}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="New greeting"
              >
                <Ionicons name="add-circle" size={26} color={colors.primary} />
              </Pressable>
            ) : null,
        }}
      />
      <FlatList
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}
        data={data ?? []}
        keyExtractor={(g) => g.id}
        refreshControl={
          <RefreshControl
            refreshing={pull.refreshing}
            onRefresh={pull.onRefresh}
            tintColor={colors.primary}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: spacing.md }}>
            <Text style={{ fontSize: 12.5, color: colors.textFaint }}>
              Festival greetings written in your agency&apos;s voice and sent to
              your clients with a card that carries your agency branding.
              Contacts who replied STOP ALERTS are always excluded.
            </Text>
            {upcoming.length > 0 && canManage ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: spacing.sm }}
              >
                {upcoming.map((o) => (
                  <Pressable
                    key={o.id}
                    onPress={() => {
                      setPresetOccasion(o.id);
                      setComposeOpen(true);
                    }}
                    style={[
                      styles.occasionCard,
                      {
                        backgroundColor: colors.glass,
                        borderColor: colors.glassBorder,
                      },
                    ]}
                  >
                    <Text style={{ fontSize: 20 }}>{o.emoji}</Text>
                    <Text
                      style={{
                        fontSize: 13,
                        fontFamily: f.semibold,
                        color: colors.text,
                      }}
                      numberOfLines={1}
                    >
                      {o.label}
                    </Text>
                    <Text style={{ fontSize: 11, color: colors.textFaint }}>
                      {occasionCountdown(o.daysUntil)}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          isLoading ? undefined : isError ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="Couldn’t load greetings"
              subtitle="Check your connection and try again."
              action={
                <PrimaryButton
                  label="Retry"
                  icon="refresh"
                  onPress={() => refetch()}
                />
              }
            />
          ) : (
            <EmptyState
              icon="sparkles-outline"
              title="No greetings yet"
              subtitle={
                !canManage
                  ? 'Greetings your team writes appear here, ready to send to your clients.'
                  : upcoming.length > 0
                    ? "Pick an occasion above — the AI writes the greeting in your agency's name and designs the card, ready to send."
                    : "Tap + to write one — the AI writes the greeting in your agency's name and designs the card, ready to send."
              }
            />
          )
        }
        renderItem={({ item }) => (
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.glass,
                borderColor: colors.glassBorder,
              },
            ]}
          >
            <View style={styles.cardTop}>
              {item.image_path ? (
                <Pressable
                  onPress={() => setCardPreview(item)}
                  accessibilityLabel={`View the ${item.occasion_label} card full size`}
                >
                  <Image
                    source={{ uri: storagePublicUrl(item.image_path) }}
                    resizeMode="contain"
                    style={styles.thumb}
                  />
                </Pressable>
              ) : null}
              <View style={{ flex: 1, gap: 4 }}>
                <View style={styles.cardTop}>
                  <Text
                    style={{
                      flex: 1,
                      fontSize: 15,
                      fontFamily: f.bold,
                      color: colors.text,
                    }}
                    numberOfLines={1}
                  >
                    {item.occasion_label}
                  </Text>
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontFamily: f.bold,
                      textTransform: 'uppercase',
                      color: {
                        draft: colors.textFaint,
                        sending: colors.warning,
                        sent: colors.success,
                        failed: colors.danger,
                      }[greetingStatusDisplay(item.status, item.delivery).tone],
                    }}
                  >
                    {greetingStatusDisplay(item.status, item.delivery).label}
                  </Text>
                </View>
                <Text
                  style={{ fontSize: 12.5, color: colors.textMuted }}
                  numberOfLines={3}
                >
                  {item.message_text}
                </Text>
              </View>
            </View>
            {canManage ? (
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <View style={{ flex: 1 }}>
                  <PrimaryButton
                    label={item.status === 'sent' ? 'Send again' : 'Send'}
                    icon="send"
                    onPress={() => setSendTarget(item)}
                  />
                </View>
                <Pressable
                  onPress={() => setEditTarget(item)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit ${item.occasion_label}`}
                  style={{ justifyContent: 'center', paddingHorizontal: 6 }}
                >
                  <Ionicons
                    name="create-outline"
                    size={20}
                    color={colors.textMuted}
                  />
                </Pressable>
                <Pressable
                  onPress={() => confirmDelete(item)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${item.occasion_label}`}
                  style={{ justifyContent: 'center', paddingHorizontal: 6 }}
                >
                  <Ionicons
                    name="trash-outline"
                    size={20}
                    color={colors.danger}
                  />
                </Pressable>
              </View>
            ) : null}
          </View>
        )}
      />
      <ComposeGreetingSheet
        visible={composeOpen}
        presetOccasionId={presetOccasion}
        occasions={occasions?.occasions ?? []}
        ask={ask}
        onClose={() => setComposeOpen(false)}
      />
      <EditGreetingSheet
        greeting={editTarget}
        onClose={() => setEditTarget(null)}
      />
      <SendGreetingSheet
        greeting={
          sendTarget
            ? ((data ?? []).find((g) => g.id === sendTarget.id) ?? sendTarget)
            : null
        }
        onClose={() => setSendTarget(null)}
      />
      {cardPreview?.image_path ? (
        <Modal
          visible
          transparent
          animationType="fade"
          statusBarTranslucent
          onRequestClose={() => setCardPreview(null)}
        >
          <Pressable
            style={styles.previewBackdrop}
            onPress={() => setCardPreview(null)}
            accessibilityRole="button"
            accessibilityLabel="Close card preview"
          >
            <Image
              source={{ uri: storagePublicUrl(cardPreview.image_path) }}
              resizeMode="contain"
              style={styles.previewFull}
            />
          </Pressable>
        </Modal>
      ) : null}
      <AppDialog {...dialog.dialogProps} />
    </View>
  );
}

function ComposeGreetingSheet({
  visible,
  presetOccasionId,
  occasions,
  ask,
  onClose,
}: {
  visible: boolean;
  presetOccasionId: string | null;
  occasions: OccasionOption[];
  ask: string | null;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const dialog = useAppDialog();
  const cost = useAppConfig()?.ai_costs.greetings_generate ?? 10;
  const [pickedOccasionId, setOccasionId] = useState<string | null>(null);
  const [tone, setTone] = useState<GreetingTone>('warm');
  const [notes, setNotes] = useState('');
  const [withImage, setWithImage] = useState(true);
  const [message, setMessage] = useState('');
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [cardStatus, setCardStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading'
  );
  const [cardExpanded, setCardExpanded] = useState(false);
  const [lastPreset, setLastPreset] = useState<string | null>(null);
  const [composedText, setComposedText] = useState('');
  const scrollRef = useRef<ScrollViewInstance>(null);
  const showResultRef = useRef(false);

  if (visible && presetOccasionId !== lastPreset) {
    setLastPreset(presetOccasionId);
    if (presetOccasionId) setOccasionId(presetOccasionId);
  }

  const occasionId = pickedOccasionId ?? occasions[0]?.id ?? null;
  const selected = occasions.find((o) => o.id === occasionId);
  const occasionLabel = selected?.label ?? '';

  // Closing the composer discards the greeting it was still composing.
  const runRef = useRef(0);
  const generateMutation = useMutation<
    {
      data: {
        text: string;
        imagePath: string | null;
        imageUrl: string | null;
      };
    },
    Error,
    number
  >({
    mutationFn: () =>
      apiFetch('/api/greetings/generate', {
        method: 'POST',
        body: JSON.stringify({
          occasion: occasionLabel,
          tone,
          notes: notes.trim() || undefined,
          generateImage: withImage,
        }),
      }),
    onSuccess: ({ data }, run) => {
      if (run !== runRef.current) return;
      setMessage(data.text);
      setComposedText(data.text);
      // Always replace, never merge: a second compose with images off —
      // or one whose image failed — would otherwise keep the previous
      // occasion's card and attach it to the new greeting.
      setImagePath(data.imagePath);
      setImageUrl(data.imageUrl);
      setCardStatus('loading');
      setCardExpanded(ask != null);
      showResultRef.current = true;
      if (!data.imagePath && withImage) {
        dialog.show({
          title: 'Card image unavailable',
          message:
            'The greeting text is ready — only the image could not be made.',
        });
      }
    },
    onError: (err: Error) =>
      dialog.show({ title: 'Could not compose', message: err.message }),
  });

  const reset = () => {
    runRef.current += 1;
    generateMutation.reset();
    setMessage('');
    setComposedText('');
    setImagePath(null);
    setImageUrl(null);
    setCardStatus('loading');
    setCardExpanded(false);
    setNotes('');
    setLastPreset(null);
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ data: Greeting }>('/api/greetings', {
        method: 'POST',
        body: JSON.stringify({
          occasionId,
          occasionLabel,
          messageText: message,
          imagePath: imagePath ?? undefined,
        }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['occasion-greetings'] });
      onClose();
      reset();
    },
    onError: (err: Error) =>
      dialog.show({ title: 'Could not save', message: err.message }),
  });

  const hasDraft =
    message.trim().length > 0 || imagePath !== null || notes.trim().length > 0;

  useEffect(() => {
    if (!visible || !ask || !occasionLabel || !takeGreetingCompose(ask)) return;
    if (hasDraft || generateMutation.isPending) {
      dialog.show({
        title: 'Finish this greeting first',
        message: GREETING_COMPOSE_BUSY,
      });
      return;
    }
    generateMutation.mutate(runRef.current);
  }, [visible, ask, occasionLabel, hasDraft, generateMutation, dialog]);

  const discard = () => {
    onClose();
    reset();
  };

  const requestClose = () => {
    if (!hasDraft || saveMutation.isPending) {
      discard();
      return;
    }
    dialog.show({
      title: 'Discard draft?',
      message: composedText
        ? `The greeting you composed is lost. Composing it again costs ${cost} credits.`
        : 'The greeting you started is lost.',
      actions: [
        { label: 'Keep editing', variant: 'muted', onPress: dialog.close },
        {
          label: 'Discard',
          variant: 'destructive',
          onPress: () => {
            dialog.close();
            discard();
          },
        },
      ],
    });
  };

  const compose = () => {
    if (!message.trim() || message === composedText) {
      generateMutation.mutate(runRef.current);
      return;
    }
    dialog.show({
      title: 'Replace your text?',
      message: `Composing again replaces the greeting you edited and costs ${cost} credits again.`,
      actions: [
        { label: 'Cancel', variant: 'muted', onPress: dialog.close },
        {
          label: 'Compose again',
          variant: 'primary',
          onPress: () => {
            dialog.close();
            generateMutation.mutate(runRef.current);
          },
        },
      ],
    });
  };

  return (
    <BottomSheet visible={visible} onClose={requestClose} title="New greeting">
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          gap: spacing.md,
          paddingHorizontal: spacing.lg,
          paddingBottom: spacing.lg,
        }}
        onContentSizeChange={() => {
          if (!showResultRef.current) return;
          showResultRef.current = false;
          scrollRef.current?.scrollToEnd({ animated: true });
        }}
      >
        {generateMutation.isPending ? (
          <View
            accessibilityRole="alert"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.sm,
            }}
          >
            <ActivityIndicator color={colors.primary} />
            <Text style={{ flex: 1, fontSize: 13, color: colors.textMuted }}>
              {GREETING_COMPOSING}
            </Text>
          </View>
        ) : null}
        <SectionLabel text="Occasion" style={{ color: colors.textMuted }} />
        <View
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
        >
          {occasions.map((o) => (
            <ChoiceChip
              key={o.id}
              label={`${o.emoji} ${o.label}`}
              selected={occasionId === o.id}
              onPress={() => setOccasionId(o.id)}
            />
          ))}
        </View>

        <SectionLabel text="Tone" style={{ color: colors.textMuted }} />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {GREETING_TONES.map((t) => (
            <ChoiceChip
              key={t}
              label={t.charAt(0).toUpperCase() + t.slice(1)}
              selected={tone === t}
              onPress={() => setTone(t)}
            />
          ))}
        </View>

        <TextField
          label="Anything to include? (optional)"
          value={notes}
          onChangeText={setNotes}
          placeholder="e.g. mention that our office is closed on the day"
        />

        <Pressable
          onPress={() => setWithImage((v) => !v)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
          }}
        >
          <Ionicons
            name={withImage ? 'checkbox' : 'square-outline'}
            size={20}
            color={withImage ? colors.primary : colors.textFaint}
          />
          <Text style={{ fontSize: 13, color: colors.textMuted }}>
            Design a festive card image
          </Text>
        </Pressable>

        <PrimaryButton
          label={message ? 'Compose again' : 'Compose with AI'}
          icon="sparkles-outline"
          disabled={!occasionLabel}
          busy={generateMutation.isPending}
          onPress={compose}
        />

        <TextField
          label="Greeting message"
          value={message}
          onChangeText={(v) => setMessage(v.slice(0, GREETING_MESSAGE_MAX))}
          placeholder="Wishing you and your family a joyous festival…"
          multiline
        />
        <Text
          style={{
            fontSize: 11,
            color: colors.textFaint,
            textAlign: 'right',
            marginTop: -spacing.sm,
          }}
        >
          {message.length}/{GREETING_MESSAGE_MAX}
        </Text>

        {imageUrl ? (
          <View style={{ alignItems: 'center', gap: spacing.sm }}>
            <Pressable
              onPress={() =>
                cardStatus === 'ready' && setCardExpanded((v) => !v)
              }
              accessibilityLabel={
                cardExpanded ? 'Collapse card' : 'View card full size'
              }
            >
              <Image
                source={{ uri: imageUrl }}
                resizeMode="contain"
                onLoad={() => setCardStatus('ready')}
                onError={() => setCardStatus('error')}
                style={cardExpanded ? styles.previewLarge : styles.preview}
              />
              {cardStatus !== 'ready' ? (
                <View style={styles.previewOverlay}>
                  {cardStatus === 'loading' ? (
                    <ActivityIndicator color={colors.textFaint} />
                  ) : (
                    <Ionicons
                      name="image-outline"
                      size={24}
                      color={colors.textFaint}
                    />
                  )}
                </View>
              ) : null}
            </Pressable>
            <Text style={{ fontSize: 12, color: colors.textFaint }}>
              {cardStatus === 'loading'
                ? 'Loading card…'
                : cardStatus === 'error'
                  ? 'The card image could not be loaded.'
                  : cardExpanded
                    ? 'Tap to shrink'
                    : 'Tap to view full size'}
            </Text>
            <Pressable
              onPress={() => {
                setImagePath(null);
                setImageUrl(null);
                setCardExpanded(false);
              }}
            >
              <Text style={{ fontSize: 12, color: colors.danger }}>
                Remove card
              </Text>
            </Pressable>
          </View>
        ) : null}

        <Text
          style={{ fontSize: 12, color: colors.textFaint, textAlign: 'center' }}
        >
          Composing costs {cost} credits — refunded if the text fails. Writing
          it yourself is free.
        </Text>
        <PrimaryButton
          label="Save greeting"
          icon="save-outline"
          disabled={!occasionLabel || !message.trim()}
          busy={saveMutation.isPending}
          onPress={() => saveMutation.mutate()}
        />
      </ScrollView>
      <AppDialog {...dialog.dialogProps} />
    </BottomSheet>
  );
}

function EditGreetingSheet({
  greeting,
  onClose,
}: {
  greeting: Greeting | null;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const dialog = useAppDialog();
  const [message, setMessage] = useState('');
  const [loadedId, setLoadedId] = useState<string | null>(null);

  if (greeting && greeting.id !== loadedId) {
    setLoadedId(greeting.id);
    setMessage(greeting.message_text);
  }

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ data: Greeting }>(`/api/greetings/${greeting!.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ messageText: message }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['occasion-greetings'] });
      setLoadedId(null);
      onClose();
    },
    onError: (err: Error) =>
      dialog.show({ title: 'Could not save', message: err.message }),
  });

  return (
    <BottomSheet
      visible={Boolean(greeting)}
      onClose={() => {
        setLoadedId(null);
        onClose();
      }}
      title={`Edit "${greeting?.occasion_label ?? ''}"`}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          gap: spacing.md,
          paddingHorizontal: spacing.lg,
          paddingBottom: spacing.lg,
        }}
      >
        <TextField
          label="Greeting message"
          value={message}
          onChangeText={(v) => setMessage(v.slice(0, GREETING_MESSAGE_MAX))}
          multiline
        />
        <Text
          style={{
            fontSize: 11,
            color: colors.textFaint,
            textAlign: 'right',
            marginTop: -spacing.sm,
          }}
        >
          {message.length}/{GREETING_MESSAGE_MAX}
        </Text>
        <PrimaryButton
          label="Save changes"
          icon="save-outline"
          disabled={!message.trim()}
          busy={saveMutation.isPending}
          onPress={() => saveMutation.mutate()}
        />
      </ScrollView>
      <AppDialog {...dialog.dialogProps} />
    </BottomSheet>
  );
}

function SendGreetingSheet({
  greeting,
  onClose,
}: {
  greeting: Greeting | null;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const dialog = useAppDialog();
  const profile = useAuthStore((s) => s.profile);
  const userId = useAuthStore((s) => s.session?.user.id);
  const [sendChannel, setSendChannel] = useState<'engine' | 'personal'>(
    'engine'
  );
  const [audienceType, setAudienceType] = useState<AudienceType | null>(null);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [selectedContacts, setSelectedContacts] = useState<Contact[]>([]);
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [optedInOnly, setOptedInOnly] = useState(false);

  const { data: template } = useQuery({
    queryKey: ['occasion-greeting-template'],
    queryFn: async () =>
      (await apiFetch<{ data: TemplateState }>('/api/greetings/template')).data,
    enabled: Boolean(greeting) && sendChannel === 'engine',
  });

  const { data: tags } = useQuery({
    queryKey: ['tags'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tags')
        .select('id, name')
        .order('name');
      if (error) throw error;
      return (data ?? []) as Tag[];
    },
    enabled: Boolean(greeting) && sendChannel === 'engine',
  });

  // Counted in SQL (migration 284), not with a client-side
  // count: 'exact' over the account's contacts — see AGENTS.md §2.6.
  const { data: optedInCount } = useQuery({
    queryKey: ['contacts', 'consent-counts'],
    queryFn: async () =>
      (
        await apiFetch<{ data: { granted: number } }>(
          '/api/contacts/consent-counts'
        )
      ).data.granted,
    enabled: Boolean(greeting) && sendChannel === 'engine',
  });

  const audience = useMemo(() => {
    if (audienceType === null) return null;
    const contactIds = selectedContacts.map((contact) => contact.id);
    if (audienceType === 'tags' && tagIds.length === 0) return null;
    if (audienceType === 'contacts' && contactIds.length === 0) return null;
    return buildGreetingAudience(audienceType, tagIds, contactIds);
  }, [audienceType, tagIds, selectedContacts]);

  const {
    data: recipientCount,
    isFetching: counting,
    isError: countFailed,
    refetch: recount,
  } = useQuery({
    queryKey: ['broadcast-audience-count', audience, optedInOnly],
    enabled: Boolean(greeting) && sendChannel === 'engine' && audience !== null,
    queryFn: async () =>
      (
        await apiFetch<{ data: { count: number } }>(
          '/api/broadcasts/audience-count',
          {
            method: 'POST',
            body: JSON.stringify({ audience, optedInOnly }),
          }
        )
      ).data.count,
  });
  const reach =
    audience && !counting && !countFailed ? recipientCount : undefined;
  const reachLabel =
    reach === undefined ? '' : `${reach} contact${reach === 1 ? '' : 's'}`;

  const setupMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ data: { status: string | null } }>('/api/greetings/template', {
        method: 'POST',
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['occasion-greeting-template'],
      });
      dialog.show({
        title: 'Template submitted',
        message:
          'Meta reviews it once — sends unlock as soon as it is approved.',
      });
    },
    onError: (err: Error) =>
      dialog.show({ title: 'Could not submit', message: err.message }),
  });

  const sendMutation = useMutation({
    mutationFn: (payload: {
      audience: typeof audience;
      optedInOnly: boolean;
    }) =>
      apiFetch<{ data: { broadcastId: string; recipientsCount: number } }>(
        `/api/greetings/${greeting!.id}/send`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
    onSuccess: ({ data }) => {
      queryClient.invalidateQueries({ queryKey: ['occasion-greetings'] });
      setAudienceType(null);
      setTagIds([]);
      setSelectedContacts([]);
      setContactPickerOpen(false);
      onClose();
      showAppDialog({
        title: 'Greeting on its way',
        message: `Going out to ${data.recipientsCount} contact${data.recipientsCount === 1 ? '' : 's'}.`,
      });
    },
    onError: (err: Error) =>
      dialog.show({ title: 'Could not send', message: err.message }),
  });

  const latestSelection = useRef({ audience, optedInOnly });
  useEffect(() => {
    latestSelection.current = { audience, optedInOnly };
  }, [audience, optedInOnly]);

  const sendAfterRecount = async () => {
    const shown = reach;
    const snapshot = { audience, optedInOnly };
    const outcome = recountOutcome(await recount(), shown);
    if (
      latestSelection.current.audience !== snapshot.audience ||
      latestSelection.current.optedInOnly !== snapshot.optedInOnly
    ) {
      dialog.show({
        title: 'The audience changed',
        message:
          'You changed the audience while it was being counted. Nothing was sent. Check it and send again.',
      });
    } else if (outcome.kind === 'failed') {
      dialog.show({
        title: 'Could not count recipients',
        message:
          'Nothing was sent. Check your connection and try again, so you send to the current number.',
      });
    } else if (outcome.kind === 'empty') {
      dialog.show({
        title: 'Nobody to send to',
        message:
          'Nobody in this audience can receive the greeting now. Nothing was sent.',
      });
    } else if (outcome.kind === 'changed') {
      dialog.show({
        title: 'The audience changed',
        message: `It now reaches ${outcome.label}. Check the number and send again.`,
      });
    } else {
      sendMutation.mutate(snapshot);
    }
  };

  const openPersonalWhatsApp = async () => {
    const contact = selectedContacts[0];
    const phone = contact?.phone?.replace(/\D/g, '') ?? '';
    if (!greeting || !contact || !phone) return;

    const message = buildPersonalGreetingMessage({
      messageText: greeting.message_text,
      contactName: contact.name,
      senderName: profile?.full_name,
      cardUrl: greeting.image_path
        ? storagePublicUrl(greeting.image_path)
        : null,
    });

    try {
      await Linking.openURL(
        `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
      );
      if (profile?.account_id && userId) {
        void supabase.from('contact_notes').insert({
          contact_id: contact.id,
          account_id: profile.account_id,
          user_id: userId,
          note_text: `Opened ${greeting.occasion_label} greeting in personal WhatsApp.`,
        });
      }
      setAudienceType(null);
      setSelectedContacts([]);
      setContactPickerOpen(false);
      onClose();
    } catch {
      dialog.show({
        title: 'Could not open WhatsApp',
        message: 'Check that WhatsApp is installed and try again.',
      });
    }
  };

  const planBlock = template?.planBlockReason ?? null;
  const blocked =
    planBlock ??
    templateBlockReason(template?.status ?? null, template?.rejectionReason);

  return (
    <>
      <BottomSheet
        visible={Boolean(greeting)}
        onClose={() => {
          setSendChannel('engine');
          setAudienceType(null);
          setTagIds([]);
          setSelectedContacts([]);
          setContactPickerOpen(false);
          onClose();
        }}
        title={`Send "${greeting?.occasion_label ?? ''}"`}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            gap: spacing.md,
            paddingHorizontal: spacing.lg,
            paddingBottom: spacing.lg,
          }}
        >
          <SectionLabel text="Send from" style={{ color: colors.textMuted }} />
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
          >
            <ChoiceChip
              label="ConvoReal WhatsApp"
              selected={sendChannel === 'engine'}
              onPress={() => setSendChannel('engine')}
            />
            <ChoiceChip
              label="Personal WhatsApp"
              selected={sendChannel === 'personal'}
              onPress={() => {
                setSendChannel('personal');
                setAudienceType('contacts');
                setSelectedContacts((contacts) => contacts.slice(0, 1));
              }}
            />
          </View>
          <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
            {sendChannel === 'engine'
              ? 'Automated delivery supports all contacts, tags, or a selected group.'
              : 'Personal WhatsApp opens one contact at a time and does not depend on a Meta template. Review it, use only with contacts who expect it, and tap Send inside WhatsApp.'}
          </Text>

          {sendChannel === 'engine' && greeting?.status === 'sent' ? (
            <View
              style={{
                padding: spacing.md,
                borderRadius: radius.md,
                backgroundColor: colors.warningSoft,
              }}
            >
              <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
                {greetingInFlightWarning(greeting.delivery) ??
                  'This greeting was already sent. Recipients who already received it will get it again.'}
              </Text>
            </View>
          ) : null}

          {sendChannel === 'engine' && template && blocked ? (
            <View
              style={{
                padding: spacing.md,
                borderRadius: radius.md,
                backgroundColor: colors.warningSoft,
                gap: spacing.sm,
              }}
            >
              <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
                {blocked}
              </Text>
              {template.status === null && !planBlock ? (
                <PrimaryButton
                  label="Set up greeting template"
                  icon="cloud-upload-outline"
                  busy={setupMutation.isPending}
                  onPress={() => setupMutation.mutate()}
                />
              ) : null}
            </View>
          ) : null}

          <SectionLabel
            text={sendChannel === 'personal' ? 'Recipient' : 'Audience'}
            style={{ color: colors.textMuted }}
          />
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
          >
            {sendChannel === 'engine' ? (
              <>
                <ChoiceChip
                  label="All contacts"
                  selected={audienceType === 'all'}
                  onPress={() => setAudienceType('all')}
                />
                <ChoiceChip
                  label="By tag"
                  selected={audienceType === 'tags'}
                  onPress={() => setAudienceType('tags')}
                />
              </>
            ) : null}
            <ChoiceChip
              label={
                sendChannel === 'personal'
                  ? 'Choose contact'
                  : 'Select contacts'
              }
              selected={audienceType === 'contacts'}
              onPress={() => {
                setAudienceType('contacts');
                setContactPickerOpen(true);
              }}
            />
          </View>
          {sendChannel === 'engine' && audienceType === 'tags' ? (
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
                  onPress={() =>
                    setTagIds((prev) =>
                      prev.includes(tag.id)
                        ? prev.filter((id) => id !== tag.id)
                        : [...prev, tag.id]
                    )
                  }
                />
              ))}
            </View>
          ) : null}

          {audienceType === 'contacts' ? (
            <Pressable
              onPress={() => setContactPickerOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={
                sendChannel === 'personal'
                  ? 'Choose greeting contact'
                  : 'Choose greeting contacts'
              }
              style={{
                padding: spacing.md,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: colors.glassBorder,
                backgroundColor: colors.glass,
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.sm,
              }}
            >
              <Ionicons
                name="people-outline"
                size={20}
                color={colors.primary}
              />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13.5, color: colors.text }}>
                  {selectedContacts.length === 0
                    ? sendChannel === 'personal'
                      ? 'Choose contact'
                      : 'Choose contacts'
                    : `${selectedContacts.length} contact${selectedContacts.length === 1 ? '' : 's'} selected`}
                </Text>
                <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
                  Search by name or phone
                </Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={16}
                color={colors.textFaint}
              />
            </Pressable>
          ) : null}

          {sendChannel === 'engine' ? (
            <>
              <Pressable
                onPress={() => setOptedInOnly((v) => !v)}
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
                WhatsApp. Without this, the greeting goes to everyone except
                contacts who replied STOP ALERTS.
              </Text>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.sm,
                }}
              >
                {audience && counting ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : null}
                <Text style={{ flex: 1, fontSize: 13, color: colors.text }}>
                  {audience === null
                    ? 'Choose an audience to see how many contacts it reaches.'
                    : counting
                      ? 'Counting recipients…'
                      : countFailed
                        ? 'Couldn’t count the audience.'
                        : reach === 0
                          ? 'Nobody in this audience can receive the greeting.'
                          : `Reaches ${reachLabel}.`}
                </Text>
                {countFailed && !counting ? (
                  <Pressable
                    onPress={() => recount()}
                    accessibilityRole="button"
                    accessibilityLabel="Retry counting recipients"
                    hitSlop={8}
                  >
                    <Text style={{ fontSize: 13, color: colors.primary }}>
                      Retry
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </>
          ) : null}

          <PrimaryButton
            label={
              sendChannel === 'personal'
                ? 'Open personal WhatsApp'
                : reach
                  ? `${greeting?.status === 'sent' ? 'Send again' : 'Send'} to ${reachLabel}`
                  : greeting?.status === 'sent'
                    ? 'Send again'
                    : 'Send greeting'
            }
            icon={sendChannel === 'personal' ? 'logo-whatsapp' : 'send'}
            disabled={
              sendChannel === 'personal'
                ? selectedContacts.length !== 1 || !selectedContacts[0]?.phone
                : audienceType === null ||
                  Boolean(planBlock) ||
                  !reach ||
                  !canSendGreeting(
                    audienceType,
                    tagIds,
                    template?.status ?? null,
                    selectedContacts.map((contact) => contact.id)
                  )
            }
            busy={sendMutation.isPending}
            onPress={() => {
              if (sendChannel === 'personal') {
                void openPersonalWhatsApp();
              } else {
                void sendAfterRecount();
              }
            }}
          />
        </ScrollView>
        <AppDialog {...dialog.dialogProps} />
      </BottomSheet>
      {contactPickerOpen ? (
        <ContactPickerSheet
          visible
          multiSelect
          initialSelected={selectedContacts}
          maxSelections={sendChannel === 'personal' ? 1 : 1000}
          title={
            sendChannel === 'personal'
              ? 'Choose greeting contact'
              : 'Select greeting contacts'
          }
          confirmLabel="Use"
          hint={
            sendChannel === 'personal'
              ? 'Choose the contact whose chat should open in your personal WhatsApp.'
              : 'Search and select the contacts who should receive this greeting.'
          }
          onClose={() => setContactPickerOpen(false)}
          onSelectMany={(contacts) => {
            setSelectedContacts(contacts);
            setContactPickerOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: 10,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  occasionCard: {
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 2,
    minWidth: 132,
  },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: radius.md,
  },
  preview: {
    width: 140,
    height: 140,
    borderRadius: radius.md,
  },
  previewBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.85)',
    padding: spacing.lg,
  },
  previewFull: {
    width: '100%',
    height: '80%',
  },
  previewLarge: {
    width: 280,
    height: 280,
    borderRadius: radius.md,
  },
  previewOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
