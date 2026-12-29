import { Pressable, StyleSheet, Text, View } from 'react-native';

import { spacing, useTheme } from '@/lib/theme';

interface ModerationActionsProps {
  reportLabel: string;
  blocked: boolean;
  busy: boolean;
  hint: string;
  onReport: () => void;
  onBlock: (blocked: boolean) => void;
}

export function ModerationActions({
  reportLabel,
  blocked,
  busy,
  hint,
  onReport,
  onBlock,
}: ModerationActionsProps) {
  const { colors, fonts: f } = useTheme();
  const text = {
    fontSize: 13,
    fontFamily: f.semibold,
    color: colors.textMuted,
  };
  return (
    <View style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', gap: spacing.lg }}>
        <Pressable
          onPress={onReport}
          accessibilityRole="button"
          style={styles.action}
        >
          <Text style={text}>{reportLabel}</Text>
        </Pressable>
        <Pressable
          onPress={() => onBlock(!blocked)}
          disabled={busy}
          accessibilityRole="button"
          style={[styles.action, { opacity: busy ? 0.5 : 1 }]}
        >
          <Text style={text}>
            {blocked ? 'Unblock this agency' : 'Block this agency'}
          </Text>
        </Pressable>
      </View>
      <Text style={{ fontSize: 11.5, color: colors.textFaint }}>{hint}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  action: { minHeight: 44, justifyContent: 'center' },
});
