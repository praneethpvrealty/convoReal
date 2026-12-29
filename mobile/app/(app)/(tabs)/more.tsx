import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { Link, router } from 'expo-router';
import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TAB_BAR_CLEARANCE } from '@/app/(app)/(tabs)/_layout';
import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { DeleteAccountRow } from '@/components/delete-account-row';
import { ProfileEditSheet } from '@/components/profile-edit-sheet';
import { SubscriptionCard } from '@/components/subscription-card';
import { UpdateStatus } from '@/components/update-status';
import { Avatar, SectionLabel } from '@/components/ui';
import { deleteAccountConsequence } from '@shared/lib/auth/account-deletion-text';
import { deleteAccount } from '@/lib/api';
import { authenticate, biometricsAvailable, useAppLock } from '@/lib/app-lock';
import { signOut, useAuthStore } from '@/lib/auth-store';
import { useFavorites } from '@/lib/favorites-store';
import { resolveDisplayName } from '@/lib/display-name';
import { haptic } from '@/lib/haptics';
import { openHelpCentre } from '@/lib/help-centre';
import { openSupportEmail, SUPPORT_EMAIL } from '@/lib/support-email';
import {
  isWorkspaceAdmin,
  MENU_LINKS,
  menuSectionsFor,
  type MenuRouteId,
} from '@/lib/menu';
import {
  fonts,
  radius,
  spacing,
  useAppearance,
  useTheme,
  type AppearanceMode,
} from '@/lib/theme';
import { useCredits } from '@/lib/use-credits';
import { useT } from '@/lib/use-t';

/** Deliberately web-only (canvas editors, admin surface). */
const WEB_ONLY = [
  { icon: 'construct-outline', label: 'Flow & Automation Builders' },
  { icon: 'people-circle-outline', label: 'Team & Workspace Settings' },
] as const;

