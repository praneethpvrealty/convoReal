import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { LiveFollowUp } from '@/components/live-follow-up';
import { LivePeopleGroup } from '@/components/live-people-group';
import { InlineLoadError } from '@/components/load-error';
import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { PrimaryButton, TextField } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { liveAppHref } from '@/lib/copilot-live';
import { haptic } from '@/lib/haptics';
import { spacing, useTheme } from '@/lib/theme';
import { BROADCAST_MESSAGE_MAX } from '@shared/lib/broadcasts/carrier-template';
import {
  PERSONAL_SEND_LABEL,
  PERSONAL_SEND_WRITE,
  personalSendLinkLabel,
} from '@shared/lib/broadcasts/personal-follow-up';
import {
  LIVE_FOLLOW_UP_NOBODY,
  LIVE_FOLLOW_UP_START,
  settledFollowUp,
} from '@shared/lib/copilot/live/follow-up';
import type { LiveResult } from '@shared/lib/copilot/live/protocol';
import {
  liveTickedPeople,
  markLivePersonSent,
  tickLiveGroup,
  tickLivePerson,
} from '@shared/lib/copilot/live/ticks';

/**
 * The people a broadcast did not reach, messaged one chat at a time from the
 * member's own WhatsApp. Web parity: PersonalSendDialog.
 */
export function PersonalSendSheet({
  broadcastId,
  onSent,
  onClose,
}: {
  broadcastId: string;
  onSent: () => void;
  onClose: () => void;
}) {
  const { colors, fonts: f, type } = useTheme();
  const [edited, setEdited] = useState<LiveResult | null>(null);
  const [written, setWritten] = useState('');
  const [withLink, setWithLink] = useState(true);
  const [stepping, setStepping] = useState(false);

  const { data, isFetching, refetch } = useQuery({
    queryKey: ['broadcast-personal', broadcastId],
    queryFn: async () =>
      (
        await apiFetch<{ data: LiveResult }>(
          `/api/broadcasts/${broadcastId}/personal`
        )
      ).data,
    staleTime: Infinity,
    gcTime: 0,
    retry: 1,
  });

  const result = edited ?? data;
  const edit = (change: (shown: LiveResult) => LiveResult) =>
    setEdited((kept) => {
      const shown = kept ?? data;
      return shown ? change(shown) : null;
    });
  const followUp = result?.followUp;
  const settled = followUp
    ? settledFollowUp(followUp, { written, withLink })
    : null;
  const ticked = result ? liveTickedPeople(result).length : 0;

  function openContact(navigateTo: string) {
    const href = liveAppHref(navigateTo);
    if (!href) return;
    onClose();
    router.push(href as Href);
  }

  return (
    <BottomSheet visible onClose={onClose} title={PERSONAL_SEND_LABEL}>
      {result ? (
        <>
          <ScrollView
            style={sheetScrollArea}
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
          >
            <Text
              style={[
                type.bodySmall,
                { color: colors.text, fontFamily: f.semibold },
              ]}
            >
              {result.title}
            </Text>
            {(result.summary ?? result.text) ? (
              <Text style={[type.bodySmall, { color: colors.textMuted }]}>
                {result.summary ?? result.text}
              </Text>
            ) : null}
            {followUp && !followUp.message && !stepping ? (
              <TextField
                label={PERSONAL_SEND_WRITE}
                value={written}
                maxLength={BROADCAST_MESSAGE_MAX}
                onChangeText={setWritten}
                multiline
              />
            ) : null}
            {followUp?.listing && !stepping ? (
              <Pressable
                onPress={() => {
                  haptic.tap();
                  setWithLink((on) => !on);
                }}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: withLink }}
                style={styles.link}
              >
                <Ionicons
                  name={withLink ? 'checkbox' : 'square-outline'}
                  size={20}
                  color={withLink ? colors.primary : colors.textFaint}
                />
                <Text style={{ flex: 1, fontSize: 13, color: colors.text }}>
                  {personalSendLinkLabel(followUp.listing.title)}
                </Text>
              </Pressable>
            ) : null}
            {result.groups.map((group, index) => (
              <View
                key={group.heading ?? index}
                style={styles.group}
                pointerEvents={stepping ? 'none' : 'auto'}
              >
                <LivePeopleGroup
                  group={group}
                  onTick={(id) => edit((shown) => tickLivePerson(shown, id))}
                  onTickAll={(on) =>
                    edit((shown) => tickLiveGroup(shown, index, on))
                  }
                  onOpen={openContact}
                />
              </View>
            ))}
            {result.notes.map((note) => (
              <Text
                key={note}
                style={[type.caption, { color: colors.textMuted }]}
              >
                {note}
              </Text>
            ))}
          </ScrollView>
          {stepping && settled ? (
            <LiveFollowUp
              result={result}
              followUp={settled}
              onSent={(contactId) => {
                edit((shown) => markLivePersonSent(shown, contactId));
                onSent();
              }}
              onClose={() => setStepping(false)}
            />
          ) : followUp ? (
            <View style={styles.footer}>
              <PrimaryButton
                label={ticked ? LIVE_FOLLOW_UP_START : LIVE_FOLLOW_UP_NOBODY}
                disabled={!settled || ticked === 0}
                onPress={() => {
                  haptic.tap();
                  setStepping(true);
                }}
              />
            </View>
          ) : null}
        </>
      ) : isFetching ? (
        <ActivityIndicator color={colors.primary} style={styles.loading} />
      ) : (
        <View style={styles.footer}>
          <InlineLoadError
            label="Couldn’t load the people"
            onRetry={() => void refetch()}
          />
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    gap: spacing.md,
  },
  group: { gap: spacing.sm },
  link: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  loading: { paddingVertical: spacing.xl },
});
