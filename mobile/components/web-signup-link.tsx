import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { haptic } from '@/lib/haptics';
import { useTheme } from '@/lib/theme';
import { openWebSignup } from '@/lib/web-signup';

export function WebSignupLink() {
  const { colors, fonts: f } = useTheme();
  return (
    <View style={styles.wrap}>
      <Pressable
        testID="login-web-signup"
        onPress={() => {
          haptic.tap();
          void openWebSignup().catch(() => haptic.warn());
        }}
        hitSlop={10}
        accessibilityRole="link"
        accessibilityHint="Opens the ConvoReal website"
        style={styles.link}
      >
        <Ionicons name="person-add-outline" size={15} color={colors.primary} />
        <Text
          style={{
            color: colors.primary,
            fontSize: 13.5,
            fontFamily: f.semibold,
          }}
        >
          New team member? Sign up on the web
        </Text>
      </Pressable>
      <Text style={[styles.hint, { color: colors.textFaint }]}>
        Have an invite link from your team? Open that link instead.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center' },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
  },
  hint: { fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
});
