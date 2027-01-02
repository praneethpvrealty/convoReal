import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { retryAnalyticsRequest } from '@/lib/analytics-request';
import { useAuthStore } from '@/lib/auth-store';
import { fetchPulseShortlist } from '@/lib/pulse-enquiries';
import {
  contactScreenRoute,
  formatTimeAgo,
  propertyScreenRoute,
} from '@/lib/pulse-feed';
import { storagePublicUrl } from '@/lib/storage-url';
import { radius, spacing, useTheme } from '@/lib/theme';
import {
  pulseShortlistItemDetail,
  pulseShortlistSummary,
  type PulseShortlistTarget,
} from '@shared/lib/pulse/shortlists';

export interface PulseShortlistVisitor extends PulseShortlistTarget {
  label: string;
}

export function PulseShortlistSheet({
  visitor,
  onClose,
}: {
  visitor: PulseShortlistVisitor | null;
  onClose: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const shortlist = useQuery({
    queryKey: [
      'pulse-shortlist',
      accountId,
      visitor?.contactId ?? visitor?.eventId,
    ],
    enabled: Boolean(accountId && visitor),
    queryFn: () => fetchPulseShortlist(accountId!, visitor!),
    retry: retryAnalyticsRequest,
  });
  const contactId = visitor?.contactId;
  const open = (
    route:
      | ReturnType<typeof contactScreenRoute>
      | ReturnType<typeof propertyScreenRoute>
  ) => {
    onClose();
    router.push(route);
  };

  return (
    <BottomSheet
      visible={Boolean(visitor)}
      onClose={onClose}
      title="Shortlisted properties"
    >
      <View style={styles.body}>
        <Text style={{ fontSize: 13, color: colors.textMuted }}>
          {visitor?.label}
          {shortlist.data ? ` · ${pulseShortlistSummary(shortlist.data)}` : ''}
        </Text>

        {shortlist.isLoading ? (
          <ActivityIndicator
            color={colors.primary}
            style={{ paddingVertical: spacing.xl }}
          />
        ) : shortlist.isError ? (
          <Pressable
            onPress={() => shortlist.refetch()}
            disabled={shortlist.isRefetching}
            accessibilityRole="button"
            style={{ paddingVertical: spacing.xl }}
          >
            <Text style={{ textAlign: 'center', color: colors.warning }}>
              The shortlist could not be loaded. Tap to retry.
            </Text>
          </Pressable>
        ) : shortlist.data?.length === 0 ? (
          <Text
            style={{
              textAlign: 'center',
              color: colors.textMuted,
              paddingVertical: spacing.xl,
            }}
          >
            These properties are no longer in your inventory.
          </Text>
        ) : (
          <ScrollView
            style={[sheetScrollArea, { maxHeight: 420 }]}
            contentContainerStyle={{ gap: spacing.sm }}
          >
            {shortlist.data?.map((item) => {
              const cover = storagePublicUrl(item.image);
              const detail = pulseShortlistItemDetail(item);
              return (
                <Pressable
                  key={item.propertyId}
                  onPress={() => open(propertyScreenRoute(item.propertyId))}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${item.title}`}
                  style={[
                    styles.row,
                    {
                      backgroundColor: colors.glass,
                      borderColor: colors.glassBorder,
                      opacity: item.removed ? 0.6 : 1,
                    },
                  ]}
                >
                  {cover ? (
                    <Image source={{ uri: cover }} style={styles.thumb} />
                  ) : (
                    <View
                      style={[
                        styles.thumb,
                        styles.thumbEmpty,
                        { backgroundColor: colors.primarySoft },
                      ]}
                    >
                      <Ionicons
                        name="home-outline"
                        size={18}
                        color={colors.primary}
                      />
                    </View>
                  )}
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text
                      style={{
                        fontSize: 14.5,
                        fontFamily: f.semibold,
                        color: colors.text,
                      }}
                      numberOfLines={2}
                    >
                      {item.title}
                    </Text>
                    {detail ? (
                      <Text style={{ fontSize: 12, color: colors.textMuted }}>
                        {detail}
                      </Text>
                    ) : null}
                    <Text style={{ fontSize: 11.5, color: colors.textFaint }}>
                      {item.removed ? 'Removed' : 'Shortlisted'}{' '}
                      {formatTimeAgo(item.at)}
                    </Text>
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={colors.textFaint}
                  />
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {contactId ? (
          <Pressable
            onPress={() => open(contactScreenRoute(contactId))}
            accessibilityRole="button"
            style={[styles.contact, { backgroundColor: colors.primarySoft }]}
          >
            <Ionicons name="person-outline" size={16} color={colors.primary} />
            <Text
              style={{
                fontSize: 13.5,
                fontFamily: f.bold,
                color: colors.primary,
              }}
            >
              Open contact
            </Text>
          </Pressable>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing.lg, gap: spacing.md, flexShrink: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.sm,
  },
  thumb: { width: 60, height: 60, borderRadius: radius.md },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  contact: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.full,
    paddingVertical: 11,
  },
});
