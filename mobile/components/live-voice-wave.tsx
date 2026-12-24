import { useEffect, type RefObject } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { useTheme } from '@/lib/theme';
import {
  nextVoiceBar,
  pushVoiceBar,
  restingVoiceBars,
  VOICE_WAVE_REST,
  VOICE_WAVE_TICK_MS,
} from '@shared/lib/copilot/live/voice-activity';

function WaveBar({
  bars,
  index,
  count,
  height,
  color,
}: {
  bars: SharedValue<number[]>;
  index: number;
  count: number;
  height: number;
  color: string;
}) {
  const bar = useAnimatedStyle(() => ({
    height: withTiming((bars.value[index] ?? VOICE_WAVE_REST) * height, {
      duration: VOICE_WAVE_TICK_MS,
      easing: Easing.linear,
    }),
  }));
  return (
    <Animated.View
      style={[
        styles.bar,
        {
          backgroundColor: color,
          opacity: 0.25 + (0.75 * (index + 1)) / count,
        },
        bar,
      ]}
    />
  );
}

export function LiveVoiceWave({
  levelRef,
  count,
  height,
  style,
}: {
  levelRef: RefObject<number>;
  count: number;
  height: number;
  style?: ViewStyle;
}) {
  const { colors } = useTheme();
  const still = useReducedMotion();
  const bars = useSharedValue(restingVoiceBars(count));

  useEffect(() => {
    let tick = 0;
    let shown = restingVoiceBars(count);
    const timer = setInterval(() => {
      tick += 1;
      shown = pushVoiceBar(shown, nextVoiceBar(levelRef.current, tick, still));
      bars.set(shown);
    }, VOICE_WAVE_TICK_MS);
    return () => clearInterval(timer);
  }, [bars, count, levelRef, still]);

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.wave, { height }, style]}
    >
      {Array.from({ length: count }, (_, index) => (
        <WaveBar
          key={index}
          bars={bars}
          index={index}
          count={count}
          height={height}
          color={colors.primary}
        />
      ))}
    </View>
  );
}

export function LiveMicPulse() {
  const { colors } = useTheme();
  const still = useReducedMotion();
  const progress = useSharedValue(0);

  useEffect(() => {
    if (still) return;
    progress.set(
      withRepeat(
        withTiming(1, { duration: 1400, easing: Easing.out(Easing.quad) }),
        -1,
        false
      )
    );
  }, [progress, still]);

  const ring = useAnimatedStyle(() => ({
    opacity: 0.4 * (1 - progress.value),
    transform: [{ scale: 1 + 0.45 * progress.value }],
  }));

  if (still) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        styles.ring,
        { backgroundColor: colors.primary },
        ring,
      ]}
    />
  );
}

export function LivePanel({
  open,
  height,
  children,
}: {
  open: boolean;
  height: number;
  children: React.ReactNode;
}) {
  const still = useReducedMotion();
  const panel = useAnimatedStyle(() => ({
    height: withTiming(open ? height : 0, { duration: still ? 0 : 200 }),
    opacity: withTiming(open ? 1 : 0, { duration: still ? 0 : 200 }),
  }));
  return (
    <Animated.View
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      style={[styles.panel, panel]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wave: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 3,
    maxWidth: '100%',
    overflow: 'hidden',
  },
  bar: { width: 3, borderRadius: 2, flexShrink: 0 },
  ring: { borderRadius: 999 },
  panel: { overflow: 'hidden' },
});
