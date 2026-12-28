import { Ionicons } from '@expo/vector-icons';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  AUDIENCE_LIMITED_REASON,
  AUDIENCE_WARNINGS_LOADING,
  AUDIENCE_WARNINGS_TITLE,
  audienceWarningLines,
  audienceWarningsFailed,
  hasAudienceWarnings,
  leaveOutLimitedLabel,
  type AudienceWarnings,
} from '@shared/lib/broadcasts/audience-warnings';

import { haptic } from '@/lib/haptics';
import { radius, spacing, useTheme } from '@/lib/theme';

/** Web parity: AudienceWarningsCard in src/components/broadcasts. */
export function AudienceWarningsCard({
  warnings,
  loading,
  failed,
  onRetry,
  skipLimited,
  onSkipLimitedChange,
}: {
  warnings: AudienceWarnings | undefined;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  skipLimited: boolean;
  onSkipLimitedChange: (next: boolean) => void;
}) {
  const { colors, fonts: f } = useTheme();
  if (loading) {
    return (
      <View style={styles.row}>
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={{ flex: 1, fontSize: 12.5, color: colors.textMuted }}>
          {AUDIENCE_WARNINGS_LOADING}
        </Text>
      </View>
    );
  }
  if (!warnings) {
    return failed ? (
      <View style={styles.row}>
        <Text style={{ flex: 1, fontSize: 12.5, color: colors.textMuted }}>
          {audienceWarningsFailed(skipLimited)}
        </Text>
        <Pressable onPress={onRetry} accessibilityRole="button" hitSlop={8}>
          <Text
            style={{
              fontSize: 13,
              fontFamily: f.semibold,
              color: colors.primary,
            }}
          >
            Check again
          </Text>
        </Pressable>
      </View>
    ) : null;
  }
  if (!hasAudienceWarnings(warnings)) return null;
  const text = { fontSize: 13, lineHeight: 18, color: colors.text };
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.card, { backgroundColor: colors.warningSoft }]}
    >
      <View style={styles.row}>
        <Ionicons name="warning-outline" size={16} color={colors.warning} />
        <Text
          style={{
            fontSize: 13,
            fontFamily: f.semibold,
            color: colors.warning,
          }}
        >
          {AUDIENCE_WARNINGS_TITLE}
        </Text>
      </View>
      {warnings.limited > 0 ? (
        <Pressable
          onPress={() => {
            haptic.tap();
            onSkipLimitedChange(!skipLimited);
          }}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: skipLimited }}
          style={styles.row}
        >
          <Ionicons
            name={skipLimited ? 'checkbox' : 'square-outline'}
            size={20}
            color={skipLimited ? colors.primary : colors.textFaint}
          />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={text}>{leaveOutLimitedLabel(warnings.limited)}</Text>
            <Text style={{ fontSize: 12, color: colors.textMuted }}>
              {AUDIENCE_LIMITED_REASON}
            </Text>
          </View>
        </Pressable>
      ) : null}
      {audienceWarningLines(warnings).map((line) => (
        <Text key={line} style={text}>
          {line}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  card: { gap: spacing.sm, borderRadius: radius.md, padding: spacing.md },
});
