import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { apiFetch, ApiError } from '@/lib/api';
import { PropertyShareSheet } from '@/components/property-share-sheet';
import { PropertyInterestFollowUpSheet } from '@/components/property-interest-follow-up-sheet';
import { BottomSheet } from '@/components/sheet';
import {
  Avatar,
  EmptyState,
  PrimaryButton,
  SearchBar,
  SectionLabel,
  Tag,
  TextField,
} from '@/components/ui';
import { useAuthStore } from '@/lib/auth-store';
import { storagePublicUrl } from '@/lib/storage-url';
import { friendlyError } from '@/lib/errors';
import { chatListTime, formatInr } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { queryClient } from '@/lib/query';
import { supabase } from '@/lib/supabase';
import { radius, spacing, useTheme } from '@/lib/theme';
import { useCallLog } from '@/lib/use-call-log';
import { openWelcomeWhatsApp } from '@/lib/welcome-message';
import type {
  Appointment,
  Contact,
  ContactNote,
  Property,
  Tag as TagRow,
} from '@/lib/types';
import { contactHandle, hasPhone } from '@/lib/reachability';
import {
  withoutInterestedProperty,
  withoutLastInquiredProperty,
} from '@/lib/contact-interest';

export async function openConversation(contactId: string) {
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

/** Properties linked via owner_contact_id — the web Agents tab's
 *  showcase list and the contact detail's "Managed Properties". */
export function AgentProperties({
  contactId,
  title = 'Showcase properties',
}: {
  contactId: string;
  title?: string;
}) {
  const { colors, fonts: f } = useTheme();
  const [picking, setPicking] = useState(false);
  const { data: props } = useQuery({
    queryKey: ['agent-properties', contactId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('properties')
        .select('id, title, location, price, status, images, property_code')
        .eq('owner_contact_id', contactId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as Property[];
    },
  });
  const { show, close, dialogProps } = useAppDialog();

  async function linkProperty(propertyId: string) {
    const { data: linked, error } = await supabase
      .from('properties')
      .update({ owner_contact_id: contactId })
      .eq('id', propertyId)
      .select('id');
    if (error || !linked?.length) {
      haptic.warn();
      show({
        title: 'Could not link property',
        message: error
          ? friendlyError(error.message)
          : 'That property is no longer there.',
      });
      return;
    }
    haptic.success();
    setPicking(false);
    queryClient.invalidateQueries({
      queryKey: ['agent-properties', contactId],
    });
    queryClient.invalidateQueries({ queryKey: ['agents-directory'] });
    queryClient.invalidateQueries({ queryKey: ['properties'] });
  }

  function confirmUnlink(p: Property) {
    show({
      title: 'Unlink this property?',
      message: `"${p.title}" stays in inventory but will no longer be linked to this contact.`,
      actions: [
        { label: 'Cancel', variant: 'muted', onPress: close },
        {
          label: 'Unlink',
          variant: 'destructive',
          onPress: async () => {
            close();
            const { data: unlinked, error } = await supabase
              .from('properties')
              .update({ owner_contact_id: null })
              .eq('id', p.id)
              .select('id');
            if (error || !unlinked?.length) {
              haptic.warn();
              show({
                title: 'Could not unlink',
                message: error
                  ? friendlyError(error.message)
                  : 'That property is no longer there.',
              });
              return;
            }
            haptic.success();
            queryClient.invalidateQueries({
              queryKey: ['agent-properties', contactId],
            });
            queryClient.invalidateQueries({ queryKey: ['agents-directory'] });
          },
        },
      ],
    });
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <AppDialog {...dialogProps} />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <SectionLabel text={`${title}${props ? ` (${props.length})` : ''}`} />
        <Pressable
          onPress={() => setPicking(true)}
          accessibilityRole="button"
          accessibilityLabel="Link property to this contact"
          style={[
            styles.scheduleButton,
            { backgroundColor: colors.primarySoft },
          ]}
        >
          <Ionicons name="link-outline" size={15} color={colors.primary} />
          <Text
            style={{
              fontSize: 12.5,
              fontFamily: f.bold,
              color: colors.primary,
            }}
          >
            Link property
          </Text>
        </Pressable>
      </View>
      {!props || props.length === 0 ? (
        <Text style={{ fontSize: 12.5, color: colors.textFaint }}>
          Nothing linked yet — link a property this contact owns or manages.
        </Text>
      ) : (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          ]}
        >
          {props.map((p) => (
            <Pressable
              key={p.id}
              onPress={() => router.push(`/(app)/property/${p.id}`)}
              accessibilityRole="button"
              accessibilityLabel={`Open property ${p.title}`}
              style={[styles.propertyRow, { borderTopColor: colors.border }]}
            >
              {p.images?.[0] ? (
                <Image
                  source={{ uri: storagePublicUrl(p.images[0]) }}
                  style={styles.propertyThumb}
                />
              ) : (
                <View
                  style={[
                    styles.propertyThumb,
                    {
                      backgroundColor: colors.surfaceSunken,
                      alignItems: 'center',
                      justifyContent: 'center',
                    },
                  ]}
                >
                  <Ionicons
                    name="business-outline"
                    size={20}
                    color={colors.textFaint}
                  />
                </View>
              )}
              <View style={{ flex: 1, gap: 2 }}>
                <Text
                  style={{
                    fontSize: 14,
                    fontFamily: f.bold,
                    color: colors.text,
                  }}
                  numberOfLines={1}
                >
                  {p.title}
                </Text>
                <Text
                  style={{ fontSize: 12, color: colors.textMuted }}
                  numberOfLines={1}
                >
                  {[p.location, p.status].filter(Boolean).join(' · ')}
                </Text>
                <Text
                  style={{
                    fontSize: 12.5,
                    fontFamily: f.bold,
                    color: colors.primary,
                  }}
                >
                  {formatInr(p.price)}
                </Text>
              </View>
              <Pressable
                hitSlop={10}
                onPress={() => confirmUnlink(p)}
                accessibilityRole="button"
                accessibilityLabel={`Unlink ${p.title}`}
              >
                <Ionicons
                  name="unlink-outline"
                  size={18}
                  color={colors.textMuted}
                />
              </Pressable>
            </Pressable>
          ))}
        </View>
      )}
      <PropertyPicker
        visible={picking}
        excludeIds={(props ?? []).map((p) => p.id)}
        onClose={() => setPicking(false)}
        onSelect={linkProperty}
        title="Link property"
        actionLabel="Link"
      />
    </View>
  );
}

