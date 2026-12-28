import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { ApiError } from '@/lib/api';
import { signOut } from '@/lib/auth-store';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { radius, spacing, useTheme } from '@/lib/theme';

interface DeleteAccountRowProps {
  /** What this user specifically loses — spelled out in the first prompt. */
  consequence: string;
  /** Performs the deletion. The session is torn down after it resolves,
   *  unless it says the login still opens a workspace in this app. */
  onDelete: () => Promise<{ ok: boolean; staySignedIn?: boolean }>;
  /** Runs last, e.g. to reset the Den/staff surface flag. */
  onDeleted?: (staySignedIn: boolean) => void;
}

/**
 * In-app account deletion — required of every app that can create an
 * account (App Store Guideline 5.1.1(v)). Two prompts, because the
 * action is irreversible and the second one is the last exit.
 */
export function DeleteAccountRow({
  consequence,
  onDelete,
  onDeleted,
}: DeleteAccountRowProps) {
  const { colors, fonts: f } = useTheme();
  const [busy, setBusy] = useState(false);
  const { show, close, dialogProps } = useAppDialog();

  async function run() {
    setBusy(true);
    try {
      const { staySignedIn = false } = await onDelete();
      if (!staySignedIn) await signOut();
      onDeleted?.(staySignedIn);
    } catch (e) {
      show({
        title: 'Could not delete your account',
        message: friendlyError(
          e instanceof ApiError ? e.message : 'Try again in a moment.'
        ),
      });
    } finally {
      setBusy(false);
    }
  }

  function confirm() {
    haptic.warn();
    show({
      title: 'Delete account?',
      message: consequence,
      actions: [
        { label: 'Keep my account', variant: 'muted', onPress: close },
        {
          label: 'Continue',
          variant: 'destructive',
          onPress: () =>
            show({
              title: 'This cannot be undone',
              message: 'There is no way to restore what is deleted.',
              actions: [
                { label: 'Cancel', variant: 'muted', onPress: close },
                {
                  label: 'Delete forever',
                  variant: 'destructive',
                  onPress: () => {
                    close();
                    void run();
                  },
                },
              ],
            }),
        },
      ],
    });
  }

  return (
    <>
      <Pressable
        onPress={confirm}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="Delete my account"
        style={({ pressed }) => [
          styles.row,
          { borderColor: colors.danger, opacity: pressed || busy ? 0.6 : 1 },
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={colors.danger} />
        ) : (
          <Ionicons name="trash-outline" size={18} color={colors.danger} />
        )}
        <Text
          style={{ color: colors.danger, fontSize: 15.5, fontFamily: f.bold }}
        >
          Delete my account
        </Text>
      </Pressable>
      <AppDialog {...dialogProps} />
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 15,
  },
});
