import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  contactScreenRoute,
  formatTimeAgo,
  propertyScreenRoute,
} from '@/lib/pulse-feed';
import { radius, spacing, useTheme } from '@/lib/theme';
import {
  sharedLinkListingDetail,
  sharedLinkNote,
  sharedLinkContactId,
  sharedLinkRecipient,
  sharedLinkState,
  sharedLinkStatus,
  sharedLinkTimeSpent,
  sharedLinkTitle,
  type PulseSharedLinkRow,
  type SharedLinkState,
} from '@shared/lib/pulse/shared-links';

const STATE_ICONS: Record<
  SharedLinkState,
  React.ComponentProps<typeof Ionicons>['name']
> = {
  waiting: 'hourglass-outline',
  opened: 'checkmark-circle-outline',
  elsewhere: 'phone-portrait-outline',
};

/** Web parity: one row of src/components/pulse/shared-links-panel.tsx. */
export function PulseSharedLinkCard({ row }: { row: PulseSharedLinkRow }) {
  const { colors, fonts: f } = useTheme();
  const state = sharedLinkState(row);
  const tint =
    state === 'opened'
      ? colors.success
      : state === 'elsewhere'
        ? colors.warning
        : colors.textMuted;
  const recipient = sharedLinkRecipient(row);
  const spent = sharedLinkTimeSpent(row);
  const note = sharedLinkNote(row);
  const contactId = sharedLinkContactId(row);

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
      ]}
    >
      {contactId ? (
        <Pressable
          onPress={() => router.push(contactScreenRoute(contactId))}
          hitSlop={6}
          accessibilityRole="link"
          accessibilityLabel={`Open ${recipient}`}
          style={[
            styles.capsule,
            {
              backgroundColor: colors.primarySoft,
              borderColor: colors.primary,
            },
          ]}
        >
          <Ionicons name="person-outline" size={12} color={colors.primary} />
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              fontSize: 13,
              fontFamily: f.bold,
              color: colors.primary,
            }}
          >
            {recipient}
          </Text>
        </Pressable>
      ) : (
        <Text style={{ fontSize: 12, color: colors.textMuted }}>
          {recipient}
        </Text>
      )}
      <Text style={{ fontSize: 14, fontFamily: f.bold, color: colors.text }}>
        {sharedLinkTitle(row)}
      </Text>
      <View style={styles.line}>
        <Ionicons name={STATE_ICONS[state]} size={14} color={tint} />
        <Text
          style={{
            flex: 1,
            fontSize: 12.5,
            fontFamily: f.semibold,
            color: tint,
          }}
        >
          {sharedLinkStatus(row, formatTimeAgo)}
        </Text>
      </View>
      {spent ? (
        <View style={styles.line}>
          <Ionicons name="time-outline" size={14} color={colors.textMuted} />
          <Text
            style={{
              flex: 1,
              fontSize: 13,
              fontFamily: f.bold,
              color: colors.text,
            }}
          >
            {spent}
          </Text>
        </View>
      ) : null}
      {row.listings.map((listing) => {
        const title = listing.title || listing.property_code || 'Listing';
        return (
          <Pressable
            key={listing.property_id}
            onPress={() =>
              router.push(propertyScreenRoute(listing.property_id))
            }
            accessibilityRole="link"
            accessibilityLabel={`Open ${title}`}
            style={[styles.listing, { backgroundColor: colors.surfaceSunken }]}
          >
            <Text
              numberOfLines={1}
              style={{
                fontSize: 12.5,
                fontFamily: f.semibold,
                color: colors.text,
              }}
            >
              {title}
            </Text>
            <Text style={{ fontSize: 11.5, color: colors.textMuted }}>
              {sharedLinkListingDetail(listing)}
            </Text>
          </Pressable>
        );
      })}
      {note ? (
        <Text
          style={{ fontSize: 11.5, lineHeight: 16, color: colors.textMuted }}
        >
          {note}
        </Text>
      ) : null}
      <Text style={{ fontSize: 11, color: colors.textFaint }}>
        Shared {formatTimeAgo(row.created_at)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 6,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  capsule: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '100%',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  listing: {
    gap: 2,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
  },
});
