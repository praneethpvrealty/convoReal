import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { ConvoRealLoader } from '@/components/loader';
import { AnimatedCounter } from '@/components/motion';
import { SuccessSheet } from '@/components/success-sheet';
import {
  FilterChip,
  GradientHero,
  PrimaryButton,
  SectionLabel,
} from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { ENV } from '@/lib/env';
import { chatListTime } from '@/lib/format';
import { daysUntil } from '@shared/lib/format/days-until';
import { queryClient } from '@/lib/query';
import { SHOW_PURCHASE_LINKS } from '@/lib/store-policy';
import { supabase } from '@/lib/supabase';
import { onGradient, radius, spacing, useTheme, fonts } from '@/lib/theme';
import { usePullRefresh } from '@/lib/use-pull-refresh';
import {
  CREDIT_USAGE_RANGES,
  creditUsageLabel,
  type CreditUsageRange,
  type CreditUsageSummary,
} from '@shared/lib/format/credit-usage';
import { ledgerLabel } from '@shared/lib/format/ledger-label';
import { LoadErrorState } from '@/components/load-error';

interface WalletRow {
  total_credits: number;
  monthly_credits: number;
  bonus_credits: number;
  referral_credits: number;
  purchased_credits: number;
  promo_credits: number;
  pending_referral_credits: number;
  monthly_reset_at: string | null;
}

interface CreditTx {
  id: string;
  type: string;
  bucket: string;
  amount: number;
  balance_after: number;
  description?: string | null;
  ai_feature?: string | null;
  created_at: string;
}

interface HistoryPage {
  transactions: CreditTx[];
  page: number;
  totalPages: number;
  total: number;
}

const TX_FILTERS = ['All', 'Earned', 'Spent', 'Purchased'] as const;
type TxFilter = (typeof TX_FILTERS)[number];

const TX_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  ai_burn: 'sparkles-outline',
  purchase: 'card-outline',
  subscription_grant: 'refresh-circle-outline',
  commitment_bonus: 'gift-outline',
  referral_signup: 'people-outline',
  referral_upgrade: 'people-outline',
  referral_passive: 'people-outline',
  admin_grant: 'shield-checkmark-outline',
  promo: 'pricetag-outline',
  expiry: 'hourglass-outline',
  refund: 'arrow-undo-outline',
};

const SUBSCRIPTION_TYPES = ['subscription_grant', 'commitment_bonus'];

