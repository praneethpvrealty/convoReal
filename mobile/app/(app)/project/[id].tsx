import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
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
import { ProjectShareSheet } from '@/components/project-share-sheet';
import { EmptyState } from '@/components/ui';
import { useAuthStore } from '@/lib/auth-store';
import { haptic } from '@/lib/haptics';
import { fetchProject, fetchProjectUnits } from '@/lib/project-feed';
import {
  listingsHeading,
  projectFacts,
  type ProjectUnit,
} from '@/lib/project-list';
import { radius, spacing, useTheme } from '@/lib/theme';
import { getShowcaseUrl } from '@/lib/welcome-message';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import type { Project } from '@shared/types';
import { projectReraRegistrations } from '@shared/lib/projects/project-draft';
import { buildProjectShareMessage } from '@shared/lib/projects/project-share';
import {
  unitDetailParts,
  unitLabel,
} from '@shared/lib/inventory/project-pricing';

export default function ProjectUnitsScreen() {
  const { colors } = useTheme();
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const canWrite = useAuthStore(
    (s) => s.profile?.account_role !== 'viewer' && !s.profile?.is_read_only
  );
  const query = useQuery({
    queryKey: ['properties', 'project-units', accountId, id],
    queryFn: () => fetchProjectUnits(accountId as string, id),
    enabled: Boolean(accountId && id),
  });
  const project = useQuery({
    queryKey: ['properties', 'project', accountId, id],
    queryFn: () => fetchProject(accountId as string, id),
    enabled: Boolean(accountId && id),
  });
  const pull = usePullRefresh(async () => {
    await Promise.all([query.refetch(), project.refetch()]);
  });

  const [sharing, setSharing] = useState(false);
  const [fallbackMessage, setFallbackMessage] = useState('');

  async function shareProject() {
    if (!project.data || !query.data) return;
    haptic.tap();
    const base = await getShowcaseUrl().catch(() => null);
    setFallbackMessage(
      buildProjectShareMessage({
        project: project.data,
        units: query.data,
        showcaseBaseUrl: base,
      })
    );
    setSharing(true);
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: project.data?.name || name || 'Project',
          headerRight: () => (
            <View style={styles.headerActions}>
              <Pressable
                testID="project-share"
                onPress={() => void shareProject()}
                disabled={!project.data || !query.data}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Share project and its listings"
              >
                <Ionicons
                  name="share-social-outline"
                  size={23}
                  color={colors.primary}
                />
              </Pressable>
              {canWrite ? (
                <Pressable
                  testID="project-edit"
                  onPress={() =>
                    router.push({
                      pathname: '/(app)/project-new',
                      params: { id },
                    })
                  }
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Edit project"
                >
                  <Ionicons
                    name="create-outline"
                    size={24}
                    color={colors.primary}
                  />
                </Pressable>
              ) : null}
            </View>
          ),
        }}
      />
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
          ListHeaderComponent={
            <View>
              {project.data ? <ProjectDetails project={project.data} /> : null}
              {query.data.length > 0 ? (
                <SectionHeading
                  title={listingsHeading(query.data.length)}
                  subtitle="Tap a listing to open it"
                />
              ) : null}
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon="layers-outline"
              title="No units added yet"
              subtitle="Open a listing and choose More → Add to project to put it here."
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
      <ProjectShareSheet
        projectId={id}
        projectName={project.data?.name || name || 'Project'}
        visible={sharing}
        onClose={() => setSharing(false)}
        canSend={canWrite}
        fallbackMessage={fallbackMessage}
      />
    </View>
  );
}

function ProjectDetails({ project }: { project: Project }) {
  const { colors, fonts: f } = useTheme();
  const facts = projectFacts(project);
  const registrations = projectReraRegistrations(project);
  const amenities = project.amenities ?? [];
  const highlights = project.highlights ?? [];
  if (
    facts.length === 0 &&
    registrations.length === 0 &&
    !project.clubhouse &&
    amenities.length === 0 &&
    highlights.length === 0
  ) {
    return null;
  }
  const label = { color: colors.textFaint, fontFamily: f.bold, fontSize: 11 };
  const body = { color: colors.textMuted, fontSize: 12.5, lineHeight: 18 };

  return (
    <View>
      <SectionHeading title="About this project" />
      <View
        testID="project-details"
        style={[
          styles.details,
          { backgroundColor: colors.glass, borderColor: colors.glassBorder },
        ]}
      >
        {facts.length > 0 ? (
          <View style={{ gap: 2 }}>
            <Text style={label}>OVERVIEW</Text>
            <Text
              style={{
                color: colors.text,
                fontFamily: f.semibold,
                fontSize: 13,
              }}
            >
              {facts.join(' · ')}
            </Text>
          </View>
        ) : null}
        {registrations.length > 0 ? (
          <View style={{ gap: 2 }}>
            <Text style={label}>
              {registrations.length > 1 ? 'RERA NUMBERS' : 'RERA NUMBER'} (NOT
              VERIFIED)
            </Text>
            {registrations.map((row) => (
              <Text key={row.number} style={body}>
                {row.covers ? `${row.covers}: ` : ''}
                {row.number}
              </Text>
            ))}
          </View>
        ) : null}
        {highlights.length > 0 ? (
          <View style={{ gap: 2 }}>
            <Text style={label}>HIGHLIGHTS</Text>
            {highlights.map((item) => (
              <Text key={item} style={body}>
                • {item}
              </Text>
            ))}
          </View>
        ) : null}
        {project.clubhouse ? (
          <View style={{ gap: 2 }}>
            <Text style={label}>CLUBHOUSE</Text>
            <Text style={body}>{project.clubhouse}</Text>
          </View>
        ) : null}
        {amenities.length > 0 ? (
          <View style={{ gap: 2 }}>
            <Text style={label}>AMENITIES</Text>
            <Text style={body}>{amenities.join(', ')}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function SectionHeading({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <View accessibilityRole="header" style={styles.heading}>
      <Text style={{ color: colors.text, fontFamily: f.bold, fontSize: 16 }}>
        {title}
      </Text>
      {subtitle ? (
        <Text style={{ color: colors.textMuted, fontSize: 12 }}>
          {subtitle}
        </Text>
      ) : null}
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
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  heading: { gap: 2, marginTop: spacing.sm, marginBottom: spacing.sm },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  details: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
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
