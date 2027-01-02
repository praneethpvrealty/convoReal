import { useMutation, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import {
  AppDialog,
  showAppDialog,
  useAppDialog,
} from '@/components/app-dialog';
import { DeleteAccountRow } from '@/components/delete-account-row';
import {
  ChoiceChip,
  Banner,
  PrimaryButton,
  SectionLabel,
  TextField,
} from '@/components/ui';
import {
  PORTFOLIO_DELETE_CONSEQUENCE,
  PORTFOLIO_DELETED_STILL_SIGNED_IN,
  staysSignedInAfterPortfolioDelete,
} from '@shared/lib/auth/account-deletion-text';
import { ApiError } from '@/lib/api';
import { ensureProfile, signOut } from '@/lib/auth-store';
import { deleteDenAccount, fetchDenMe, updateDenSettings } from '@/lib/den-api';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { queryClient } from '@/lib/query';
import { openSupportEmail, SUPPORT_EMAIL } from '@/lib/support-email';
import { useSurface } from '@/lib/surface';
import { radius, spacing, useTheme } from '@/lib/theme';

const DIGESTS = ['off', 'daily', 'weekly'] as const;

export default function DenSettingsScreen() {
  const { colors, fonts: f } = useTheme();
  const setSurface = useSurface((s) => s.setSurface);
  const me = useQuery({ queryKey: ['den-me'], queryFn: fetchDenMe });

  const [name, setName] = useState('');
  const [notifyMatches, setNotifyMatches] = useState(true);
  const [notifyBids, setNotifyBids] = useState(true);
  const [digest, setDigest] = useState<(typeof DIGESTS)[number]>('weekly');
  const { show, dialogProps } = useAppDialog();

  useEffect(() => {
    if (!me.data) return;
    setName(me.data.display_name ?? '');
    setNotifyMatches(me.data.notify_matches);
    setNotifyBids(me.data.notify_bids);
    setDigest(me.data.digest_frequency);
  }, [me.data]);

  const save = useMutation({
    mutationFn: () =>
      updateDenSettings({
        display_name: name,
        notify_matches: notifyMatches,
        notify_bids: notifyBids,
        digest_frequency: digest,
      }),
    onSuccess: () => {
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['den-me'] });
      router.back();
    },
    onError: (e) => {
      haptic.warn();
      show({
        title: 'Could not save',
        message: friendlyError(
          e instanceof ApiError ? e.message : 'Try again.'
        ),
      });
    },
  });

  async function handleSignOut() {
    await signOut();
    setSurface('staff');
  }

  async function deletePortfolio() {
    const { ok, loginDeleted } = await deleteDenAccount();
    const profile = loginDeleted ? null : await ensureProfile();
    return {
      ok,
      staySignedIn: staysSignedInAfterPortfolioDelete(
        loginDeleted,
        profile !== null
      ),
    };
  }

  function handleDeleted(staySignedIn: boolean) {
    setSurface('staff');
    if (!staySignedIn) return;
    router.replace('/(app)/(tabs)');
    queryClient.removeQueries({
      predicate: ({ queryKey }) => String(queryKey[0]).startsWith('den-'),
    });
    showAppDialog(PORTFOLIO_DELETED_STILL_SIGNED_IN);
  }

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1 }}
      contentContainerStyle={styles.container}
    >
      {me.error ? (
        <Banner
          kind="error"
          text={friendlyError(
            me.error instanceof ApiError
              ? me.error.message
              : 'Could not load your Den profile.'
          )}
        />
      ) : null}

      <TextField
        label="Display name"
        placeholder="How agencies see you"
        autoCapitalize="words"
        value={name}
        onChangeText={setName}
      />

      <SectionLabel text="WhatsApp notifications" />
      <View
        style={[
          styles.card,
          { backgroundColor: colors.glass, borderColor: colors.glassBorder },
        ]}
      >
        <View style={styles.switchRow}>
          <Text style={{ flex: 1, fontSize: 14.5, color: colors.text }}>
            Buyer matches on my properties
          </Text>
          <Switch
            value={notifyMatches}
            onValueChange={setNotifyMatches}
            trackColor={{ true: colors.primary }}
            accessibilityLabel="Notify me about buyer matches"
          />
        </View>
        <View
          style={[
            styles.switchRow,
            { borderTopWidth: 1, borderTopColor: colors.glassBorder },
          ]}
        >
          <Text style={{ flex: 1, fontSize: 14.5, color: colors.text }}>
            New offers (bids)
          </Text>
          <Switch
            value={notifyBids}
            onValueChange={setNotifyBids}
            trackColor={{ true: colors.primary }}
            accessibilityLabel="Notify me about new offers"
          />
        </View>
      </View>

      <SectionLabel text="Activity digest" />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        {DIGESTS.map((d) => (
          <ChoiceChip
            key={d}
            label={d === 'off' ? 'Off' : d === 'daily' ? 'Daily' : 'Weekly'}
            selected={digest === d}
            onPress={() => setDigest(d)}
          />
        ))}
      </View>

      <PrimaryButton
        label="Save settings"
        busy={save.isPending}
        onPress={() => save.mutate()}
      />

      <Pressable
        onPress={handleSignOut}
        accessibilityRole="button"
        style={[
          styles.signOut,
          { backgroundColor: colors.glass, borderColor: colors.glassBorder },
        ]}
      >
        <Text
          style={{ color: colors.danger, fontSize: 15, fontFamily: f.bold }}
        >
          Sign out
        </Text>
      </Pressable>

      <Pressable
        onPress={() => void openSupportEmail().catch(() => haptic.warn())}
        accessibilityRole="link"
        style={{ minHeight: 44, justifyContent: 'center' }}
      >
        <Text
          style={{ fontSize: 13, color: colors.primary, textAlign: 'center' }}
        >
          Contact support: {SUPPORT_EMAIL}
        </Text>
      </Pressable>

      <DeleteAccountRow
        consequence={PORTFOLIO_DELETE_CONSEQUENCE}
        onDelete={deletePortfolio}
        onDeleted={handleDeleted}
      />

      <Text
        style={{ fontSize: 12, color: colors.textFaint, textAlign: 'center' }}
      >
        Linked agencies:{' '}
        {me.data?.links
          .map((l) => l.agency_name)
          .filter(Boolean)
          .join(', ') || '—'}
      </Text>
      <AppDialog {...dialogProps} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  card: { borderRadius: radius.lg, borderWidth: 1, overflow: 'hidden' },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  signOut: {
    borderRadius: radius.full,
    borderWidth: 1,
    alignItems: 'center',
    paddingVertical: 14,
  },
});
