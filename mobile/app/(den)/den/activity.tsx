import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  buyerActivitySummary,
  buyerCoverageNote,
  type BuyerMilestone,
} from '@shared/lib/den/activity-view';

import { Banner, EmptyState } from '@/components/ui';
import { fetchDenPropertyActivity } from '@/lib/den-api';
import { friendlyError } from '@/lib/errors';
import { radius, spacing, useTheme } from '@/lib/theme';
import { usePullRefresh } from '@/lib/use-pull-refresh';

function day(iso: string | null): string | null {
  return iso
    ? new Date(iso).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
      })
    : null;
}

export default function DenActivityScreen() {
  const { colors, fonts: f } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const activity = useQuery({
    queryKey: ['den-activity', id],
    queryFn: () => fetchDenPropertyActivity(String(id)),
    enabled: Boolean(id),
  });
  const pull = usePullRefresh(() => activity.refetch());
  const data = activity.data;

  const tone: Record<BuyerMilestone, string> = {
    shared: colors.textMuted,
    viewed: colors.primary,
    interested: colors.primary,
    visit_scheduled: colors.warning,
    visited: colors.success,
    not_proceeding: colors.danger,
  };

  const card = {
    backgroundColor: colors.glass,
    borderColor: colors.glassBorder,
  };

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl
          refreshing={pull.refreshing}
          onRefresh={pull.onRefresh}
          tintColor={colors.primary}
        />
      }
    >
      {activity.isError ? (
        <Banner kind="error" text={friendlyError(activity.error.message)} />
      ) : null}
      {!data ? null : !data.enabled ? (
        <EmptyState
          icon="eye-off-outline"
          title="Buyer activity isn't shared"
          subtitle={`${data.agency_name ?? 'Your agency'} hasn't turned on buyer activity for owners. Ask them for an update.`}
        />
      ) : (
        <>
          <Text style={{ fontSize: 13, color: colors.textMuted }}>
            {buyerActivitySummary(data)}
          </Text>
          <View style={styles.grid}>
            {[
              ['Buyers reached', data.totals.buyers],
              ['Viewed listing', data.totals.viewed],
              ['Interested', data.totals.interested],
              ['Visits done', data.totals.visits_done],
            ].map(([label, value]) => (
              <View key={String(label)} style={[styles.tile, card]}>
                <Text
                  style={{
                    fontSize: 20,
                    fontFamily: f.bold,
                    color: colors.text,
                  }}
                >
                  {value}
                </Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>
                  {label}
                </Text>
              </View>
            ))}
          </View>

          {data.totals.view_minutes > 0 || data.totals.anonymous_views > 0 ? (
            <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
              {data.totals.view_minutes > 0
                ? `Buyers spent ${data.totals.view_minutes} min on your listing. `
                : ''}
              {data.totals.anonymous_views > 0
                ? `${data.totals.anonymous_views} more views from visitors who haven't shared their number.`
                : ''}
            </Text>
          ) : null}

          {data.feedback.length > 0 ? (
            <View style={{ gap: spacing.xs }}>
              <Text
                style={{ fontSize: 13, fontFamily: f.bold, color: colors.text }}
              >
                Why buyers passed ({data.totals.not_proceeding})
              </Text>
              <View style={styles.chips}>
                {data.feedback.map((fb) => (
                  <View
                    key={fb.reason}
                    style={[styles.chip, { borderColor: colors.border }]}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontFamily: f.semibold,
                        color: colors.text,
                      }}
                    >
                      {fb.label} · {fb.count}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {data.buyers.length === 0 ? (
            <EmptyState
              icon="people-outline"
              title="No buyers yet"
              subtitle="Buyers your agency sends this listing to will show up here."
            />
          ) : (
            <View style={[styles.list, card]}>
              {data.buyers.map((b, index) => (
                <View
                  key={b.key}
                  style={[
                    styles.row,
                    index > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: colors.border,
                    },
                  ]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text
                      style={{
                        fontSize: 14,
                        fontFamily: f.semibold,
                        color: colors.text,
                      }}
                    >
                      {b.name}{' '}
                      <Text style={{ color: colors.textMuted }}>{b.phone}</Text>
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>
                      {[
                        b.views > 0 &&
                          `${b.views} view${b.views === 1 ? '' : 's'}`,
                        b.view_minutes > 0 && `${b.view_minutes} min`,
                        b.visits_done > 0 &&
                          `${b.visits_done} visit${b.visits_done === 1 ? '' : 's'}`,
                        b.reason_label,
                        b.next_visit_at
                          ? `Visit ${day(b.next_visit_at)}`
                          : day(b.last_activity_at),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontFamily: f.bold,
                      color: tone[b.milestone],
                    }}
                  >
                    {b.milestone_label}
                  </Text>
                </View>
              ))}
            </View>
          )}
          {buyerCoverageNote(data) ? (
            <Text style={{ fontSize: 12, color: colors.textFaint }}>
              {buyerCoverageNote(data)}
            </Text>
          ) : null}
          {data.truncated ? (
            <Text style={{ fontSize: 12, color: colors.textFaint }}>
              Showing the {data.buyers.length} most recent buyers.
            </Text>
          ) : null}
          <Text style={{ fontSize: 12, color: colors.textFaint }}>
            Buyer names and numbers are masked to protect their privacy.
            Conversations stay between the buyer and your agent.
          </Text>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, gap: spacing.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tile: {
    flexBasis: '47%',
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: 2,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  list: { borderWidth: 1, borderRadius: radius.lg, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
  },
});
