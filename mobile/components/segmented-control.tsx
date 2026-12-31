import { useEffect, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { haptic } from '@/lib/haptics';
import { radius, useTheme } from '@/lib/theme';

const SLIDE = { damping: 18, stiffness: 240 } as const;

/**
 * One choice out of a few views of the same screen. The selected pill
 * slides to the tapped segment and settles with the app's spring, so
 * the switch reads as one control moving rather than two chips
 * swapping colours.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
}: {
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  style?: ViewStyle;
}) {
  const { colors, fonts: f } = useTheme();
  const [layouts, setLayouts] = useState<
    Partial<Record<T, { x: number; width: number }>>
  >({});
  const x = useSharedValue(0);
  const width = useSharedValue(0);
  const placed = useRef(false);
  const active = layouts[value];

  useEffect(() => {
    if (!active) return;
    if (placed.current) {
      x.value = withSpring(active.x, SLIDE);
      width.value = withSpring(active.width, SLIDE);
      return;
    }
    x.value = active.x;
    width.value = active.width;
    placed.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.x, active?.width]);

  const pill = useAnimatedStyle(() => ({
    width: width.value,
    transform: [{ translateX: x.value }],
  }));

  function measure(id: T, event: LayoutChangeEvent) {
    const next = {
      x: event.nativeEvent.layout.x,
      width: event.nativeEvent.layout.width,
    };
    setLayouts((prev) => {
      const current = prev[id];
      return current && current.x === next.x && current.width === next.width
        ? prev
        : { ...prev, [id]: next };
    });
  }

  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.track,
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
        style,
      ]}
    >
      {active ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.pill, { backgroundColor: colors.primary }, pill]}
        />
      ) : null}
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <Pressable
            key={option.id}
            onLayout={(event) => measure(option.id, event)}
            onPress={() => {
              if (selected) return;
              haptic.tap();
              onChange(option.id);
            }}
            hitSlop={{ top: 6, bottom: 6 }}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            style={styles.segment}
          >
            <Text
              numberOfLines={1}
              style={{
                fontSize: 13,
                fontFamily: f.bold,
                color: selected ? colors.onPrimary : colors.text,
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    borderRadius: radius.full,
    borderWidth: 1,
    padding: 3,
  },
  pill: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 0,
    borderRadius: radius.full,
  },
  segment: {
    flexGrow: 1,
    flexShrink: 1,
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
});
