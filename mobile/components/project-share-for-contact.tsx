import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { EmptyState, PrimaryButton, SearchBar } from '@/components/ui';
import { useAuthStore } from '@/lib/auth-store';
import { haptic } from '@/lib/haptics';
import { fetchProjects } from '@/lib/project-feed';
import {
  fetchProjectShareStatus,
  shareProjectWithContact,
} from '@/lib/project-share';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { Contact } from '@/lib/types';
import {
  projectPickerRows,
  projectPickerWhere,
  projectShareContactResult,
  projectShareWasRecorded,
  PROJECT_SHARE_NOT_RECORDED_MESSAGE,
} from '@shared/lib/projects/project-share';

export function ProjectShareForContact({ contact }: { contact: Contact }) {
  const { colors, fonts: f } = useTheme();
  const { show, dialogProps } = useAppDialog();
  const accountId = useAuthStore((state) => state.profile?.account_id);
  const canSend = useAuthStore(
    (state) =>
      state.profile?.account_role !== 'viewer' && !state.profile?.is_read_only
  );
  const [projectId, setProjectId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<'business' | 'personal' | null>(null);

  const projects = useQuery({
    queryKey: ['properties', 'projects', accountId],
    enabled: Boolean(accountId),
    queryFn: () => fetchProjects(accountId as string),
  });
  const preview = useQuery({
    queryKey: ['project-share', projectId],
    enabled: Boolean(projectId),
    queryFn: () => fetchProjectShareStatus(projectId as string),
  });

  const rows = projectPickerRows(projects.data ?? [], search);
  const firstName = contact.name?.trim().split(/\s+/)[0] || 'They';
  const blocked = !projectId || busy !== null || !contact.phone;

  async function sendFromBusiness() {
    if (!projectId || busy) return;
    setBusy('business');
    const result = await shareProjectWithContact(
      projectId,
      contact.id,
      'business'
    );
    setBusy(null);
    const outcome = projectShareContactResult(result);
    if (outcome.tone === 'error') haptic.warn();
    else haptic.success();
    show({
      title:
        outcome.tone === 'error'
          ? 'Could not share'
          : outcome.tone === 'warning'
            ? 'Not recorded'
            : 'Project shared',
      message: outcome.message,
    });
  }

  async function sendPersonally() {
    if (!projectId || busy) return;
    setBusy('personal');
    const result = await shareProjectWithContact(
      projectId,
      contact.id,
      'personal'
    );
    if (!result.sent || !result.message) {
      setBusy(null);
      haptic.warn();
      show({ title: 'Could not share', message: result.error ?? 'Try again.' });
      return;
    }
    const opened = await Linking.openURL(
      `https://wa.me/${(result.phone ?? contact.phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(result.message)}`
    ).then(
      () => true,
      () => false
    );
    if (!opened) {
      setBusy(null);
      show({
        title: 'Could not open WhatsApp',
        message: 'Check that WhatsApp is installed on this phone.',
      });
      return;
    }
    const confirmed = await shareProjectWithContact(
      projectId,
      contact.id,
      'personal',
      true
    );
    setBusy(null);
    if (!projectShareWasRecorded(confirmed)) {
      show({
        title: 'Not recorded',
        message: PROJECT_SHARE_NOT_RECORDED_MESSAGE,
      });
    }
  }

  return (
    <View style={{ gap: spacing.md }} testID="project-share-for-contact">
      {(projects.data?.length ?? 0) > 6 ? (
        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder="Search your projects"
        />
      ) : null}

      {projects.isPending ? (
        <View style={{ paddingVertical: spacing.xl, alignItems: 'center' }}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : projects.isError ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => void projects.refetch()}
        >
          <Text style={{ fontSize: 12, color: colors.danger }}>
            Could not load your projects. Tap to retry.
          </Text>
        </Pressable>
      ) : rows.length === 0 ? (
        <EmptyState
          icon="business-outline"
          title={
            projects.data.length === 0
              ? 'No projects yet'
              : 'No project matches'
          }
          subtitle={
            projects.data.length === 0
              ? 'Create one from Properties → Projects.'
              : 'Try another search.'
          }
        />
      ) : (
        <View style={{ maxHeight: 240 }}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            nestedScrollEnabled
          >
            <View style={{ gap: spacing.sm }}>
              {rows.map((project) => {
                const checked = project.id === projectId;
                const where = projectPickerWhere(project);
                return (
                  <Pressable
                    key={project.id}
                    testID={`project-pick-${project.id}`}
                    onPress={() => {
                      haptic.tap();
                      setProjectId(project.id);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ checked }}
                    style={[
                      styles.row,
                      {
                        borderColor: checked
                          ? colors.primary
                          : colors.glassBorder,
                        backgroundColor: checked
                          ? colors.primarySoft
                          : colors.glass,
                      },
                    ]}
                  >
                    <Ionicons
                      name={checked ? 'radio-button-on' : 'radio-button-off'}
                      size={20}
                      color={checked ? colors.primary : colors.textFaint}
                    />
                    <View style={{ flex: 1 }}>
                      <Text
                        numberOfLines={1}
                        style={{
                          fontSize: 13.5,
                          fontFamily: f.bold,
                          color: colors.text,
                        }}
                      >
                        {project.name}
                      </Text>
                      {where ? (
                        <Text
                          numberOfLines={1}
                          style={{ fontSize: 11.5, color: colors.textMuted }}
                        >
                          {where}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>
      )}

      {projectId ? (
        preview.isPending ? (
          <View style={{ paddingVertical: spacing.lg, alignItems: 'center' }}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : preview.isError ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void preview.refetch()}
          >
            <Text style={{ fontSize: 12, color: colors.danger }}>
              Could not load the project message. Tap to retry.
            </Text>
          </Pressable>
        ) : (
          <View style={{ gap: spacing.xs }}>
            <View
              style={{
                borderWidth: 1,
                borderColor: colors.glassBorder,
                borderRadius: radius.md,
                padding: spacing.md,
              }}
            >
              <Text
                style={{ fontSize: 13.5, lineHeight: 20, color: colors.text }}
              >
                {preview.data.message}
              </Text>
            </View>
            <Text
              style={{ fontSize: 11, lineHeight: 16, color: colors.textFaint }}
            >
              {firstName} gets this with a greeting and their own tracked link,
              so their opens show under the project&apos;s Shared with list. A
              contact who has not messaged in the last 24 hours gets the
              approved project share template from the business number.
            </Text>
          </View>
        )
      ) : null}

      {canSend ? (
        <>
          <PrimaryButton
            label="Send from the business number"
            icon="paper-plane-outline"
            busy={busy === 'business'}
            disabled={blocked}
            onPress={() => void sendFromBusiness()}
          />
          <Pressable
            testID="project-share-personal"
            onPress={() => void sendPersonally()}
            disabled={blocked}
            accessibilityRole="button"
            accessibilityLabel="Send on my WhatsApp"
            style={[
              styles.secondary,
              { borderColor: colors.glassBorder, opacity: blocked ? 0.5 : 1 },
            ]}
          >
            {busy === 'personal' ? (
              <ActivityIndicator color={colors.primary} />
            ) : (
              <Ionicons name="logo-whatsapp" size={16} color={colors.text} />
            )}
            <Text
              style={{ fontSize: 13, fontFamily: f.bold, color: colors.text }}
            >
              Send on my WhatsApp
            </Text>
          </Pressable>
        </>
      ) : (
        <Text style={{ fontSize: 12, color: colors.textMuted }}>
          Your access is read-only, so you cannot send from here.
        </Text>
      )}
      <AppDialog {...dialogProps} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  secondary: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
  },
});