export default function CreditsScreen() {
  const { colors, fonts: f } = useTheme();
  const isOwner = useAuthStore((s) => s.profile?.account_role === 'owner');
  const [filter, setFilter] = useState<TxFilter>('All');
  const [usageRange, setUsageRange] = useState<CreditUsageRange>('month');
  const [celebration, setCelebration] = useState<
    'subscription' | 'purchase' | null
  >(null);

  const wallet = useQuery({
    queryKey: ['wallet'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('credit_wallets')
        .select('*')
        .maybeSingle();
      if (error) throw error;
      return data as WalletRow | null;
    },
  });

  const usage = useQuery({
    queryKey: ['credit-usage', usageRange],
    queryFn: () =>
      apiFetch<CreditUsageSummary>(
        `/api/billing/credits/summary?range=${usageRange}`
      ),
  });

  const history = useInfiniteQuery({
    queryKey: ['credit-history', filter],
    queryFn: ({ pageParam }) =>
      apiFetch<HistoryPage>(
        `/api/billing/credits/history?page=${pageParam}&filter=${filter.toLowerCase()}`
      ),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.page < last.totalPages ? last.page + 1 : undefined,
  });
  const pull = usePullRefresh(async () => {
    await Promise.all([
      wallet.refetch(),
      history.refetch(),
      usage.refetch(),
      queryClient.invalidateQueries({ queryKey: ['credits'] }),
    ]);
  });

  const transactions = history.data?.pages.flatMap((p) => p.transactions) ?? [];
  const w = wallet.data;

  /** Checkout happens on the web; when the in-app browser closes,
   *  diff the ledger to see whether a payment actually landed — a
   *  new subscription/commitment grant gets the congratulations, a
   *  plain top-up gets the credits-added cheer. */
  async function openCheckout() {
    let before: Set<string> | null = null;
    try {
      const snap = await apiFetch<HistoryPage>(
        '/api/billing/credits/history?page=1&filter=all'
      );
      before = new Set(snap.transactions.map((t) => t.id));
    } catch {
      before = null;
    }
    await WebBrowser.openBrowserAsync(`${ENV.apiBaseUrl}/settings?tab=billing`);
    wallet.refetch();
    history.refetch();
    queryClient.invalidateQueries({ queryKey: ['credits'] });
    if (!before) return;
    const seen = before;
    try {
      const fresh = await apiFetch<HistoryPage>(
        '/api/billing/credits/history?page=1&filter=all'
      );
      const landed = fresh.transactions.filter(
        (t) => !seen.has(t.id) && t.amount > 0
      );
      if (landed.some((t) => SUBSCRIPTION_TYPES.includes(t.type))) {
        setCelebration('subscription');
      } else if (landed.some((t) => t.type === 'purchase')) {
        setCelebration('purchase');
      }
    } catch {
      // Payment still landed via the refetch above — just no celebration.
    }
  }

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl
          refreshing={pull.refreshing}
          onRefresh={pull.onRefresh}
          tintColor={colors.primary}
        />
      }
    >
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Billing & AI Credits',
        }}
      />

      <GradientHero style={{ gap: 4 }}>
        <Text style={styles.heroLabel}>AI CREDITS</Text>
        {wallet.isError && !w ? (
          <View style={{ gap: spacing.sm, alignItems: 'flex-start' }}>
            <Text style={styles.heroError}>Couldn’t load balance</Text>
            <Pressable
              onPress={() => wallet.refetch()}
              accessibilityRole="button"
              accessibilityLabel="Retry loading the credit balance"
              style={styles.heroRetry}
            >
              <Ionicons name="refresh" size={14} color={onGradient.text} />
              <Text style={styles.heroRetryText}>Retry</Text>
            </Pressable>
          </View>
        ) : (
          <AnimatedCounter
            value={w?.total_credits ?? 0}
            style={styles.heroValue}
          />
        )}
        {w?.monthly_reset_at ? (
          <Text style={styles.heroSub}>
            Monthly credits reset in {daysUntil(w.monthly_reset_at)}d
          </Text>
        ) : null}
      </GradientHero>

      <View
        style={[
          styles.card,
          { backgroundColor: colors.glass, borderColor: colors.glassBorder },
        ]}
      >
        <BreakdownRow
          icon="refresh-circle-outline"
          label="Monthly plan"
          value={w?.monthly_credits}
        />
        <BreakdownRow
          icon="card-outline"
          label="Purchased"
          value={w?.purchased_credits}
        />
        <BreakdownRow
          icon="gift-outline"
          label="Bonus"
          value={w?.bonus_credits}
        />
        <BreakdownRow
          icon="people-outline"
          label="Referral"
          value={w?.referral_credits}
        />
        <BreakdownRow
          icon="pricetag-outline"
          label="Promo"
          value={w?.promo_credits}
        />
        {w?.pending_referral_credits ? (
          <BreakdownRow
            icon="hourglass-outline"
            label="Pending referral"
            value={w.pending_referral_credits}
            muted
          />
        ) : null}
      </View>

      {isOwner ? (
        <Pressable
          onPress={() => router.push('/(app)/billing-details')}
          accessibilityRole="button"
          accessibilityLabel="Billing details"
          style={[
            styles.card,
            styles.detailsRow,
            { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          ]}
        >
          <Ionicons name="receipt-outline" size={17} color={colors.textMuted} />
          <Text style={{ flex: 1, fontSize: 14, color: colors.text }}>
            Billing details
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
        </Pressable>
      ) : null}

      <SectionLabel text="Usage" style={{ marginTop: spacing.sm }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {CREDIT_USAGE_RANGES.map(({ key, label }) => (
          <FilterChip
            key={key}
            label={label}
            active={usageRange === key}
            onPress={() => setUsageRange(key)}
          />
        ))}
      </View>
      {usage.isPending ? (
        <ConvoRealLoader style={{ alignSelf: 'center', paddingVertical: 24 }} />
      ) : usage.isError && !usage.data ? (
        <LoadErrorState
          title="Couldn’t load your credit usage"
          onRetry={() => void usage.refetch()}
        />
      ) : (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          ]}
        >
          <BreakdownRow
            icon="trending-down-outline"
            label="Credits used"
            value={usage.data.totalSpent}
          />
          {usage.data.features.length === 0 ? (
            <Text
              style={{
                fontSize: 13,
                color: colors.textMuted,
                textAlign: 'center',
                paddingVertical: 16,
              }}
            >
              No AI usage in this period.
            </Text>
          ) : (
            usage.data.features.map((row) => (
              <View
                key={row.feature}
                style={[styles.usageRow, { borderTopColor: colors.border }]}
              >
                <View style={styles.usageText}>
                  <Text
                    style={{
                      flex: 1,
                      fontSize: 13.5,
                      fontFamily: f.semibold,
                      color: colors.text,
                    }}
                  >
                    {creditUsageLabel(row.feature)}
                  </Text>
                  <Text style={{ fontSize: 13, color: colors.textMuted }}>
                    {row.credits.toLocaleString()} · {row.percentage}%
                  </Text>
                </View>
                <View
                  style={[
                    styles.usageTrack,
                    { backgroundColor: colors.primarySoft },
                  ]}
                >
                  <View
                    style={{
                      width: `${row.percentage}%`,
                      height: '100%',
                      borderRadius: radius.full,
                      backgroundColor: colors.primary,
                    }}
                  />
                </View>
              </View>
            ))
          )}
        </View>
      )}

      {SHOW_PURCHASE_LINKS ? (
        <>
          <PrimaryButton
            label="Top up on the web"
            icon="flash"
            // In-app browser keeps the session warm and returns cleanly,
            // instead of dumping the user in the system browser.
            onPress={openCheckout}
          />
          <Text
            style={{
              fontSize: 11.5,
              color: colors.textFaint,
              textAlign: 'center',
              marginTop: -4,
            }}
          >
            Checkout opens in your browser — purchases land here instantly.
          </Text>
        </>
      ) : null}

      <SectionLabel text="History" style={{ marginTop: spacing.sm }} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        {TX_FILTERS.map((f) => (
          <FilterChip
            key={f}
            label={f}
            active={filter === f}
            onPress={() => setFilter(f)}
          />
        ))}
      </View>

      {history.isLoading ? (
        <ConvoRealLoader style={{ alignSelf: 'center', paddingVertical: 24 }} />
      ) : history.isError && transactions.length === 0 ? (
        <LoadErrorState
          title="Couldn’t load your credit history"
          onRetry={() => void history.refetch()}
        />
      ) : transactions.length === 0 ? (
        <Text
          style={{
            fontSize: 13,
            color: colors.textMuted,
            textAlign: 'center',
            paddingVertical: 16,
          }}
        >
          No transactions yet.
        </Text>
      ) : (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          ]}
        >
          {transactions.map((tx) => (
            <View
              key={tx.id}
              style={[styles.txRow, { borderTopColor: colors.border }]}
            >
              <View
                style={[styles.txIcon, { backgroundColor: colors.primarySoft }]}
              >
                <Ionicons
                  name={TX_ICONS[tx.type] ?? 'ellipse-outline'}
                  size={15}
                  color={colors.primary}
                />
              </View>
              <View style={{ flex: 1, gap: 1 }}>
                <Text
                  style={{
                    fontSize: 13.5,
                    fontFamily: f.semibold,
                    color: colors.text,
                  }}
                  numberOfLines={1}
                >
                  {ledgerLabel(tx)}
                </Text>
                <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
                  {chatListTime(tx.created_at)} · balance {tx.balance_after}
                </Text>
              </View>
              <Text
                style={{
                  fontSize: 14.5,
                  fontFamily: f.extrabold,
                  color: tx.amount >= 0 ? colors.success : colors.danger,
                }}
              >
                {tx.amount >= 0 ? '+' : ''}
                {tx.amount}
              </Text>
            </View>
          ))}
          {history.hasNextPage ? (
            <Pressable
              style={{ paddingVertical: 12, alignItems: 'center' }}
              onPress={() => history.fetchNextPage()}
            >
              {history.isFetchingNextPage ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text
                  style={{
                    fontSize: 13.5,
                    fontFamily: f.bold,
                    color: colors.primary,
                  }}
                >
                  Load more
                </Text>
              )}
            </Pressable>
          ) : null}
        </View>
      )}

      <SuccessSheet
        visible={celebration !== null}
        onClose={() => setCelebration(null)}
        title={
          celebration === 'subscription'
            ? 'Congratulations — welcome aboard!'
            : 'Credits added'
        }
        message={
          celebration === 'subscription'
            ? 'You’ve made the best decision to serve your customers professionally and with transparent service. We’re sure you’ll close more deals and build a loyal customer base in the real estate market.'
            : 'Your top-up landed and the balance above is already updated. Spend it on AI descriptions, smart matching and more.'
        }
        actions={[
          {
            icon: 'sparkles',
            label:
              celebration === 'subscription' ? 'Start closing deals' : 'Great',
            onPress: () => setCelebration(null),
          },
        ]}
      />
    </ScrollView>
  );
}

