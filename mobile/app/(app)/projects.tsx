import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { Stack, router } from 'expo-router';
import { useMemo, useState } from 'react';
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
import { EmptyState, SearchBar } from '@/components/ui';
import { useAuthStore } from '@/lib/auth-store';
import { fetchProjects } from '@/lib/project-feed';
import {
  filterProjects,
  projectWhere,
  type ProjectWithStats,
} from '@/lib/project-list';
import { radius, spacing, useTheme } from '@/lib/theme';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import {
  projectAvailabilityLine,
  projectBhkRange,
  projectPriceHeadline,
  projectRateHeadline,
  projectSoldPercent,
} from '@shared/lib/inventory/project-pricing';

export default function ProjectsScreen() {
  const { colors } = useTheme();
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const [search, setSearch] = useState('');
  const query = useQuery({
    queryKey: ['properties', 'projects', accountId],
    queryFn: () => fetchProjects(accountId as string),
    enabled: Boolean(accountId),
  });
  const pull = usePullRefresh(query.refetch);
  const shown = useMemo(
    () => filterProjects(query.data ?? [], search),
    [query.data, search]
  );

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: true, title: 'Projects' }} />
      {query.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : query.isError ? (
        <LoadErrorState
          title="Couldn’t load projects"
          onRetry={() => void query.refetch()}
        />
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(project) => project.id}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={pull.refreshing}
              onRefresh={pull.onRefresh}
              tintColor={colors.primary}
            />
          }
          ListHeaderComponent={
            query.data.length > 0 ? (
              <SearchBar
                testID="projects-search"
                value={search}
                onChangeText={setSearch}
                placeholder="Search project, builder or area"
              />
            ) : null
          }
          ListEmptyComponent={
            <EmptyState
              icon="business-outline"
              title={search ? 'No matching projects' : 'No projects yet'}
              subtitle={
                search
                  ? 'Try a different name, builder or area.'
                  : 'Create a project in the web app under Inventory → Projects and attach its units. It will appear here.'
              }
            />
          }
          renderItem={({ item }) => (
            <ProjectCard
              project={item}
              onPress={() =>
                router.push({
                  pathname: '/(app)/project/[id]',
                  params: { id: item.id, name: item.name },
                })
              }
            />
          )}
        />
      )}
    </View>
  );
}

function ProjectCard({
  project,
  onPress,
}: {
  project: ProjectWithStats;
  onPress: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const where = projectWhere(project);
  const rate = projectRateHeadline(project.stats);
  const bhk = projectBhkRange(project.stats);
  const soldPercent = projectSoldPercent(project.stats);

  return (
    <Pressable
      testID="project-card"
      accessibilityRole="button"
      accessibilityLabel={`Open units of ${project.name}`}
      onPress={onPress}
      style={[
        styles.card,
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
      ]}
    >
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text
            numberOfLines={1}
            style={{ color: colors.text, fontFamily: f.bold, fontSize: 16 }}
          >
            {project.name}
          </Text>
          {where ? (
            <Text
              numberOfLines={1}
              style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}
            >
              {where}
            </Text>
          ) : null}
        </View>
        {project.builder ? (
          <View
            style={[styles.builder, { backgroundColor: colors.surfaceSunken }]}
          >
            <Text
              numberOfLines={1}
              style={{ color: colors.textMuted, fontSize: 11 }}
            >
              {project.builder}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.headline}>
        <Text
          style={{ color: colors.text, fontFamily: f.extrabold, fontSize: 18 }}
        >
          {projectPriceHeadline(project.stats)}
        </Text>
        {rate ? (
          <Text
            style={{
              color: colors.primary,
              fontFamily: f.semibold,
              fontSize: 13,
            }}
          >
            {rate}
          </Text>
        ) : null}
        {bhk ? (
          <Text style={{ color: colors.textMuted, fontSize: 12 }}>{bhk}</Text>
        ) : null}
      </View>

      <View style={{ gap: 6 }}>
        <View style={styles.row}>
          <Text style={{ color: colors.text, fontSize: 12.5 }}>
            {projectAvailabilityLine(project.stats)}
          </Text>
          {project.stats.units > 0 ? (
            <Text style={{ color: colors.textMuted, fontSize: 12 }}>
              {soldPercent}%
            </Text>
          ) : (
            <Ionicons
              name="chevron-forward"
              size={16}
              color={colors.textFaint}
            />
          )}
        </View>
        {project.stats.units > 0 ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel="Units sold"
            accessibilityValue={{ min: 0, max: 100, now: soldPercent }}
            style={[styles.track, { backgroundColor: colors.surfaceSunken }]}
          >
            <View
              style={{
                width: `${soldPercent}%`,
                height: '100%',
                borderRadius: radius.full,
                backgroundColor: colors.primary,
              }}
            />
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: spacing.md, flexGrow: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  builder: {
    borderRadius: radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 3,
    maxWidth: '40%',
  },
  headline: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: spacing.md,
    rowGap: 2,
  },
  track: { height: 6, borderRadius: radius.full, overflow: 'hidden' },
});