/**
 * Web contact detail's "Interested Properties": the listings a buyer
 * inquired about or was marked interested in. Source of truth is the
 * contact_property_inquiries junction (web parity) plus the contact's
 * last_inquired_property_id pointer. Assign via the picker, unlink per
 * row — mirrors handleLinkInterestProperty/handleRemoveInquiredProperty.
 */
export function InterestedProperties({ contact }: { contact: Contact }) {
  const { colors, fonts: f } = useTheme();
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const [picking, setPicking] = useState(false);
  const [sharing, setSharing] = useState<Property | null>(null);
  const [followingUp, setFollowingUp] = useState<Property | null>(null);
  const { show, close, dialogProps } = useAppDialog();

  const interestQueryKey = [
    'interested-properties',
    contact.id,
    contact.last_inquired_property_id,
  ] as const;
  const { data: props } = useQuery({
    queryKey: interestQueryKey,
    queryFn: async () => {
      const { data: inquiries, error: inqError } = await supabase
        .from('contact_property_inquiries')
        .select('property_id')
        .eq('contact_id', contact.id);
      if (inqError) throw inqError;
      const ids = Array.from(
        new Set(
          [
            ...(inquiries ?? []).map(
              (i: { property_id: string }) => i.property_id
            ),
            contact.last_inquired_property_id,
          ].filter((v): v is string => Boolean(v))
        )
      );
      if (ids.length === 0) return [] as Property[];
      // Every column: the row itself needs only a handful, but the share
      // sheet composes from the full listing (specs, area, amenities), and
      // a "complete" message silently loses fields that were not selected.
      const { data, error } = await supabase
        .from('properties')
        .select('*')
        .in('id', ids);
      if (error) throw error;
      return (data ?? []) as Property[];
    },
  });

  async function assign(propertyId: string) {
    const { data: assigned, error: assignError } = await supabase
      .from('contacts')
      .update({ last_inquired_property_id: propertyId })
      .eq('id', contact.id)
      .select('id');
    const updateError =
      assignError ??
      (assigned?.length
        ? null
        : { message: 'That contact is no longer there.' });
    const { error: inqError } = await supabase
      .from('contact_property_inquiries')
      .upsert(
        {
          // Migration 259 left this nullable so an un-updated writer
          // could not break lead ingestion — but a NULL row falls out of
          // the account's own RLS policy and out of every account-scoped
          // read. The web writes it; this one was missing it.
          account_id: accountId,
          contact_id: contact.id,
          property_id: propertyId,
          inquiry_source: 'Manual',
        },
        { onConflict: 'contact_id,property_id' }
      );
    if (updateError || inqError) {
      haptic.warn();
      show({
        title: 'Could not assign',
        message: friendlyError((updateError ?? inqError)!.message),
      });
      return;
    }
    haptic.success();
    setPicking(false);
    queryClient.invalidateQueries({
      queryKey: ['interested-properties', contact.id],
    });
    queryClient.invalidateQueries({ queryKey: ['contact', contact.id] });
    queryClient.invalidateQueries({ queryKey: ['contacts'] });
  }

  function confirmRemove(p: Property) {
    show({
      title: 'Remove interest?',
      message: `"${p.title}" will no longer be linked to this contact.`,
      actions: [
        { label: 'Cancel', variant: 'muted', onPress: close },
        {
          label: 'Remove',
          variant: 'destructive',
          onPress: async () => {
            close();
            // Row and headline pointer come off together, server-side —
            // web calls the same route, so neither surface owns a copy of
            // the rule (root AGENTS.md §2.8).
            try {
              await apiFetch(`/api/contacts/${contact.id}/inquiries/${p.id}`, {
                method: 'DELETE',
              });
            } catch (e) {
              haptic.warn();
              show({
                title: 'Could not remove',
                message: friendlyError(
                  e instanceof ApiError
                    ? e.message
                    : 'Pull to refresh and try again.'
                ),
              });
              return;
            }
            haptic.success();
            queryClient.setQueryData<Property[]>(
              interestQueryKey,
              (current) => withoutInterestedProperty(current, p.id) ?? []
            );
            queryClient.setQueryData<Contact | null>(
              ['contact', contact.id],
              (current) => withoutLastInquiredProperty(current, p.id) ?? null
            );
            queryClient.invalidateQueries({
              queryKey: ['interested-properties', contact.id],
            });
            queryClient.invalidateQueries({
              queryKey: ['contact', contact.id],
            });
            queryClient.invalidateQueries({ queryKey: ['contacts'] });
          },
        },
      ],
    });
  }

  const excludeIds = (props ?? []).map((p) => p.id);

  return (
    <View style={{ gap: spacing.sm }}>
      <AppDialog {...dialogProps} />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <SectionLabel
          text={`Interested properties${props ? ` (${props.length})` : ''}`}
        />
        <Pressable
          onPress={() => setPicking(true)}
          accessibilityRole="button"
          accessibilityLabel="Assign interest property"
          style={[
            styles.scheduleButton,
            { backgroundColor: colors.primarySoft },
          ]}
        >
          <Ionicons name="add" size={15} color={colors.primary} />
          <Text
            style={{
              fontSize: 12.5,
              fontFamily: f.bold,
              color: colors.primary,
            }}
          >
            Assign
          </Text>
        </Pressable>
      </View>
      {props && props.length === 0 ? (
        <Text style={{ fontSize: 12.5, color: colors.textFaint }}>
          No interest properties yet — tap Assign to link a listing this contact
          inquired about.
        </Text>
      ) : (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          ]}
        >
          {(props ?? []).map((p) => (
            <Pressable
              key={p.id}
              onPress={() => router.push(`/(app)/property/${p.id}`)}
              accessibilityRole="button"
              accessibilityLabel={`Open property ${p.title}`}
              style={[styles.propertyRow, { borderTopColor: colors.border }]}
            >
              {p.images?.[0] ? (
                <Image
                  source={{ uri: storagePublicUrl(p.images[0]) }}
                  style={styles.propertyThumb}
                />
              ) : (
                <View
                  style={[
                    styles.propertyThumb,
                    {
                      backgroundColor: colors.surfaceSunken,
                      alignItems: 'center',
                      justifyContent: 'center',
                    },
                  ]}
                >
                  <Ionicons
                    name="business-outline"
                    size={20}
                    color={colors.textFaint}
                  />
                </View>
              )}
              <View style={{ flex: 1, gap: 2 }}>
                <Text
                  style={{
                    fontSize: 14,
                    fontFamily: f.bold,
                    color: colors.text,
                  }}
                  numberOfLines={1}
                >
                  {p.property_code ? `[${p.property_code}] ` : ''}
                  {p.title}
                </Text>
                <Text
                  style={{ fontSize: 12, color: colors.textMuted }}
                  numberOfLines={1}
                >
                  {[p.location, p.status].filter(Boolean).join(' · ')}
                </Text>
                <Text
                  style={{
                    fontSize: 12.5,
                    fontFamily: f.bold,
                    color: colors.primary,
                  }}
                >
                  {formatInr(p.price)}
                </Text>
              </View>
              <Pressable
                hitSlop={10}
                onPress={() => {
                  haptic.tap();
                  setFollowingUp(p);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Check whether ${contact.name || contact.phone} is still interested in ${p.title}`}
              >
                <Ionicons
                  name="chatbubble-ellipses-outline"
                  size={18}
                  color={colors.primary}
                />
              </Pressable>
              <Pressable
                hitSlop={10}
                onPress={() => {
                  haptic.tap();
                  setSharing(p);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Send ${p.title} details to ${contact.name || contact.phone}`}
              >
                <Ionicons
                  name="share-social-outline"
                  size={18}
                  color={colors.primary}
                />
              </Pressable>
              <Pressable
                hitSlop={10}
                onPress={() => confirmRemove(p)}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${p.title}`}
              >
                <Ionicons
                  name="unlink-outline"
                  size={18}
                  color={colors.textMuted}
                />
              </Pressable>
            </Pressable>
          ))}
        </View>
      )}
      <PropertyPicker
        visible={picking}
        excludeIds={excludeIds}
        onClose={() => setPicking(false)}
        onSelect={assign}
      />
      {sharing ? (
        <PropertyShareSheet
          property={sharing}
          contact={contact}
          visible={sharing !== null}
          onClose={() => setSharing(null)}
        />
      ) : null}
      {followingUp ? (
        <PropertyInterestFollowUpSheet
          visible={followingUp !== null}
          onClose={() => setFollowingUp(null)}
          contact={contact}
          property={followingUp}
          onSent={() => {
            queryClient.invalidateQueries({
              queryKey: ['interested-properties', contact.id],
            });
            queryClient.invalidateQueries({
              queryKey: ['contact-notes', contact.id],
            });
            queryClient.invalidateQueries({ queryKey: ['conversations'] });
          }}
        />
      ) : null}
    </View>
  );
}

/** Search-and-pick modal over inventory, used to assign interest properties. */
export function PropertyPicker({
  visible,
  excludeIds,
  onClose,
  onSelect,
  title = 'Assign property',
  actionLabel = 'Assign',
}: {
  visible: boolean;
  excludeIds: string[];
  onClose: () => void;
  onSelect: (propertyId: string) => void;
  title?: string;
  actionLabel?: string;
}) {
  const { colors, fonts: f } = useTheme();
  const [q, setQ] = useState('');

  const { data: results, isLoading } = useQuery({
    queryKey: ['property-assign-search', q],
    enabled: visible,
    queryFn: async () => {
      let query = supabase
        .from('properties')
        .select('id, title, location, price, status, images, property_code')
        .order('created_at', { ascending: false })
        .limit(25);
      const term = q.trim();
      if (term) {
        query = query.or(
          `title.ilike.%${term}%,property_code.ilike.%${term}%,location.ilike.%${term}%`
        );
      }
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as Property[];
    },
  });

  const filtered = (Array.isArray(results) ? results : []).filter(
    (p) => !excludeIds.includes(p.id)
  );

  return (
    <BottomSheet visible={visible} onClose={onClose} title={title}>
      <View
        style={{
          paddingHorizontal: spacing.lg,
          gap: spacing.md,
          flexShrink: 1,
        }}
      >
        <SearchBar
          value={q}
          onChangeText={setQ}
          placeholder="Search by title, code or location"
          autoFocus
        />
        <View style={{ maxHeight: 400, flexShrink: 1 }}>
          {isLoading ? (
            <View style={{ paddingVertical: spacing.xl, alignItems: 'center' }}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : filtered.length === 0 ? (
            <EmptyState
              icon="business-outline"
              title="No properties found"
              subtitle="Try a different search term."
            />
          ) : (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ gap: spacing.sm }}
            >
              {filtered.map((p) => (
                <Pressable
                  key={p.id}
                  onPress={() => onSelect(p.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`${actionLabel} ${p.title}`}
                  style={[
                    styles.pickerRow,
                    {
                      backgroundColor: colors.glass,
                      borderColor: colors.glassBorder,
                    },
                  ]}
                >
                  {p.images?.[0] ? (
                    <Image
                      source={{ uri: storagePublicUrl(p.images[0]) }}
                      style={styles.propertyThumb}
                    />
                  ) : (
                    <View
                      style={[
                        styles.propertyThumb,
                        {
                          backgroundColor: colors.surfaceSunken,
                          alignItems: 'center',
                          justifyContent: 'center',
                        },
                      ]}
                    >
                      <Ionicons
                        name="business-outline"
                        size={20}
                        color={colors.textFaint}
                      />
                    </View>
                  )}
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text
                      style={{
                        fontSize: 14,
                        fontFamily: f.bold,
                        color: colors.text,
                      }}
                      numberOfLines={1}
                    >
                      {p.property_code ? `[${p.property_code}] ` : ''}
                      {p.title}
                    </Text>
                    <Text
                      style={{ fontSize: 12, color: colors.textMuted }}
                      numberOfLines={1}
                    >
                      {[p.location, p.status].filter(Boolean).join(' · ')}
                    </Text>
                    <Text
                      style={{
                        fontSize: 12.5,
                        fontFamily: f.bold,
                        color: colors.primary,
                      }}
                    >
                      {formatInr(p.price)}
                    </Text>
                  </View>
                  <Ionicons
                    name="add-circle"
                    size={22}
                    color={colors.primary}
                  />
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>
      </View>
    </BottomSheet>
  );
}

/**
 * Contact tags: toggle the account's tags on/off for this contact via
 * the contact_tags join — web parity with the detail view's Tags tab.
 * Accounts accumulate dozens of tags, so the cloud collapses to two
 * rows with a "more" chip; rows are measured (chips wrap by width),
 * not counted.
 */
export function ContactTags({ contactId }: { contactId: string }) {
  const { colors, fonts: f } = useTheme();
  const { show, dialogProps } = useAppDialog();
  const [expanded, setExpanded] = useState(false);
  const [chipH, setChipH] = useState(0);
  const [contentH, setContentH] = useState(0);
  const chipYs = useRef<Record<string, number>>({});

  const { data } = useQuery({
    queryKey: ['contact-tags', contactId],
    queryFn: async () => {
      const [allRes, linkedRes] = await Promise.all([
        supabase.from('tags').select('id, name, color').order('name'),
        supabase
          .from('contact_tags')
          .select('tag_id')
          .eq('contact_id', contactId),
      ]);
      if (allRes.error) throw allRes.error;
      if (linkedRes.error) throw linkedRes.error;
      return {
        all: (allRes.data ?? []) as TagRow[],
        linked: (linkedRes.data ?? []).map((r: { tag_id: string }) => r.tag_id),
      };
    },
  });

  const linked = useMemo(() => new Set(data?.linked ?? []), [data?.linked]);

  // Applied tags lead, the rest keep their alphabetical order behind
  // them (sort is stable, and `all` already arrives ordered by name).
  //
  // The grouping is frozen at the first load rather than tracking
  // `linked`: re-sorting on every toggle would slide the chip out from
  // under the finger that just tapped it, and with the two-row clamp it
  // could disappear behind "Show more" mid-tap. A newly applied tag
  // moves to the front the next time the screen opens.
  const [pinned, setPinned] = useState<{
    contactId: string;
    ids: Set<string>;
  } | null>(null);
  if (data && pinned?.contactId !== contactId) {
    // Adjusting state during render, not in an effect: React re-renders
    // this component before committing, so no extra frame and no
    // cascade. Re-pins when the screen switches contact.
    setPinned({ contactId, ids: new Set(data.linked) });
  }

  const orderedTags = useMemo(() => {
    if (!data) return [];
    const lead = pinned?.contactId === contactId ? pinned.ids : linked;
    return [...data.all].sort(
      (a, b) => Number(lead.has(b.id)) - Number(lead.has(a.id))
    );
  }, [data, pinned, linked, contactId]);

  async function toggle(tagId: string, selected: boolean) {
    if (selected) {
      const { data: removed, error } = await supabase
        .from('contact_tags')
        .delete()
        .eq('contact_id', contactId)
        .eq('tag_id', tagId)
        .select('tag_id');
      if (error || !removed?.length) {
        haptic.warn();
        show({
          title: 'Could not update tags',
          message: error
            ? friendlyError(error.message)
            : 'That tag is no longer on this contact. Pull to refresh and try again.',
        });
        return;
      }
    } else {
      const { error } = await supabase
        .from('contact_tags')
        .insert({ contact_id: contactId, tag_id: tagId });
      if (error) {
        haptic.warn();
        show({
          title: 'Could not update tags',
          message: friendlyError(error.message),
        });
        return;
      }
    }
    haptic.tap();
    queryClient.invalidateQueries({ queryKey: ['contact-tags', contactId] });
    queryClient.invalidateQueries({ queryKey: ['contacts'] });
  }

  // Two measured rows; the estimate only covers the frame before the
  // first chip's onLayout lands, so the collapsed clamp never flashes
  // the full cloud.
  const collapsedH = (chipH || 33) * 2 + spacing.sm;
  const overflows = contentH > collapsedH + 1;
  const hiddenCount = overflows
    ? Object.values(chipYs.current).filter(
        (y) => y >= collapsedH - (chipH || 33) / 2
      ).length
    : 0;

  return (
    <View style={{ gap: spacing.sm }}>
      <AppDialog {...dialogProps} />
      <SectionLabel text="Tags" />
      {!data ? null : data.all.length === 0 ? (
        <Text style={{ fontSize: 12.5, color: colors.textFaint }}>
          No tags created yet — add tags from the web app, then apply them here.
        </Text>
      ) : (
        <>
          <View
            style={
              !expanded
                ? { maxHeight: collapsedH, overflow: 'hidden' }
                : undefined
            }
          >
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: spacing.sm,
              }}
              onLayout={(e) => setContentH(e.nativeEvent.layout.height)}
            >
              {orderedTags.map((t, i) => {
                const selected = linked.has(t.id);
                return (
                  <Pressable
                    key={t.id}
                    onPress={() => toggle(t.id, selected)}
                    onLayout={(e) => {
                      chipYs.current[t.id] = e.nativeEvent.layout.y;
                      if (i === 0) setChipH(e.nativeEvent.layout.height);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`${selected ? 'Remove' : 'Add'} tag ${t.name}`}
                    accessibilityState={{ selected }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                      borderRadius: radius.full,
                      backgroundColor: selected
                        ? colors.primarySoft
                        : colors.surface,
                      borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth,
                      borderColor: selected ? colors.primary : colors.border,
                    }}
                  >
                    {t.color ? (
                      <View
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 4,
                          backgroundColor: t.color,
                        }}
                      />
                    ) : null}
                    <Text
                      style={{
                        fontSize: 13,
                        fontFamily: f.semibold,
                        color: selected ? colors.primary : colors.textMuted,
                      }}
                    >
                      {t.name}
                    </Text>
                    {selected ? (
                      <Ionicons
                        name="checkmark"
                        size={13}
                        color={colors.primary}
                      />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
          {overflows || expanded ? (
            <Pressable
              onPress={() => {
                haptic.tap();
                setExpanded(!expanded);
              }}
              accessibilityRole="button"
              accessibilityLabel={
                expanded ? 'Show fewer tags' : 'Show all tags'
              }
              accessibilityState={{ expanded }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                alignSelf: 'flex-start',
                gap: 4,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: radius.full,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.border,
                backgroundColor: colors.surface,
              }}
            >
              <Ionicons
                name={expanded ? 'chevron-up' : 'chevron-down'}
                size={13}
                color={colors.primary}
              />
              <Text
                style={{
                  fontSize: 13,
                  fontFamily: f.semibold,
                  color: colors.primary,
                }}
              >
                {expanded
                  ? 'Show less'
                  : hiddenCount > 0
                    ? `${hiddenCount} more`
                    : 'More'}
              </Text>
            </Pressable>
          ) : null}
        </>
      )}
    </View>
  );
}

/** Web Agents tab: contact_notes for this contact — add + newest-first list. */
export function AgentNotes({
  contactId,
  title = 'Notes',
  onComposerFocus,
}: {
  contactId: string;
  title?: string;
  onComposerFocus?: () => void;
}) {
  const { colors } = useTheme();
  const session = useAuthStore((s) => s.session);
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const { show, dialogProps } = useAppDialog();

  const { data: notes } = useQuery({
    queryKey: ['contact-notes', contactId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('contact_notes')
        .select('id, contact_id, note_text, created_at')
        .eq('contact_id', contactId)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as ContactNote[];
    },
  });

  async function addNote() {
    if (!text.trim() || !session || !accountId) return;
    setSaving(true);
    const { error } = await supabase.from('contact_notes').insert({
      contact_id: contactId,
      user_id: session.user.id,
      account_id: accountId,
      note_text: text.trim(),
    });
    setSaving(false);
    if (error) {
      haptic.warn();
      show({
        title: 'Could not add note',
        message: friendlyError(error.message),
      });
      return;
    }
    haptic.success();
    setText('');
    queryClient.invalidateQueries({ queryKey: ['contact-notes', contactId] });
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <AppDialog {...dialogProps} />
      <SectionLabel text={title} />
      <TextField
        testID="contact-notes-input"
        placeholder="Add brief details, todo points, tasks…"
        value={text}
        onChangeText={setText}
        multiline
        onFocus={onComposerFocus}
      />
      <View testID="contact-notes-submit">
        <PrimaryButton
          label="Add note"
          busy={saving}
          disabled={!text.trim()}
          onPress={addNote}
        />
      </View>
      {(notes ?? []).map((n) => (
        <View
          key={n.id}
          style={[
            styles.noteCard,
            { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          ]}
        >
          <Text style={{ fontSize: 13.5, lineHeight: 19, color: colors.text }}>
            {n.note_text}
          </Text>
          <Text style={{ fontSize: 11, color: colors.textFaint }}>
            {chatListTime(n.created_at)}
          </Text>
        </View>
      ))}
      {notes && notes.length === 0 ? (
        <Text
          style={{
            fontSize: 12.5,
            color: colors.textFaint,
            textAlign: 'center',
          }}
        >
          No notes recorded yet
        </Text>
      ) : null}
    </View>
  );
}

const EVENT_ICONS: Record<
  string,
  React.ComponentProps<typeof Ionicons>['name']
> = {
  site_visit: 'location-outline',
  meeting: 'people-outline',
  call: 'call-outline',
  follow_up: 'repeat-outline',
  document: 'document-text-outline',
  other: 'calendar-outline',
};

/**
 * Web Agents tab SCHEDULE: every appointment involving this contact —
 * primary attendee OR in the multi-attendee contact_ids array —
 * upcoming first, recent history below, plus a prefilled Schedule
 * shortcut into the new-appointment form.
 */
export function AgentSchedule({ contact }: { contact: Contact }) {
  const { colors, fonts: f } = useTheme();
  const { data: rows } = useQuery({
    queryKey: ['contact-appointments', contact.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('appointments')
        .select('id, title, start_time, location, status, event_type')
        .or(`contact_id.eq.${contact.id},contact_ids.cs.{${contact.id}}`)
        .order('start_time', { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as Appointment[];
    },
  });

  const now = Date.now();
  const upcoming = (rows ?? [])
    .filter(
      (r) => r.status === 'scheduled' && new Date(r.start_time).getTime() >= now
    )
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
  const history = (rows ?? [])
    .filter((r) => !upcoming.includes(r))
    .slice(0, 10);

  function statusColor(status: Appointment['status']) {
    if (status === 'completed') return colors.success;
    if (status === 'cancelled') return colors.danger;
    return colors.primary;
  }

  function renderRow(appt: Appointment) {
    const when = new Date(appt.start_time);
    return (
      <View
        key={appt.id}
        style={[styles.apptRow, { borderTopColor: colors.border }]}
      >
        <View
          style={[styles.apptIcon, { backgroundColor: colors.surfaceSunken }]}
        >
          <Ionicons
            name={EVENT_ICONS[appt.event_type ?? 'other'] ?? EVENT_ICONS.other}
            size={16}
            color={colors.primary}
          />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text
              style={{
                fontSize: 13.5,
                fontFamily: f.bold,
                color: colors.text,
                flexShrink: 1,
              }}
              numberOfLines={1}
            >
              {appt.title || 'Appointment'}
            </Text>
            <Tag label={appt.status} color={statusColor(appt.status)} />
          </View>
          <Text
            style={{ fontSize: 12, color: colors.textMuted }}
            numberOfLines={1}
          >
            {when.toLocaleDateString([], {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
            })}{' '}
            ·{' '}
            {when.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
            {appt.location ? `  ·  ${appt.location}` : ''}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <SectionLabel text="Schedule" />
        <Pressable
          onPress={() =>
            router.push(
              `/(app)/appointment-new?contactId=${contact.id}&contactName=${encodeURIComponent(contact.name ?? '')}&contactPhone=${encodeURIComponent(contact.phone ?? '')}`
            )
          }
          accessibilityRole="button"
          accessibilityLabel={`Schedule with ${contact.name || contactHandle(contact)}`}
          style={[
            styles.scheduleButton,
            { backgroundColor: colors.primarySoft },
          ]}
        >
          <Ionicons name="add" size={15} color={colors.primary} />
          <Text
            style={{
              fontSize: 12.5,
              fontFamily: f.bold,
              color: colors.primary,
            }}
          >
            Schedule
          </Text>
        </Pressable>
      </View>
      {rows && rows.length === 0 ? (
        <Text style={{ fontSize: 12.5, color: colors.textFaint }}>
          No appointments with this contact yet.
        </Text>
      ) : (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          ]}
        >
          {upcoming.map(renderRow)}
          {history.map(renderRow)}
        </View>
      )}
    </View>
  );
}

/** Web Agents tab: the requirements/brief editor on the detail pane. */
export function AgentRequirements({ agent }: { agent: Contact }) {
  const [text, setText] = useState(agent.requirements ?? '');
  const [saving, setSaving] = useState(false);
  const { show, dialogProps } = useAppDialog();

  async function save() {
    setSaving(true);
    const { data: saved, error } = await supabase
      .from('contacts')
      .update({
        requirements: text.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', agent.id)
      .select('id');
    setSaving(false);
    if (error || !saved?.length) {
      haptic.warn();
      show({
        title: 'Could not save',
        message: error
          ? friendlyError(error.message)
          : 'That agent is no longer there.',
      });
      return;
    }
    haptic.success();
    queryClient.invalidateQueries({ queryKey: ['agents-directory'] });
    queryClient.invalidateQueries({ queryKey: ['contact', agent.id] });
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <AppDialog {...dialogProps} />
      <SectionLabel text="Requirements & brief" />
      <TextField
        placeholder="Agent focus, target sublocalities, client profile, matching preferences…"
        value={text}
        onChangeText={setText}
        multiline
      />
      <PrimaryButton
        label="Save requirements"
        busy={saving}
        disabled={text === (agent.requirements ?? '')}
        onPress={save}
      />
    </View>
  );
}

/**
 * The right pane of the desktop Agents Directory: profile header with
 * the action row (call / WhatsApp / inbox / journey), the requirements
 * editor, showcase properties and notes — rendered beside the list on
 * wide screens.
 */
export function AgentDetail({ agent }: { agent: Contact }) {
  const { colors, fonts: f } = useTheme();
  const { startCall, callLogProps } = useCallLog();
  const name = agent.name || 'Unnamed Agent';

  const actions = [
    ...(hasPhone(agent)
      ? [
          {
            icon: 'call' as const,
            label: 'Call',
            onPress: () => startCall(agent),
          },
          {
            icon: 'logo-whatsapp' as const,
            label: 'WhatsApp',
            onPress: () => openWelcomeWhatsApp(agent),
          },
          {
            icon: 'chatbubbles' as const,
            label: 'Inbox',
            onPress: () => openConversation(agent.id),
          },
        ]
      : []),
    {
      icon: 'map-outline' as const,
      label: 'Journey',
      onPress: () => router.push(`/(app)/journey?contactId=${agent.id}`),
    },
  ];

  return (
    <View style={{ gap: spacing.lg }}>
      <View style={styles.header}>
        <Avatar
          name={agent.name || contactHandle(agent)}
          size={64}
          contact={agent}
        />
        <View style={{ flex: 1, gap: 4 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              flexWrap: 'wrap',
            }}
          >
            <Text
              style={{
                fontSize: 20,
                fontFamily: f.extrabold,
                color: colors.text,
                letterSpacing: -0.3,
              }}
            >
              {name}
            </Text>
            {agent.name_tag ? <Tag label={agent.name_tag} /> : null}
            <Tag label="Agent" color={colors.readTick} />
          </View>
          <Text
            style={{ fontSize: 13, color: colors.textMuted }}
            numberOfLines={1}
          >
            {[agent.company, agent.phone, agent.email]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
      </View>

      <View style={styles.actions}>
        {actions.map((a) => (
          <Pressable
            key={a.label}
            onPress={a.onPress}
            accessibilityRole="button"
            accessibilityLabel={a.label}
            style={[
              styles.actionButton,
              {
                backgroundColor: colors.glass,
                borderColor: colors.glassBorder,
              },
            ]}
          >
            <Ionicons name={a.icon} size={19} color={colors.primary} />
            <Text
              style={{
                fontSize: 12.5,
                fontFamily: f.semibold,
                color: colors.text,
              }}
            >
              {a.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <AgentProperties contactId={agent.id} />
      <AgentRequirements key={`req-${agent.id}`} agent={agent} />
      <AgentSchedule contact={agent} />
      <AgentNotes contactId={agent.id} title="Agent notes" />
      <AppDialog {...callLogProps} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  propertyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  propertyThumb: { width: 52, height: 52, borderRadius: radius.sm },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  noteCard: {
    gap: 6,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
  },
  apptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  apptIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scheduleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: radius.full,
    paddingLeft: 8,
    paddingRight: 12,
    minHeight: 32,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  actionButton: {
    alignItems: 'center',
    gap: 4,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
    width: 92,
  },
});
