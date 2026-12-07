import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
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

import { Banner, PrimaryButton, TextField } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { queryClient } from '@/lib/query';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { Project } from '@shared/types';
import {
  applyProjectResearch,
  projectDraftFromListing,
  projectDraftPayload,
  splitList,
  type ProjectDraft,
  type ProjectResearch,
} from '@shared/lib/projects/project-draft';

export default function ProjectNewScreen() {
  const { colors, fonts: f } = useTheme();
  const params = useLocalSearchParams<{
    propertyId?: string;
    name?: string;
    sublocality?: string;
    city?: string;
  }>();
  const [draft, setDraft] = useState<ProjectDraft>(() =>
    projectDraftFromListing({
      project: params.name,
      sublocality: params.sublocality,
      city: params.city,
    })
  );
  const [amenitiesText, setAmenitiesText] = useState('');
  const [highlightsText, setHighlightsText] = useState('');
  const [researching, setResearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filled, setFilled] = useState<string[] | null>(null);
  const [reraFound, setReraFound] = useState('');

  function set<K extends keyof ProjectDraft>(key: K, value: ProjectDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function withLists(current: ProjectDraft): ProjectDraft {
    return {
      ...current,
      amenities: splitList(amenitiesText),
      highlights: splitList(highlightsText, 10),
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
    try {
      const { data } = await apiFetch<{ data: ProjectResearch | null }>(
        '/api/inventory/projects/research',
        {
          method: 'POST',
          body: JSON.stringify({
            name: draft.name,
            sublocality: draft.sublocality,
            city: draft.city,
          }),
        }
      );
      if (!data) {
        setFilled([]);
        return;
      }
      const result = applyProjectResearch(withLists(draft), data);
      setDraft(result.draft);
      setAmenitiesText(result.draft.amenities.join(', '));
      setHighlightsText(result.draft.highlights.join('\n'));
      setFilled(result.filled);
      setReraFound(
        data.rera_number && data.rera_number !== draft.rera_number.trim()
          ? data.rera_number
          : ''
      );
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
      const { data } = await apiFetch<{
        data: { project: Project; attached: boolean };
      }>('/api/inventory/projects', {
        method: 'POST',
        body: JSON.stringify({
          ...ready,
          property_id: params.propertyId || undefined,
        }),
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['properties'] });
      if (params.propertyId) {
        queryClient.invalidateQueries({
          queryKey: ['property', params.propertyId],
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
      <Stack.Screen options={{ headerShown: true, title: 'New project' }} />
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {params.propertyId ? (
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
                ? `Filled from the web: ${filled.join(', ')}. Check each one before you create the project.`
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

        <TextField
          label="RERA number"
          autoCapitalize="characters"
          value={draft.rera_number}
          onChangeText={(v) => set('rera_number', v)}
        />
        {reraFound ? (
          <View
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
                Found online: {reraFound}
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                Not verified. Check it on the RERA portal before using it.
              </Text>
            </View>
            <Pressable
              testID="project-use-rera"
              accessibilityRole="button"
              accessibilityLabel="Use this RERA number"
              hitSlop={8}
              onPress={() => {
                haptic.tap();
                set('rera_number', reraFound);
                setReraFound('');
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
        ) : null}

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
          placeholder="Separate with commas"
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
          label="Create project"
          onPress={() => void save()}
          busy={saving}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, gap: spacing.md },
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
  suggestion: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
  },
});
