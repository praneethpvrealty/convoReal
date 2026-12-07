import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { LoadErrorState } from '@/components/load-error';
import { EmptyState } from '@/components/ui';
import { useAuthStore } from '@/lib/auth-store';
import { fetchProjectUnits } from '@/lib/project-feed';
import type { ProjectUnit } from '@/lib/project-list';
import { radius, spacing, useTheme } from '@/lib/theme';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import {
  unitDetailParts,
  unitLabel,
} from '@shared/lib/inventory/project-pricing';

export default function ProjectUnitsScreen() {
  const { colors } = useTheme();
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const query = useQuery({
    queryKey: ['properties', 'project-units', accountId, id],
    queryFn: () => fetchProjectUnits(accountId as string, id),
    enabled: Boolean(accountId && id),
  });
  const pull = usePullRefresh(query.refetch);

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: true, title: name || 'Project' }} />
      {query.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : query.isError ? (
        <LoadErrorState
          title="Couldn’t load units"
          onRetry={() => void query.refetch()}
        />
      ) : (
        <FlatList
          data={query.data}
          keyExtractor={(unit) => unit.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={pull.refreshing}
              onRefresh={pull.onRefresh}
              tintColor={colors.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="layers-outline"
              title="No units added yet"
              subtitle="Attach listings to this project in the web app under Inventory → Projects."
            />
          }
          renderItem={({ item }) => (
            <UnitRow
              unit={item}
              onPress={() =>
                router.push({
                  pathname: '/(app)/property/[id]',
                  params: { id: item.id },
                })
              }
            />
          )}
        />
      )}
    </View>
  );
}

function UnitRow({
  unit,
  onPress,
}: {
  unit: ProjectUnit;
  onPress: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const label = unitLabel(unit);
  const details = unitDetailParts(unit).join(' · ');

  return (
    <Pressable
      testID="project-unit"
      accessibilityRole="button"
      accessibilityLabel={`Open ${[label, unit.title].filter(Boolean).join(' ')}`}
      onPress={onPress}
      style={[
        styles.card,
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
      ]}
    >
      <View style={{ flex: 1, gap: 3 }}>
        <Text
          numberOfLines={1}
          style={{ color: colors.text, fontFamily: f.semibold, fontSize: 14 }}
        >
          {label ? (
            <Text style={{ color: colors.primary, fontFamily: f.bold }}>
              {label}
              {'  '}
            </Text>
          ) : null}
          {unit.title}
        </Text>
        {details ? (
          <Text
            numberOfLines={1}
            style={{ color: colors.textMuted, fontSize: 12 }}
          >
            {details}
          </Text>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: spacing.sm, flexGrow: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
});
