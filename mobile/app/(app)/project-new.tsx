import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { showAppDialog } from '@/components/app-dialog';
import { LoadErrorState } from '@/components/load-error';
import { Banner, PrimaryButton, TextField } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { fetchProject } from '@/lib/project-feed';
import { queryClient } from '@/lib/query';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { Project, ProjectReraRegistration } from '@shared/types';
import {
  applyProjectResearch,
  projectDraftFromListing,
  projectDraftPayload,
  MAX_PROJECT_RERA,
  changedProjectFields,
  newReraSuggestions,
  splitLines,
  toProjectDraft,
  withReraSuggestion,
  type ProjectDraft,
  type ProjectResearch,
} from '@shared/lib/projects/project-draft';

export default function ProjectNewScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{
    id?: string;
    propertyId?: string;
    name?: string;
    sublocality?: string;
    city?: string;
  }>();
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const editing = Boolean(params.id);
  const saved = useQuery({
    queryKey: ['properties', 'project', accountId, params.id],
    queryFn: () => fetchProject(accountId as string, params.id as string),
    enabled: Boolean(accountId && params.id),
  });

  if (!editing) {
    return (
      <ProjectForm
        propertyId={params.propertyId}
        initial={projectDraftFromListing({
          project: params.name,
          sublocality: params.sublocality,
          city: params.city,
        })}
      />
    );
  }
  if (saved.data) {
    return (
      <ProjectForm
        projectId={saved.data.id}
        initial={toProjectDraft(saved.data)}
      />
    );
  }
  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: true, title: 'Edit project' }} />
      {saved.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <LoadErrorState
          title="Couldn’t load this project"
          onRetry={() => void saved.refetch()}
        />
      )}
    </View>
  );
}

