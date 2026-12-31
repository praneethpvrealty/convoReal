import { Pressable, StyleSheet, Text, View } from 'react-native';

import { haptic } from '@/lib/haptics';
import { spacing, useTheme } from '@/lib/theme';
import {
  PEOPLE_STACK_FACES,
  peopleStack,
  personInitials,
  type StackPerson,
} from '@shared/lib/people-stack';

// Faces overlap just short of the initials, so two letters stay readable.
const FACE = 28;
const OVERLAP = -6;

/**
 * People a list is holding back, drawn as overlapping initials with a
 * count. One button: pressing it opens the list.
 *
 * Web parity: src/components/ui/avatar-stack.tsx.
 */
export function AvatarStack({
  people,
  label,
  onExpand,
  faces = PEOPLE_STACK_FACES,
}: {
  /** The people folded away, in the order their rows will appear. */
  people: readonly StackPerson[];
  /** What pressing the stack does, e.g. "Show all 8". */
  label: string;
  onExpand: () => void;
  faces?: number;
}) {
  const { colors, fonts: f } = useTheme();
  const stack = peopleStack(people, faces);
  if (people.length === 0) return null;

  return (
    <Pressable
      onPress={() => {
        haptic.tap();
        onExpand();
      }}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: false }}
      style={styles.row}
    >
      <View
        style={styles.faces}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {stack.faces.map((person, index) => (
          <View
            key={person.id}
            style={[
              styles.face,
              {
                marginLeft: index === 0 ? 0 : OVERLAP,
                backgroundColor: colors.surfaceWell,
                borderColor: colors.surfaceWell,
              },
            ]}
          >
            <View
              style={[styles.fill, { backgroundColor: colors.primarySoft }]}
            >
              <Text
                style={{
                  fontSize: 10,
                  fontFamily: f.extrabold,
                  color: colors.primary,
                }}
              >
                {personInitials(person.name)}
              </Text>
            </View>
          </View>
        ))}
        {stack.extra > 0 ? (
          <View
            style={[
              styles.face,
              styles.count,
              {
                marginLeft: stack.faces.length === 0 ? 0 : OVERLAP,
                backgroundColor: colors.surfaceWell,
                borderColor: colors.surfaceWell,
              },
            ]}
          >
            <View
              style={[styles.fill, { backgroundColor: colors.surfaceSunken }]}
            >
              <Text
                style={{
                  fontSize: 10,
                  fontFamily: f.extrabold,
                  color: colors.textMuted,
                  fontVariant: ['tabular-nums'],
                }}
              >
                +{stack.extra}
              </Text>
            </View>
          </View>
        ) : null}
      </View>
      <Text style={{ fontSize: 12, fontFamily: f.bold, color: colors.primary }}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.sm,
  },
  faces: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  // The outer ring is opaque so a face cleanly covers the one under it;
  // the tint sits on the inner fill.
  face: {
    width: FACE,
    height: FACE,
    borderRadius: FACE / 2,
    borderWidth: 2,
    overflow: 'hidden',
  },
  count: {
    width: undefined,
    minWidth: FACE,
  },
  fill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
});
