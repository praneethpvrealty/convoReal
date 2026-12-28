import { Ionicons } from '@expo/vector-icons';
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

import { ApiError } from '@/lib/api';
import {
  prepareLiveFollowUp,
  recordLiveFollowUp,
} from '@/lib/copilot-live-transport';
import { haptic } from '@/lib/haptics';
import { radius, spacing, useTheme } from '@/lib/theme';
import { namedFollowUp } from '@shared/lib/broadcasts/personal-follow-up';
import {
  LIVE_FOLLOW_UP_HINT,
  LIVE_FOLLOW_UP_NOT_OPENED,
  LIVE_FOLLOW_UP_NOT_RECORDED,
  LIVE_FOLLOW_UP_NO_LINK_SENT,
  liveFollowUpDone,
  liveFollowUpPerson,
  liveFollowUpWords,
  nextLiveFollowUp,
  openedLiveFollowUp,
  startLiveFollowUp,
  type LiveFollowUpChat,
  type LiveFollowUpRun,
} from '@shared/lib/copilot/live/follow-up';
import type {
  LiveFollowUp as FollowUp,
  LiveResult,
} from '@shared/lib/copilot/live/protocol';

export function LiveFollowUp({
  result,
  followUp,
  onSent,
  onClose,
}: {
  result: LiveResult;
  followUp: FollowUp;
  onSent: (contactId: string) => void;
  onClose: () => void;
}) {
  const { colors, fonts: f, type } = useTheme();
  const [run, setRun] = useState(() => startLiveFollowUp(result));
  const [chat, setChat] = useState<LiveFollowUpChat | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const person = liveFollowUpPerson(run);
  const words = liveFollowUpWords(run);

  const openChat = async (at: LiveFollowUpRun) => {
    const who = liveFollowUpPerson(at);
    if (!who) return;
    try {
      const ready = await prepareLiveFollowUp(followUp, who.id);
      if (!ready) {
        setError(LIVE_FOLLOW_UP_NOT_OPENED);
        return;
      }
      setChat(ready);
      await Linking.openURL(ready.url);
      setRun(openedLiveFollowUp(at));
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? err.message
          : LIVE_FOLLOW_UP_NOT_OPENED
      );
    }
  };

  const onPrimary = async () => {
    if (!person || busy) return;
    haptic.tap();
    setBusy(true);
    setError(null);
    let next = run;
    if (run.opened) {
      if (!(await recordLiveFollowUp(followUp, person.id))) {
        setError(LIVE_FOLLOW_UP_NOT_RECORDED);
        setBusy(false);
        return;
      }
      onSent(person.id);
      next = nextLiveFollowUp(run, 'sent');
      setChat(null);
      setRun(next);
    }
    await openChat(next);
    setBusy(false);
  };

  const onSecondary = () => {
    haptic.tap();
    setError(null);
    setChat(null);
    setRun(nextLiveFollowUp(run, 'skipped'));
  };

  return (
    <View style={[styles.step, { borderTopColor: colors.border }]}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <Text style={[type.caption, { color: colors.textMuted }]}>
            {words.position}
          </Text>
          <Text
            style={{ color: colors.text, fontFamily: f.bold, fontSize: 15 }}
          >
            {person ? person.name : liveFollowUpDone(run)}
          </Text>
        </View>
        <Pressable
          onPress={onClose}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Back to the list"
        >
          <Ionicons name="close" size={20} color={colors.textFaint} />
        </Pressable>
      </View>
      {person ? (
        <>
          {person.warning ? (
            <View
              style={[styles.warning, { backgroundColor: colors.warningSoft }]}
            >
              <Text style={[type.caption, { color: colors.warning }]}>
                {person.warning}
              </Text>
            </View>
          ) : null}
          <ScrollView
            style={[styles.message, { backgroundColor: colors.surfaceSunken }]}
          >
            <Text
              style={[
                type.bodySmall,
                styles.words,
                { color: colors.text, lineHeight: 20 },
              ]}
            >
              {namedFollowUp(followUp.message, person.name)}
            </Text>
            {followUp.listing && (!chat || chat.linked) ? (
              <Text
                style={[
                  type.caption,
                  styles.words,
                  { color: colors.textMuted, paddingTop: 0 },
                ]}
              >
                With their own link to {followUp.listing.title}
              </Text>
            ) : null}
          </ScrollView>
          <Text style={[type.caption, { color: colors.textMuted }]}>
            {chat && followUp.listing && !chat.linked
              ? LIVE_FOLLOW_UP_NO_LINK_SENT
              : LIVE_FOLLOW_UP_HINT}
          </Text>
        </>
      ) : null}
      {error ? (
        <Text style={[type.caption, { color: colors.danger }]}>{error}</Text>
      ) : null}
      <Pressable
        onPress={person ? () => void onPrimary() : onClose}
        disabled={busy}
        accessibilityRole="button"
        style={[
          styles.primary,
          { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 },
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={colors.onPrimary} />
        ) : (
          <Ionicons
            name={person ? 'logo-whatsapp' : 'checkmark'}
            size={16}
            color={colors.onPrimary}
          />
        )}
        <Text
          numberOfLines={1}
          style={{ color: colors.onPrimary, fontFamily: f.bold, fontSize: 14 }}
        >
          {person ? words.primary : 'Done'}
        </Text>
      </Pressable>
      {person ? (
        <View style={styles.others}>
          <Pressable
            onPress={onSecondary}
            disabled={busy}
            accessibilityRole="button"
            style={[styles.other, { borderColor: colors.border }]}
          >
            <Text
              style={{
                color: colors.text,
                fontFamily: f.semibold,
                fontSize: 13,
              }}
            >
              {words.secondary}
            </Text>
          </Pressable>
          {chat ? (
            <Pressable
              onPress={() => {
                haptic.tap();
                Linking.openURL(chat.url)
                  .then(() => setRun(openedLiveFollowUp(run)))
                  .catch(() => setError(LIVE_FOLLOW_UP_NOT_OPENED));
              }}
              disabled={busy}
              accessibilityRole="button"
              style={[styles.other, { borderColor: colors.border }]}
            >
              <Text
                style={{
                  color: colors.text,
                  fontFamily: f.semibold,
                  fontSize: 13,
                }}
              >
                {run.opened ? 'Open again' : 'Open chat'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  step: { borderTopWidth: 1, padding: spacing.md, gap: spacing.sm },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  warning: { borderRadius: radius.md, padding: spacing.sm },
  message: { maxHeight: 130, borderRadius: radius.md },
  words: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  primary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.md,
    height: 44,
    paddingHorizontal: spacing.md,
  },
  others: { flexDirection: 'row', gap: spacing.sm },
  other: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: radius.md,
    height: 38,
  },
});