function ProjectForm({
  initial,
  projectId,
  propertyId,
}: {
  initial: ProjectDraft;
  projectId?: string;
  propertyId?: string;
}) {
  const { colors, fonts: f } = useTheme();
  const [baseline] = useState(initial);
  const [draft, setDraft] = useState<ProjectDraft>(initial);
  const [amenitiesText, setAmenitiesText] = useState(
    initial.amenities.join('\n')
  );
  const [highlightsText, setHighlightsText] = useState(
    initial.highlights.join('\n')
  );
  const [researching, setResearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filled, setFilled] = useState<string[] | null>(null);
  const [reraFound, setReraFound] = useState<ProjectReraRegistration[]>([]);
  const latest = useRef({ draft, amenitiesText, highlightsText });
  useEffect(() => {
    latest.current = { draft, amenitiesText, highlightsText };
  }, [draft, amenitiesText, highlightsText]);

  function set<K extends keyof ProjectDraft>(key: K, value: ProjectDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function setRegistration(
    index: number,
    key: keyof ProjectReraRegistration,
    value: string
  ) {
    set(
      'rera_registrations',
      draft.rera_registrations.map((row, i) =>
        i === index ? { ...row, [key]: value } : row
      )
    );
  }

  function withLists(
    current: ProjectDraft,
    lists = { amenitiesText, highlightsText }
  ): ProjectDraft {
    return {
      ...current,
      amenities: splitLines(lists.amenitiesText),
      highlights: splitLines(lists.highlightsText, 10),
    };
  }

  async function findOnline() {
    if (researching) return;
    if (draft.name.trim().length < 3) {
      setError('Enter the project name first.');
      return;
    }
    haptic.tap();
    setError(null);
    setFilled(null);
    setResearching(true);
    const asked = draft.name.trim();
    try {
      const { data } = await apiFetch<{ data: ProjectResearch | null }>(
        '/api/inventory/projects/research',
        {
          method: 'POST',
          timeoutMs: 60_000,
          body: JSON.stringify({
            name: draft.name,
            sublocality: draft.sublocality,
            city: draft.city,
          }),
        }
      );
      const now = latest.current;
      if (now.draft.name.trim() !== asked) return;
      if (!data) {
        setFilled([]);
        return;
      }
      const result = applyProjectResearch(withLists(now.draft, now), data);
      setDraft(result.draft);
      setAmenitiesText(result.draft.amenities.join('\n'));
      setHighlightsText(result.draft.highlights.join('\n'));
      setFilled(result.filled);
      setReraFound(newReraSuggestions(result.draft, data));
      haptic.success();
    } catch (e) {
      haptic.warn();
      setError(friendlyError(e instanceof ApiError ? e.message : 'Try again.'));
    } finally {
      setResearching(false);
    }
  }

  async function save() {
    if (saving) return;
    const ready = withLists(draft);
    const result = projectDraftPayload(ready);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      if (projectId) {
        const changes = changedProjectFields(baseline, ready);
        if (Object.keys(changes).length === 0) {
          router.back();
          return;
        }
        await apiFetch<{ data: { project: Project } }>(
          `/api/inventory/projects/${projectId}`,
          { method: 'PATCH', body: JSON.stringify(changes) }
        );
        haptic.success();
        queryClient.invalidateQueries({ queryKey: ['properties'] });
        router.back();
        return;
      }
      const { data } = await apiFetch<{
        data: { project: Project; attached: boolean };
      }>('/api/inventory/projects', {
        method: 'POST',
        body: JSON.stringify({
          ...ready,
          property_id: propertyId || undefined,
        }),
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['properties'] });
      if (propertyId) {
        queryClient.invalidateQueries({
          queryKey: ['property', propertyId],
        });
      }
      if (propertyId && !data.attached) {
        showAppDialog({
          title: 'Listing not added',
          message:
            'The project was created, but your listing could not be added to it. Open the listing and choose More → Add to project.',
        });
      }
      router.replace({
        pathname: '/(app)/project/[id]',
        params: { id: data.project.id, name: data.project.name },
      });
    } catch (e) {
      haptic.warn();
      setError(friendlyError(e instanceof ApiError ? e.message : 'Try again.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Stack.Screen
        options={{
          headerShown: true,
          title: projectId ? 'Edit project' : 'New project',
        }}
      />
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {propertyId ? (
          <Banner
            kind="info"
            text="Started from your listing. It joins this project when you create it."
          />
        ) : null}
        {error ? <Banner kind="error" text={error} /> : null}

        <TextField
          testID="project-name"
          label="Project name"
          placeholder="e.g. Prestige City Meridian Park"
          value={draft.name}
          onChangeText={(v) => set('name', v)}
        />
        <View style={styles.pair}>
          <View style={{ flex: 1 }}>
            <TextField
              label="Locality"
              value={draft.sublocality}
              onChangeText={(v) => set('sublocality', v)}
            />
          </View>
          <View style={{ flex: 1 }}>
            <TextField
              label="City"
              value={draft.city}
              onChangeText={(v) => set('city', v)}
            />
          </View>
        </View>

        <Pressable
          testID="project-find-online"
          onPress={() => void findOnline()}
          disabled={researching}
          accessibilityRole="button"
          accessibilityLabel="Find project details online"
          accessibilityState={{ busy: researching }}
          style={[
            styles.lookup,
            {
              backgroundColor: colors.primarySoft,
              borderColor: colors.primary,
            },
          ]}
        >
          {researching ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <Ionicons name="search" size={17} color={colors.primary} />
          )}
          <Text
            style={{
              color: colors.primary,
              fontFamily: f.bold,
              fontSize: 14,
            }}
          >
            {researching ? 'Searching the web…' : 'Find details online'}
          </Text>
        </Pressable>

        {filled ? (
          <Banner
            kind={filled.length > 0 ? 'success' : 'info'}
            text={
              filled.length > 0
                ? `Filled from the web: ${filled.join(', ')}. Check each one before you save.`
                : 'Nothing new was found online for this project. Fill in what you know.'
            }
          />
        ) : null}

        {draft.detail_sources.length > 0 ? (
          <Text style={{ color: colors.textMuted, fontSize: 12 }}>
            Sources: {draft.detail_sources.join(', ')}
          </Text>
        ) : null}

        <TextField
          label="Builder"
          value={draft.builder}
          onChangeText={(v) => set('builder', v)}
        />

        <View style={{ gap: spacing.sm }}>
          <Text
            style={{ color: colors.text, fontFamily: f.semibold, fontSize: 13 }}
          >
            RERA numbers
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: 12 }}>
            One per phase or block, as printed on each RERA certificate.
          </Text>
          {draft.rera_registrations.map((row, index) => (
            <View
              key={index}
              style={[styles.registration, { borderColor: colors.glassBorder }]}
            >
              <View style={{ flex: 1, gap: spacing.sm }}>
                <TextField
                  testID={`project-rera-${index}`}
                  label={`RERA number ${index + 1}`}
                  autoCapitalize="characters"
                  maxLength={80}
                  value={row.number}
                  onChangeText={(v) => setRegistration(index, 'number', v)}
                />
                <TextField
                  label="Covers"
                  placeholder="e.g. Phase 1 or Towers A–D"
                  maxLength={80}
                  value={row.covers}
                  onChangeText={(v) => setRegistration(index, 'covers', v)}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove RERA number ${index + 1}`}
                hitSlop={8}
                onPress={() =>
                  set(
                    'rera_registrations',
                    draft.rera_registrations.filter((_, i) => i !== index)
                  )
                }
              >
                <Ionicons
                  name="close-circle"
                  size={22}
                  color={colors.textFaint}
                />
              </Pressable>
            </View>
          ))}
          {draft.rera_registrations.length < MAX_PROJECT_RERA ? (
            <Pressable
              testID="project-add-rera"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => {
                haptic.tap();
                set('rera_registrations', [
                  ...draft.rera_registrations,
                  { number: '', covers: '' },
                ]);
              }}
            >
              <Text
                style={{
                  color: colors.primary,
                  fontFamily: f.bold,
                  fontSize: 13,
                }}
              >
                {draft.rera_registrations.length === 0
                  ? '+ Add a RERA number'
                  : '+ Add another RERA number'}
              </Text>
            </Pressable>
          ) : null}
          {reraFound.map((found) => (
            <View
              key={found.number}
              style={[
                styles.suggestion,
                {
                  borderColor: colors.warning,
                  backgroundColor: colors.warningSoft,
                },
              ]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text
                  style={{
                    color: colors.text,
                    fontFamily: f.semibold,
                    fontSize: 13,
                  }}
                >
                  Found online: {found.number}
                  {found.covers ? ` (${found.covers})` : ''}
                </Text>
                <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                  Not verified. Check it on the RERA portal before using it.
                </Text>
              </View>
              <Pressable
                testID="project-use-rera"
                accessibilityRole="button"
                accessibilityLabel={`Use RERA number ${found.number}`}
                hitSlop={8}
                onPress={() => {
                  haptic.tap();
                  const next = withReraSuggestion(
                    draft.rera_registrations,
                    found
                  );
                  if (!next) {
                    setError(
                      `A project holds up to ${MAX_PROJECT_RERA} RERA numbers. Remove one first.`
                    );
                    return;
                  }
                  set('rera_registrations', next);
                  setReraFound((prev) =>
                    prev.filter((r) => r.number !== found.number)
                  );
                }}
              >
                <Text
                  style={{
                    color: colors.primary,
                    fontFamily: f.bold,
                    fontSize: 13,
                  }}
                >
                  Use
                </Text>
              </Pressable>
            </View>
          ))}
        </View>

        <View style={styles.pair}>
          <View style={{ flex: 1 }}>
            <TextField
              label="Total units"
              keyboardType="numeric"
              value={draft.total_units}
              onChangeText={(v) => set('total_units', v)}
            />
          </View>
          <View style={{ flex: 1 }}>
            <TextField
              label="Towers"
              keyboardType="numeric"
              value={draft.towers}
              onChangeText={(v) => set('towers', v)}
            />
          </View>
        </View>
        <View style={styles.pair}>
          <View style={{ flex: 1 }}>
            <TextField
              label="Floors"
              keyboardType="numeric"
              value={draft.total_floors}
              onChangeText={(v) => set('total_floors', v)}
            />
          </View>
          <View style={{ flex: 1 }}>
            <TextField
              label="Land area (acres)"
              keyboardType="decimal-pad"
              value={draft.total_land_acres}
              onChangeText={(v) => set('total_land_acres', v)}
            />
          </View>
        </View>

        <TextField
          label="Possession date"
          placeholder="YYYY-MM-DD"
          value={draft.possession_date}
          onChangeText={(v) => set('possession_date', v)}
        />
        <TextField
          label="Clubhouse"
          multiline
          value={draft.clubhouse}
          onChangeText={(v) => set('clubhouse', v)}
        />
        <TextField
          label="Amenities"
          placeholder="One per line"
          multiline
          value={amenitiesText}
          onChangeText={setAmenitiesText}
        />
        <TextField
          label="Highlights"
          placeholder="One per line"
          multiline
          value={highlightsText}
          onChangeText={setHighlightsText}
        />
        <TextField
          label="Description"
          multiline
          value={draft.description}
          onChangeText={(v) => set('description', v)}
        />

        <Text style={{ color: colors.textFaint, fontSize: 12, lineHeight: 17 }}>
          Project photos and the brochure are added in the web app under
          Inventory → Projects.
        </Text>

        <PrimaryButton
          testID="project-create"
          label={projectId ? 'Save changes' : 'Create project'}
          onPress={() => void save()}
          busy={saving}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, gap: spacing.md },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pair: { flexDirection: 'row', gap: spacing.md },
  lookup: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
  },
  registration: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  suggestion: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
  },
});
