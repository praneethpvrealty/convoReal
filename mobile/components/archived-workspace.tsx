import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DeleteAccountRow } from '@/components/delete-account-row';
import { PrimaryButton } from '@/components/ui';
import { deleteAccount } from '@/lib/api';
import { reloadProfile, signOut, useAuthStore } from '@/lib/auth-store';
import { haptic } from '@/lib/haptics';
import { openSupportEmail, SUPPORT_EMAIL } from '@/lib/support-email';
import { spacing, useTheme } from '@/lib/theme';
import { deleteAccountConsequence } from '@shared/lib/auth/account-deletion-text';

export function ArchivedWorkspace() {
  const { colors, fonts: f } = useTheme();
  const insets = useSafeAreaInsets();
  const role = useAuthStore((s) => s.profile?.account_role);
  const [checking, setChecking] = useState(false);

  async function checkAgain() {
    setChecking(true);
    await reloadProfile();
    setChecking(false);
  }

  return (
    <ScrollView
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + spacing.xxl },
      ]}
    >
      <Text style={{ fontSize: 22, fontFamily: f.bold, color: colors.text }}>
        Workspace archived
      </Text>
      <Text style={[styles.body, { color: colors.textMuted }]}>
        This workspace is archived, so it cannot be opened. Contact support to
        ask for it to be restored.
      </Text>
      <Pressable
        onPress={() => void openSupportEmail().catch(() => haptic.warn())}
        accessibilityRole="link"
        style={styles.link}
      >
        <Text
          selectable
          style={{ fontSize: 15, fontFamily: f.bold, color: colors.primary }}
        >
          {SUPPORT_EMAIL}
        </Text>
      </Pressable>
      <PrimaryButton
        label="Check again"
        busy={checking}
        onPress={() => void checkAgain()}
      />
      <Pressable
        onPress={() => void signOut()}
        accessibilityRole="button"
        style={styles.link}
      >
        <Text style={{ fontSize: 15, fontFamily: f.bold, color: colors.text }}>
          Sign out
        </Text>
      </Pressable>
      <DeleteAccountRow
        consequence={deleteAccountConsequence(role)}
        onDelete={deleteAccount}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: spacing.xl, gap: spacing.md },
  body: { fontSize: 14.5, lineHeight: 21 },
  link: { minHeight: 44, justifyContent: 'center' },
});
