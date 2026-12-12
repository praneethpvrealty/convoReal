import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { JourneyNotesSheet } from '@/components/journey-notes-sheet';
import { DropBranchSheet } from '@/components/journey-reason-sheets';
import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { SectionLabel } from '@/components/ui';
import { ApiError, addJourneyItem, setJourneyBranchStatus } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { moveJourneyItem } from '@/lib/deal-workspace-api';
import { DEAL_SAVED_QUERY_KEYS } from '@/lib/deal-workspace';
import { haptic } from '@/lib/haptics';
import { loadJourneyItems, loadJourneyStages } from '@/lib/journey-items';
import { orderContactJourneyItems } from '@/lib/journey-overview';
import { supabase } from '@/lib/supabase';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { JourneyItem, JourneyStage } from '@/lib/types';
import { journeyLeadInterestLabel } from '@shared/lib/journey/lead-interest-labels';

interface InterestedProperty {
  id: string;
  title: string | null;
  property_code: string | null;
}

export function ContactJourney({
  contactId,
  lastInquiredPropertyId,
  showWhenEmpty,
}: {
  contactId: string;
  lastInquiredPropertyId?: string | null;
  showWhenEmpty: boolean;
}) {
  const { colors, fonts: f } = useTheme();
  const queryClient = useQueryClient();
  const profile = useAuthStore((state) => state.profile);
  const accountId = profile?.account_id;
  const canEdit = Boolean(
    profile && profile.account_role !== 'viewer' && !profile.is_read_only
  );
  const { show, close, dialogProps } = useAppDialog();
  const [moveTarget, setMoveTarget] = useState<JourneyItem | null>(null);
  const [dropTarget, setDropTarget] = useState<JourneyItem | null>(null);
  const [noteTarget, setNoteTarget] = useState<{
    item: JourneyItem;
    stage: JourneyStage;
  } | null>(null);
  const [showingCaptured, setShowingCaptured] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);

  const stagesQuery = useQuery({
    queryKey: ['journey-stages', accountId],
    enabled: Boolean(accountId),
    queryFn: () => loadJourneyStages(accountId!),
  });
  const itemsQuery = useQuery({
    queryKey: ['journey-branch-items', 'buyer', contactId],
    queryFn: () => loadJourneyItems('buyer', contactId, false),
  });
  const capturedQuery = useQuery({
    queryKey: ['journey-captured-items', 'buyer', contactId],
    queryFn: () => loadJourneyItems('buyer', contactId, true),
  });

  const interestedQuery = useQuery({
    queryKey: [
      'interested-properties',
      contactId,
      lastInquiredPropertyId ?? null,
      'journey',
    ],
    queryFn: async () => {
      const { data: inquiries, error: inquiryError } = await supabase
        .from('contact_property_inquiries')
        .select('property:properties(id, title, property_code)')
        .eq('contact_id', contactId);
      if (inquiryError) throw inquiryError;
      const byId = new Map<string, InterestedProperty>();
      for (const row of (inquiries ?? []) as unknown as {
        property: InterestedProperty | null;
      }[]) {
        if (row.property) byId.set(row.property.id, row.property);
      }
      if (lastInquiredPropertyId && !byId.has(lastInquiredPropertyId)) {
        const { data, error } = await supabase
          .from('properties')
          .select('id, title, property_code')
          .eq('id', lastInquiredPropertyId)
          .maybeSingle();
        if (error) throw error;
        if (data) byId.set(data.id, data as InterestedProperty);
      }
      return Array.from(byId.values());
    },
  });

  const stages = useMemo(() => stagesQuery.data ?? [], [stagesQuery.data]);
  const stageById = useMemo(
    () => new Map(stages.map((stage) => [stage.id, stage])),
    [stages]
  );
  const items = useMemo(
    () =>
      orderContactJourneyItems(
        itemsQuery.data ?? [],
        stages.map((stage) => stage.id)
      ),
    [itemsQuery.data, stages]
  );
  const captured = capturedQuery.data ?? [];
  const offJourney = useMemo(() => {
    const onJourney = new Set(
      [...(itemsQuery.data ?? []), ...(capturedQuery.data ?? [])].map(
        (item) => item.property_id
      )
    );
    return (interestedQuery.data ?? []).filter(
      (property) => !onJourney.has(property.id)
    );
  }, [capturedQuery.data, interestedQuery.data, itemsQuery.data]);

  const openFullJourney = () =>
    router.push(`/(app)/journey?contactId=${contactId}`);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['journey-branch-items'] }),
      queryClient.invalidateQueries({ queryKey: ['journey-captured-items'] }),
      queryClient.invalidateQueries({ queryKey: ['journey-overview-groups'] }),
      queryClient.invalidateQueries({ queryKey: ['journey-overview-states'] }),
      ...DEAL_SAVED_QUERY_KEYS.map((queryKey) =>
        queryClient.invalidateQueries({ queryKey })
      ),
    ]);
  }

  async function moveItem(item: JourneyItem, stage: JourneyStage) {
    setMoveTarget(null);
    try {
      await moveJourneyItem(item.id, stage.id);
    } catch (error) {
      haptic.warn();
      if (
        error instanceof ApiError &&
        error.status === 409 &&
        error.code === 'BROKERAGE_REQUIRED'
      ) {
        show({
          title: `${stage.name} needs the brokerage`,
          message:
            'Open the full journey to record the brokerage and finish this move.',
          actions: [
            { label: 'Cancel', variant: 'muted', onPress: close },
            {
              label: 'Open journey',
              variant: 'primary',
              onPress: () => {
                close();
                openFullJourney();
              },
            },
          ],
        });
        return;
      }
      show({
        title: 'Could not move',
        message: error instanceof Error ? error.message : 'Please try again.',
      });
      return;
    }
    haptic.success();
    await refresh();
  }

  async function changeStatus(
    item: JourneyItem,
    action: 'drop' | 'reactivate',
    reason?: string
  ) {
    let warning: string | null = null;
    try {
      await setJourneyBranchStatus({ itemId: item.id, action, reason });
    } catch (error) {
      if (!(
        error instanceof ApiError && error.code === 'LISTING_SYNC_FAILED'
      )) {
        haptic.warn();
        show({
          title: action === 'drop' ? 'Could not drop' : 'Could not reactivate',
          message: error instanceof Error ? error.message : 'Please try again.',
        });
        return;
      }
      warning = error.message;
    }
    setDropTarget(null);
    if (warning) {
      haptic.warn();
      show({
        title: action === 'drop' ? 'Branch dropped' : 'Branch reactivated',
        message: warning,
      });
    } else {
      haptic.success();
    }
    await refresh();
  }

  function askReactivate(item: JourneyItem) {
    const stageName = stageById.get(item.stage_id)?.name ?? 'current stage';
    show({
      title: `Reactivate at ${stageName}?`,
      message: item.drop_reason ?? undefined,
      actions: [
        { label: 'Cancel', variant: 'muted', onPress: close },
        {
          label: `Reactivate at ${stageName}`,
          variant: 'primary',
          onPress: () => {
            close();
            void changeStatus(item, 'reactivate');
          },
        },
      ],
    });
  }

  async function showCaptured() {
    if (!accountId || showingCaptured || captured.length === 0) return;
    setShowingCaptured(true);
    const { data: shown, error } = await supabase.rpc('journey_show_captured', {
      p_account_id: accountId,
      p_item_ids: captured.map((item) => item.id),
    });
    setShowingCaptured(false);
    if (error || !shown?.length) {
      haptic.warn();
      show({
        title: 'Could not show on journey',
        message: error?.message ?? 'Those items are no longer there.',
      });
      await refresh();
      return;
    }
    haptic.success();
    await refresh();
  }

  async function addToJourney(property: InterestedProperty) {
    if (addingId) return;
    setAddingId(property.id);
    try {
      await addJourneyItem({ contactId, propertyId: property.id });
      haptic.success();
      await refresh();
    } catch (error) {
      haptic.warn();
      show({
        title: 'Could not add to journey',
        message: error instanceof Error ? error.message : 'Please try again.',
      });
    } finally {
      setAddingId(null);
    }
  }

  const loading =
    itemsQuery.isLoading || stagesQuery.isLoading || capturedQuery.isLoading;
  const loadError =
    itemsQuery.error ?? stagesQuery.error ?? capturedQuery.error;
  if (
    !showWhenEmpty &&
    !loadError &&
    items.length === 0 &&
    captured.length === 0 &&
    offJourney.length === 0
  ) {
    return null;
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <AppDialog {...dialogProps} />
      <View style={styles.header}>
        <SectionLabel
          text={`Journey${itemsQuery.data ? ` (${items.length})` : ''}`}
        />
        <Pressable
          onPress={openFullJourney}
          accessibilityRole="button"
          accessibilityLabel="Open this contact's full journey"
          style={[styles.openButton, { backgroundColor: colors.primarySoft }]}
        >
          <Ionicons name="map-outline" size={14} color={colors.primary} />
          <Text
            style={{
              fontSize: 12.5,
              fontFamily: f.bold,
              color: colors.primary,
            }}
          >
            Open
          </Text>
        </Pressable>
      </View>

      {loadError ? (
        <Text style={{ fontSize: 12.5, color: colors.danger }}>
          Could not load the journey: {loadError.message}
        </Text>
      ) : loading ? (
        <Text style={{ fontSize: 12.5, color: colors.textFaint }}>
          Loading journey…
        </Text>
      ) : items.length === 0 &&
        captured.length === 0 &&
        offJourney.length === 0 ? (
        <Text style={{ fontSize: 12.5, color: colors.textFaint }}>
          Nothing on the journey yet — assign an interested property above or
          share a listing with this contact, and it appears here to move through
          stages, drop with a reason or add notes.
        </Text>
      ) : (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          ]}
        >
          {items.map((item, index) => {
            const stage = stageById.get(item.stage_id);
            const dropped = item.status === 'dropped';
            const interest = journeyLeadInterestLabel(item);
            const title = [
              item.property?.property_code
                ? `[${item.property.property_code}]`
                : null,
              item.property?.title || 'Property',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <View
                key={item.id}
                style={[
                  styles.row,
                  {
                    borderTopColor: colors.border,
                    borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                  },
                ]}
              >
                <Pressable
                  style={styles.rowMain}
                  onPress={() =>
                    router.push(`/(app)/property/${item.property_id}`)
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`Open property ${title}`}
                >
                  <View
                    style={[
                      styles.dot,
                      {
                        backgroundColor: dropped
                          ? colors.danger
                          : stage?.color || colors.primary,
                      },
                    ]}
                  />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 14,
                        fontFamily: f.semibold,
                        color: dropped ? colors.textFaint : colors.text,
                        textDecorationLine: dropped ? 'line-through' : 'none',
                      }}
                    >
                      {title}
                    </Text>
                    <Text
                      numberOfLines={dropped ? 3 : 1}
                      style={{
                        fontSize: 12,
                        fontFamily: f.bold,
                        color: dropped
                          ? colors.danger
                          : stage?.color || colors.textMuted,
                      }}
                    >
                      {dropped
                        ? `Dropped at ${stage?.name ?? 'this stage'}${item.drop_reason ? ` · ${item.drop_reason}` : ''}`
                        : [stage?.name ?? '—', interest]
                            .filter(Boolean)
                            .join(' · ')}
                    </Text>
                  </View>
                </Pressable>
                {canEdit && !dropped ? (
                  <Pressable
                    onPress={() => setMoveTarget(item)}
                    accessibilityRole="button"
                    accessibilityLabel="Move to stage"
                    hitSlop={8}
                  >
                    <Ionicons
                      name="arrow-forward-circle-outline"
                      size={20}
                      color={colors.textMuted}
                    />
                  </Pressable>
                ) : null}
                {stage ? (
                  <Pressable
                    onPress={() => setNoteTarget({ item, stage })}
                    accessibilityRole="button"
                    accessibilityLabel={
                      canEdit ? 'Add or view notes' : 'View notes'
                    }
                    hitSlop={8}
                  >
                    <Ionicons
                      name="document-text-outline"
                      size={19}
                      color={colors.textMuted}
                    />
                  </Pressable>
                ) : null}
                {canEdit ? (
                  <Pressable
                    onPress={() =>
                      dropped ? askReactivate(item) : setDropTarget(item)
                    }
                    accessibilityRole="button"
                    accessibilityLabel={
                      dropped
                        ? `Reactivate at ${stage?.name ?? 'current stage'}`
                        : `Drop at ${stage?.name ?? 'current stage'}`
                    }
                    hitSlop={8}
                  >
                    <Ionicons
                      name={dropped ? 'refresh-outline' : 'ban-outline'}
                      size={19}
                      color={dropped ? colors.primary : colors.textMuted}
                    />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
          {captured.length > 0 ? (
            <View
              style={[
                styles.row,
                {
                  borderTopColor: colors.border,
                  borderTopWidth:
                    items.length === 0 ? 0 : StyleSheet.hairlineWidth,
                },
              ]}
            >
              <Ionicons
                name="file-tray-outline"
                size={16}
                color={colors.warning}
              />
              <Text
                style={{ flex: 1, fontSize: 12.5, color: colors.textMuted }}
              >
                {captured.length} captured — not on the journey yet
              </Text>
              {canEdit ? (
                <Pressable
                  onPress={() => void showCaptured()}
                  disabled={showingCaptured}
                  accessibilityRole="button"
                  accessibilityLabel={`Show ${captured.length} captured on the journey`}
                  accessibilityState={{
                    disabled: showingCaptured,
                    busy: showingCaptured,
                  }}
                  hitSlop={8}
                  style={{ opacity: showingCaptured ? 0.5 : 1 }}
                >
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontFamily: f.bold,
                      color: colors.primary,
                    }}
                  >
                    Show
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {offJourney.map((property, index) => {
            const title = [
              property.property_code ? `[${property.property_code}]` : null,
              property.title || 'Property',
            ]
              .filter(Boolean)
              .join(' ');
            const adding = addingId === property.id;
            return (
              <View
                key={property.id}
                style={[
                  styles.row,
                  {
                    borderTopColor: colors.border,
                    borderTopWidth:
                      index === 0 && items.length === 0 && captured.length === 0
                        ? 0
                        : StyleSheet.hairlineWidth,
                  },
                ]}
              >
                <View
                  style={[
                    styles.dot,
                    { borderWidth: 1.5, borderColor: colors.textFaint },
                  ]}
                />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 14,
                      fontFamily: f.semibold,
                      color: colors.text,
                    }}
                  >
                    {title}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.textFaint }}>
                    Interested — not on the journey yet
                  </Text>
                </View>
                {canEdit ? (
                  <Pressable
                    onPress={() => void addToJourney(property)}
                    disabled={addingId !== null}
                    accessibilityRole="button"
                    accessibilityLabel={`Add ${title} to the journey`}
                    accessibilityState={{
                      disabled: addingId !== null,
                      busy: adding,
                    }}
                    style={[
                      styles.openButton,
                      {
                        backgroundColor: colors.primarySoft,
                        opacity: addingId !== null ? 0.5 : 1,
                      },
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
                      {adding ? 'Adding…' : 'Add'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
      {interestedQuery.error ? (
        <Text style={{ fontSize: 12.5, color: colors.danger }}>
          Could not check the interested properties:{' '}
          {interestedQuery.error.message}
        </Text>
      ) : null}

      <BottomSheet
        visible={moveTarget !== null}
        onClose={() => setMoveTarget(null)}
        title="Move to…"
      >
        <ScrollView style={sheetScrollArea}>
          {stages
            .filter((stage) => stage.id !== moveTarget?.stage_id)
            .map((stage) => (
              <Pressable
                key={stage.id}
                style={[styles.sheetRow, { borderTopColor: colors.border }]}
                onPress={() => moveTarget && void moveItem(moveTarget, stage)}
                accessibilityRole="button"
                accessibilityLabel={`Move to ${stage.name}`}
              >
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: stage.color || colors.primary },
                  ]}
                />
                <Text
                  style={{
                    fontSize: 15,
                    fontFamily: f.semibold,
                    color: colors.text,
                  }}
                >
                  {stage.name}
                </Text>
              </Pressable>
            ))}
        </ScrollView>
      </BottomSheet>

      <DropBranchSheet
        stageName={
          dropTarget
            ? (stageById.get(dropTarget.stage_id)?.name ?? 'current stage')
            : null
        }
        onClose={() => setDropTarget(null)}
        onSubmit={(reason) =>
          dropTarget
            ? changeStatus(dropTarget, 'drop', reason)
            : Promise.resolve()
        }
      />

      <JourneyNotesSheet
        key={noteTarget?.item.id ?? 'closed'}
        target={noteTarget}
        canEdit={canEdit}
        onClose={() => setNoteTarget(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  openButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: radius.full,
    paddingHorizontal: 12,
    minHeight: 32,
  },
  card: { borderWidth: 1, borderRadius: radius.lg, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 15,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