export default function MoreScreen() {
  const { colors, fonts: f } = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 720;
  const insets = useSafeAreaInsets();
  const session = useAuthStore((s) => s.session);
  const profile = useAuthStore((s) => s.profile);
  const credits = useCredits();
  const t = useT();
  const [editOpen, setEditOpen] = useState(false);
  const signOutDialog = useAppDialog();

  const confirmSignOut = () =>
    signOutDialog.show({
      title: 'Sign out?',
      message: 'You’ll need your WhatsApp code or password to sign back in.',
      actions: [
        { label: 'Cancel', variant: 'muted', onPress: signOutDialog.close },
        {
          label: 'Sign out',
          variant: 'destructive',
          onPress: () => {
            signOutDialog.close();
            void signOut();
          },
        },
      ],
    });

  const displayName = resolveDisplayName(
    profile?.full_name,
    session?.user.email
  );

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={[
        styles.container,
        { paddingTop: insets.top + spacing.sm },
      ]}
    >
      <Text
        style={[styles.title, { color: colors.text, fontFamily: f.extrabold }]}
      >
        More
      </Text>

      <View
        style={[
          styles.card,
          { backgroundColor: colors.glass, borderColor: colors.glassBorder },
        ]}
      >
        <Pressable
          style={styles.profileRow}
          onPress={() => setEditOpen(true)}
          android_ripple={{ color: colors.border }}
          accessibilityRole="button"
          accessibilityLabel="Edit profile"
        >
          <Avatar name={displayName} size={54} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text
              style={{ fontSize: 17, fontFamily: f.bold, color: colors.text }}
              numberOfLines={1}
            >
              {displayName}
            </Text>
            <Text
              style={{ fontSize: 13, color: colors.textMuted }}
              numberOfLines={1}
            >
              {session?.user.email ?? '—'}
            </Text>
          </View>
          <View
            style={[styles.roleChip, { backgroundColor: colors.primarySoft }]}
          >
            <Text
              style={{
                fontSize: 12,
                fontFamily: f.bold,
                color: colors.primary,
              }}
            >
              {profile?.account_role ?? '—'}
            </Text>
          </View>
          <Ionicons name="pencil-outline" size={16} color={colors.textFaint} />
        </Pressable>
        <InfoRow
          icon="logo-whatsapp"
          label="WhatsApp number"
          value={
            session?.user.phone
              ? `+${session.user.phone.replace(/^\+/, '')}`
              : 'Not set'
          }
        />
        <InfoRow
          icon="flash-outline"
          label="AI credits"
          value={credits.isLoading ? '…' : String(credits.total)}
          onPress={() => router.push('/(app)/credits')}
        />
      </View>

      <SubscriptionCard />

      <View style={[styles.sectionGrid, wide && styles.sectionGridWide]}>
        {menuSectionsFor(isWorkspaceAdmin(profile)).map((section) => (
          <View
            key={section.title}
            style={[styles.section, wide && styles.sectionWide]}
          >
            <SectionLabel text={section.title} />
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.glass,
                  borderColor: colors.glassBorder,
                },
              ]}
            >
              {section.ids.map((id, i) => (
                <MenuRow key={id} id={id} divided={i > 0} />
              ))}
            </View>
          </View>
        ))}
      </View>

      <View style={[styles.sectionGrid, wide && styles.sectionGridWide]}>
        <View style={[styles.section, wide && styles.sectionWide]}>
          <SectionLabel text="Appearance" />
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.glass,
                borderColor: colors.glassBorder,
              },
            ]}
          >
            <AppearancePicker />
          </View>
        </View>

        <View style={[styles.section, wide && styles.sectionWide]}>
          <SectionLabel text="Security" />
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.glass,
                borderColor: colors.glassBorder,
              },
            ]}
          >
            <BiometricLockRow />
          </View>
        </View>
      </View>

      <View style={styles.section}>
        <SectionLabel text="On the web app" />
        <View
          style={[
            styles.card,
            { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          ]}
        >
          <Pressable
            testID="menu-help-centre"
            onPress={() => {
              haptic.tap();
              void openHelpCentre().catch(() => haptic.warn());
            }}
            accessibilityRole="link"
            style={styles.navRow}
            android_ripple={{ color: colors.border }}
          >
            <Ionicons
              name="help-buoy-outline"
              size={19}
              color={colors.primary}
            />
            <Text style={[styles.navLabel, { color: colors.text }]}>
              {t('nav.helpCentre')}
            </Text>
            <Ionicons name="open-outline" size={15} color={colors.textFaint} />
          </Pressable>
          {WEB_ONLY.map((f) => (
            <View key={f.label} style={styles.navRow}>
              <Ionicons name={f.icon} size={19} color={colors.textMuted} />
              <Text style={[styles.navLabel, { color: colors.textMuted }]}>
                {f.label}
              </Text>
              <Ionicons
                name="globe-outline"
                size={15}
                color={colors.textFaint}
              />
            </View>
          ))}
          <Text style={[styles.cardHint, { color: colors.textFaint }]}>
            These need a bigger screen or are deliberately web-only — open the
            web app to use them.
          </Text>
        </View>
      </View>

      <View
        style={[
          styles.card,
          { backgroundColor: colors.glass, borderColor: colors.glassBorder },
        ]}
      >
        <InfoRow
          icon="mail-outline"
          label="Contact support"
          value={SUPPORT_EMAIL}
          onPress={() => void openSupportEmail().catch(() => haptic.warn())}
        />
      </View>

      <Pressable
        style={({ pressed }) => [
          styles.signOut,
          {
            backgroundColor: colors.glass,
            borderColor: colors.glassBorder,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
        onPress={confirmSignOut}
        accessibilityRole="button"
        accessibilityLabel="Sign out"
      >
        <Ionicons name="log-out-outline" size={18} color={colors.danger} />
        <Text
          style={{ color: colors.danger, fontSize: 15.5, fontFamily: f.bold }}
        >
          Sign out
        </Text>
      </Pressable>

      <DeleteAccountRow
        consequence={deleteAccountConsequence(profile?.account_role)}
        onDelete={deleteAccount}
      />

      <SectionLabel text="App version" style={{ marginTop: spacing.sm }} />
      <UpdateStatus />

      <Text style={[styles.footer, { color: colors.textFaint }]}>
        ConvoReal companion · v{Constants.expoConfig?.version ?? '0.1.0'}
      </Text>

      <ProfileEditSheet visible={editOpen} onClose={() => setEditOpen(false)} />
      <AppDialog {...signOutDialog.dialogProps} />
    </ScrollView>
  );
}

/**
 * One menu destination: the row navigates, the star pins it to the
 * favourites bar behind the Favourites tab.
 *
 * Managing the list stays here while reaching for it happens from the
 * tab bar — More is the browse surface, where you already are when you
 * decide something is worth pinning; the bar is the shortcut back,
 * reachable from any screen without opening More at all.
 */
function MenuRow({ id, divided }: { id: MenuRouteId; divided: boolean }) {
  const { colors } = useTheme();
  const pinned = useFavorites((s) => s.ids.includes(id));
  const toggle = useFavorites((s) => s.toggle);
  const link = MENU_LINKS[id];

  return (
    <View
      style={[
        styles.menuRow,
        divided && {
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
        },
      ]}
    >
      <Link href={link.href} asChild>
        <Pressable
          testID={`menu-${id}`}
          style={styles.menuTap}
          android_ripple={{ color: colors.border }}
        >
          <Ionicons name={link.icon} size={20} color={colors.primary} />
          <Text style={[styles.navLabel, { color: colors.text }]}>
            {link.label}
          </Text>
        </Pressable>
      </Link>
      <Pressable
        onPress={() => {
          haptic.tap();
          toggle(id);
        }}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityState={{ selected: pinned }}
        accessibilityLabel={
          pinned
            ? `Unpin ${link.label} from favourites`
            : `Pin ${link.label} to favourites`
        }
      >
        <Ionicons
          name={pinned ? 'star' : 'star-outline'}
          size={19}
          color={pinned ? colors.warning : colors.textFaint}
        />
      </Pressable>
    </View>
  );
}

const APPEARANCE_OPTIONS: {
  value: AppearanceMode;
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
}[] = [
  { value: 'light', label: 'Light', icon: 'sunny-outline' },
  { value: 'dark', label: 'Dark', icon: 'moon-outline' },
  { value: 'system', label: 'System', icon: 'phone-portrait-outline' },
];

/** The reference design is light-first; dark stays a choice. */
function AppearancePicker() {
  const { colors } = useTheme();
  const mode = useAppearance((s) => s.mode);
  const setMode = useAppearance((s) => s.setMode);
  return (
    <View
      style={{ flexDirection: 'row', padding: spacing.sm, gap: spacing.sm }}
    >
      {APPEARANCE_OPTIONS.map((opt) => {
        const active = mode === opt.value;
        return (
          <Pressable
            key={opt.value}
            testID={`appearance-${opt.value}`}
            onPress={() => setMode(opt.value)}
            accessibilityRole="button"
            accessibilityLabel={`${opt.label} appearance`}
            accessibilityState={{ selected: active }}
            style={{
              flex: 1,
              alignItems: 'center',
              gap: 4,
              paddingVertical: 10,
              borderRadius: radius.md,
              backgroundColor: active ? colors.primarySoft : 'transparent',
              borderWidth: active ? 1 : 0,
              borderColor: colors.primary,
            }}
          >
            <Ionicons
              name={opt.icon}
              size={18}
              color={active ? colors.primary : colors.textMuted}
            />
            <Text
              style={{
                fontSize: 12.5,
                fontFamily: active ? fonts.bold : fonts.medium,
                color: active ? colors.primary : colors.textMuted,
              }}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * "Unlock with fingerprint" switch. Enabling requires biometrics to be
 * enrolled AND one successful OS prompt (proves the sensor path works
 * before the app starts locking behind it); disabling re-confirms too.
 */
function BiometricLockRow() {
  const { colors } = useTheme();
  const enabled = useAppLock((s) => s.enabled);
  const setEnabled = useAppLock((s) => s.setEnabled);
  const [busy, setBusy] = useState(false);
  const { show, dialogProps } = useAppDialog();

  async function toggle(next: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      if (next && !(await biometricsAvailable())) {
        show({
          title: 'No fingerprint set up',
          message:
            'Add a fingerprint or face unlock in your phone settings first — or this build may not support it yet (install the latest app version).',
        });
        return;
      }
      const ok = await authenticate();
      if (ok) setEnabled(next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.navRow}>
      <Ionicons name="finger-print-outline" size={20} color={colors.primary} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.navLabel, { color: colors.text }]}>
          Unlock with fingerprint
        </Text>
        <Text style={{ fontSize: 12, lineHeight: 16, color: colors.textMuted }}>
          Require your fingerprint or face each time the app opens.
        </Text>
      </View>
      <Switch
        value={enabled}
        disabled={busy}
        onValueChange={toggle}
        trackColor={{ true: colors.primary, false: colors.border }}
        thumbColor="#fff"
      />
      <AppDialog {...dialogProps} />
    </View>
  );
}

function InfoRow({
  icon,
  label,
  value,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value: string;
  onPress?: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <Pressable
      style={[styles.infoRow, { borderTopColor: colors.border }]}
      onPress={onPress}
      disabled={!onPress}
      android_ripple={{ color: colors.border }}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${label}, ${value}`}
    >
      <Ionicons name={icon} size={18} color={colors.textMuted} />
      <Text style={{ flex: 1, fontSize: 14.5, color: colors.textMuted }}>
        {label}
      </Text>
      <Text
        style={{ fontSize: 14.5, fontFamily: f.semibold, color: colors.text }}
      >
        {value}
      </Text>
      {onPress ? (
        <Ionicons name="chevron-forward" size={15} color={colors.textFaint} />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: TAB_BAR_CLEARANCE + spacing.sm,
    width: '100%',
    maxWidth: 960,
    alignSelf: 'center',
  },
  title: { fontSize: 30, fontFamily: fonts.extrabold, letterSpacing: -0.5 },
  section: { gap: spacing.sm },
  sectionGrid: { gap: spacing.md },
  sectionGridWide: { flexDirection: 'row', flexWrap: 'wrap' },
  sectionWide: { width: '48.8%', flexGrow: 1 },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
  },
  roleChip: {
    borderRadius: radius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 13,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
  },
  navLabel: { flex: 1, fontSize: 15.5, fontFamily: fonts.bold },
  // The row splits: the left area navigates, the trailing star pins.
  // Padding sits on the tap area, not the container, so the navigating
  // half keeps a full-height touch target.
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: spacing.lg,
  },
  menuTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
  },
  cardHint: {
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  signOut: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 15,
    marginTop: spacing.sm,
  },
  footer: { fontSize: 12, textAlign: 'center', marginTop: spacing.sm },
});