function BreakdownRow({
  icon,
  label,
  value,
  muted,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value?: number;
  muted?: boolean;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <View style={[styles.breakRow, { borderTopColor: colors.border }]}>
      <Ionicons
        name={icon}
        size={17}
        color={muted ? colors.textFaint : colors.textMuted}
      />
      <Text
        style={{
          flex: 1,
          fontSize: 14,
          color: muted ? colors.textFaint : colors.textMuted,
        }}
      >
        {label}
      </Text>
      <Text
        style={{
          fontSize: 14.5,
          fontFamily: f.bold,
          color: muted ? colors.textFaint : colors.text,
        }}
      >
        {value ?? '…'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  heroLabel: {
    color: onGradient.faint,
    fontSize: 11.5,
    fontFamily: fonts.extrabold,
    letterSpacing: 1.2,
  },
  heroValue: {
    color: onGradient.text,
    fontSize: 40,
    fontFamily: fonts.extrabold,
    letterSpacing: -1,
  },
  heroSub: { color: onGradient.faint, fontSize: 12.5 },
  heroError: {
    color: onGradient.text,
    fontSize: 20,
    fontFamily: fonts.extrabold,
  },
  heroRetry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: onGradient.faint,
  },
  heroRetryText: {
    color: onGradient.text,
    fontSize: 13.5,
    fontFamily: fonts.bold,
  },
  card: {
    borderWidth: 1,
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  breakRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  detailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
  },
  usageRow: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  usageText: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  usageTrack: { height: 6, borderRadius: radius.full, overflow: 'hidden' },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  txIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
