import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { Banner } from '@/components/ui';
import { useAuthStore } from '@/lib/auth-store';
import { haptic } from '@/lib/haptics';
import { fetchProjects, setPropertyProject } from '@/lib/project-feed';
import { projectLinkMessage, projectWhere } from '@/lib/project-list';
import { queryClient } from '@/lib/query';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { Property } from '@/lib/types';
import { projectAvailabilityLine } from '@shared/lib/inventory/project-pricing';

export function ProjectPickerSheet({
  property,
  visible,
  onClose,
  onSaved,
}: {
  property: Property;
  visible: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { colors, fonts: f } = useTheme();
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const projects = useQuery({
    queryKey: ['properties', 'projects', accountId],
    queryFn: () => fetchProjects(accountId as string),
    enabled: visible && Boolean(accountId),
  });
  const currentId = property.project_id ?? null;

  function closeSheet() {
    setError(null);
    onClose();
  }

  function createFromListing() {
    haptic.tap();
    closeSheet();
    router.push({
      pathname: '/(app)/project-new',
      params: {
        propertyId: property.id,
        name: property.project ?? '',
        sublocality: property.sublocality ?? '',
        city: property.city ?? '',
      },
    });
  }

  async function choose(projectId: string | null, projectName: string | null) {
    if (!accountId || savingId !== null) return;
    if (projectId === currentId) {
      closeSheet();
      return;
    }
    haptic.tap();
    setError(null);
    setSavingId(projectId ?? 'none');
    try {
      const moved = await setPropertyProject(accountId, property.id, projectId);
      if (!moved) {
        haptic.warn();
        setError('You do not have permission to change this listing.');
        return;
      }
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['property', property.id] });
      queryClient.invalidateQueries({ queryKey: ['properties'] });
      closeSheet();
      onSaved(projectLinkMessage(projectName, property.project));
    } catch {
      haptic.warn();
      setError('Could not update the project. Please try again.');
    } finally {
      setSavingId(null);
    }
  }

  return (
    <BottomSheet visible={visible} onClose={closeSheet} title="Add to project">
      <ScrollView
        style={[sheetScrollArea, { maxHeight: 440 }]}
        contentContainerStyle={styles.content}
      >
        {error ? <Banner kind="error" text={error} /> : null}
        <Pressable
          testID="project-new-from-listing"
          onPress={createFromListing}
          disabled={savingId !== null}
          accessibilityRole="button"
          accessibilityLabel="New project from this listing"
          style={[
            styles.row,
            {
              borderColor: colors.primary,
              backgroundColor: colors.primarySoft,
            },
          ]}
        >
          <Ionicons
            name="add-circle-outline"
            size={20}
            color={colors.primary}
          />
          <View style={{ flex: 1, gap: 2 }}>
            <Text
              style={{
                fontSize: 14.5,
                fontFamily: f.bold,
                color: colors.primary,
              }}
            >
              New project from this listing
            </Text>
            <Text style={{ fontSize: 12, color: colors.textMuted }}>
              Starts with its name and location; details can be found online.
            </Text>
          </View>
        </Pressable>
        {projects.isPending ? (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : projects.isError ? (
          <Banner
            kind="error"
            text="Could not load your projects. Please try again."
          />
        ) : projects.data.length === 0 ? (
          <Text
            style={{ color: colors.textMuted, fontSize: 13, lineHeight: 19 }}
          >
            No projects yet. Create the first one from this listing.
          </Text>
        ) : (
          projects.data.map((project) => {
            const active = project.id === currentId;
            const where = projectWhere(project);
            return (
              <Pressable
                key={project.id}
                testID="project-option"
                onPress={() => void choose(project.id, project.name)}
                disabled={savingId !== null}
                accessibilityRole="button"
                accessibilityLabel={`Add to ${project.name}`}
                accessibilityState={{ selected: active }}
                style={[
                  styles.row,
                  {
                    borderColor: active ? colors.primary : colors.glassBorder,
                    backgroundColor: active ? colors.primarySoft : colors.glass,
                  },
                ]}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 14.5,
                      fontFamily: active ? f.bold : f.semibold,
                      color: active ? colors.primary : colors.text,
                    }}
                  >
                    {project.name}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={{ fontSize: 12, color: colors.textMuted }}
                  >
                    {[where, projectAvailabilityLine(project.stats)]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                {savingId === project.id ? (
                  <ActivityIndicator color={colors.primary} />
                ) : active ? (
                  <Ionicons name="checkmark" size={18} color={colors.primary} />
                ) : null}
              </Pressable>
            );
          })
        )}
        {currentId ? (
          <Pressable
            testID="project-remove"
            onPress={() => void choose(null, null)}
            disabled={savingId !== null}
            accessibilityRole="button"
            accessibilityLabel="Remove from project"
            style={[styles.row, { borderColor: colors.glassBorder }]}
          >
            <Text
              style={{
                flex: 1,
                fontSize: 14.5,
                fontFamily: f.semibold,
                color: colors.danger,
              }}
            >
              Remove from project
            </Text>
            {savingId === 'none' ? (
              <ActivityIndicator color={colors.danger} />
            ) : null}
          </Pressable>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
});
