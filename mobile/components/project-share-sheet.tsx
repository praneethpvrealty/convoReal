import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { ContactPickerSheet } from '@/components/contact-picker-sheet';
import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { Avatar } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import {
  fetchProjectShareStatus,
  shareProjectWithContact,
  shareProjectWithContacts,
} from '@/lib/project-share';
import { formatTimeAgo } from '@/lib/pulse-feed';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { Contact } from '@/lib/types';
import {
  MAX_PROJECT_SHARE_RECIPIENTS,
  projectShareEngagement,
  projectShareSummary,
  projectShareResultTitle,
  projectShareTotals,
  projectShareWasRecorded,
  PROJECT_SHARE_NOT_RECORDED_MESSAGE,
} from '@shared/lib/projects/project-share';

export function ProjectShareSheet({
  projectId,
  projectName,
  visible,
  onClose,
  canSend,
  fallbackMessage,
}: {
  projectId: string;
  projectName: string;
  visible: boolean;
  onClose: () => void;
  canSend: boolean;
  fallbackMessage: string;
}) {
  const { colors, fonts: f } = useTheme();
  const { show, dialogProps } = useAppDialog();
  const [picker, setPicker] = useState<'business' | 'personal' | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  const status = useQuery({
    queryKey: ['project-share', projectId],
    enabled: visible,
    queryFn: () => fetchProjectShareStatus(projectId),
  });
  const shares = status.data?.shares ?? [];
  const totals = status.data?.totals ?? projectShareTotals(shares);

  async function sendFromBusiness(contacts: Contact[]) {
    setPicker(null);
    if (contacts.length === 0) return;
    setProgress(`Sending 0 of ${contacts.length}`);
    const outcomes = await shareProjectWithContacts(
      projectId,
      contacts.map((contact) => contact.id),
      (done) => setProgress(`Sending ${done} of ${contacts.length}`)
    );
    setProgress(null);
    if (outcomes.some((outcome) => outcome.sent)) haptic.success();
    else haptic.warn();
    show({
      title: projectShareResultTitle(outcomes),
      message: projectShareSummary(outcomes),
    });
    void status.refetch();
  }

  async function sendPersonally(contact: Contact) {
    setPicker(null);
    setProgress('Preparing your message');
    const result = await shareProjectWithContact(
      projectId,
      contact.id,
      'personal'
    );
    setProgress(null);
    if (!result.sent || !result.message) {
      haptic.warn();
      show({
        title: 'Could not share',
        message: result.error ?? 'Try again.',
      });
      return;
    }
    const opened = await Linking.openURL(
      `https://wa.me/${(result.phone ?? contact.phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(result.message)}`
    ).then(
      () => true,
      () => false
    );
    if (!opened) {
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
    if (!projectShareWasRecorded(confirmed)) {
      show({
        title: 'Not recorded',
        message: PROJECT_SHARE_NOT_RECORDED_MESSAGE,
      });
    }
    void status.refetch();
  }

  async function shareElsewhere() {
    const message = status.data?.message || fallbackMessage;
    if (!message) return;
    await Share.share({ message }).catch(() => undefined);
  }

  const actions = [
    {
      id: 'business',
      needsSend: true,
      icon: 'business-outline' as const,
      title: 'Send from the business number',
      detail: `Pick up to ${MAX_PROJECT_SHARE_RECIPIENTS} saved contacts. Each gets their own tracked link.`,
      onPress: () => setPicker('business'),
    },
    {
      id: 'personal',
      needsSend: true,
      icon: 'logo-whatsapp' as const,
      title: 'Send on my WhatsApp',
      detail: 'Pick a saved contact. Opens WhatsApp with their tracked link.',
      onPress: () => setPicker('personal'),
    },
    {
      id: 'other',
      needsSend: false,
      icon: 'share-outline' as const,
      title: 'Other apps',
      detail: 'Share the message anywhere. Opens are not tracked.',
      onPress: () => void shareElsewhere(),
    },
  ].filter((action) => canSend || !action.needsSend);

  return (
    <BottomSheet visible={visible} onClose={onClose} title="Share project">
      <View
        style={{
          paddingHorizontal: spacing.lg,
          gap: spacing.md,
          flexShrink: 1,
        }}
      >
        <Text
          style={{ fontSize: 13, color: colors.textMuted }}
          numberOfLines={2}
        >
          {projectName}
        </Text>

        {progress ? (
          <View style={styles.progress}>
            <ActivityIndicator color={colors.primary} />
            <Text style={{ fontSize: 13, color: colors.textMuted }}>
              {progress}
            </Text>
          </View>
        ) : (
          actions.map((action) => (
            <Pressable
              key={action.id}
              testID={`project-share-${action.id}`}
              accessibilityRole="button"
              accessibilityLabel={action.title}
              onPress={() => {
                haptic.tap();
                action.onPress();
              }}
              style={[
                styles.row,
                {
                  backgroundColor: colors.glass,
                  borderColor: colors.glassBorder,
                },
              ]}
            >
              <Ionicons name={action.icon} size={22} color={colors.primary} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text
                  style={{
                    fontSize: 14.5,
                    fontFamily: f.semibold,
                    color: colors.text,
                  }}
                >
                  {action.title}
                </Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>
                  {action.detail}
                </Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={18}
                color={colors.textFaint}
              />
            </Pressable>
          ))
        )}

        <Text
          style={{ fontSize: 14.5, fontFamily: f.bold, color: colors.text }}
        >
          Shared with
        </Text>
        {status.isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : status.isError ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void status.refetch()}
          >
            <Text style={{ fontSize: 12.5, color: colors.warning }}>
              Could not load who this was shared with. Tap to retry.
            </Text>
          </Pressable>
        ) : shares.length === 0 ? (
          <Text
            style={{ fontSize: 12.5, lineHeight: 18, color: colors.textMuted }}
          >
            Nobody yet. Send it to a saved contact to see who opens it.
          </Text>
        ) : (
          <>
            <Text
              testID="project-share-totals"
              style={{ fontSize: 12.5, color: colors.textMuted }}
            >
              {totals.shared} shared · {totals.opened} opened ·{' '}
              {totals.listingViews} listing view
              {totals.listingViews === 1 ? '' : 's'}
            </Text>
            <ScrollView
              style={[sheetScrollArea, { maxHeight: 260 }]}
              contentContainerStyle={{ gap: spacing.sm }}
            >
              {shares.map((row) => {
                const label = row.name || row.phone || 'Unknown';
                const opened = row.opens + row.listing_views > 0;
                return (
                  <View
                    key={row.contact_id}
                    style={[
                      styles.row,
                      {
                        backgroundColor: colors.glass,
                        borderColor: colors.glassBorder,
                      },
                    ]}
                  >
                    <Avatar name={label} size={36} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        style={{
                          fontSize: 14,
                          fontFamily: f.semibold,
                          color: colors.text,
                        }}
                        numberOfLines={1}
                      >
                        {label}
                      </Text>
                      <Text
                        style={{ fontSize: 12, color: colors.textMuted }}
                        numberOfLines={1}
                      >
                        {row.channel === 'business'
                          ? 'Business number'
                          : 'My WhatsApp'}{' '}
                        · {formatTimeAgo(row.last_shared_at)}
                      </Text>
                      <Text
                        style={{
                          fontSize: 12,
                          fontFamily: opened ? f.semibold : undefined,
                          color: opened ? colors.primary : colors.textFaint,
                        }}
                        numberOfLines={1}
                      >
                        {projectShareEngagement(row)}
                        {row.last_opened_at
                          ? ` · ${formatTimeAgo(row.last_opened_at)}`
                          : ''}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          </>
        )}
      </View>

      <ContactPickerSheet
        visible={picker === 'business'}
        onClose={() => setPicker(null)}
        multiSelect
        recentWhenEmpty
        maxSelections={MAX_PROJECT_SHARE_RECIPIENTS}
        confirmLabel="Send"
        title="Send from the business number"
        hint="Contacts who have not messaged in the last 24 hours get the approved project share template, or the listings update template until that one is approved."
        onSelectMany={(contacts) => void sendFromBusiness(contacts)}
      />
      <ContactPickerSheet
        visible={picker === 'personal'}
        onClose={() => setPicker(null)}
        recentWhenEmpty
        title="Send on my WhatsApp"
        onSelect={(contact) => void sendPersonally(contact)}
      />
      <AppDialog {...dialogProps} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  progress: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.lg,
  },
});
