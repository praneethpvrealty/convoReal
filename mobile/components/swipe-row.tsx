import { useImperativeHandle, useState, type ReactNode, type Ref } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import {
  SWIPE_ROW_ACTIVE_OFFSET_X,
  SWIPE_ROW_FAIL_OFFSET_Y,
  swipeRowOffset,
  swipeRowRestingOffset,
} from '@/lib/swipe-row';

export interface SwipeRowHandle {
  close: () => void;
}

const SETTLE = { damping: 26, stiffness: 300, overshootClamping: true };

/**
 * A list row that slides left to uncover one action.
 *
 * The pan fails on vertical movement, so a scroll that drifts sideways
 * stays a scroll: gesture-handler 3's own swipeable keeps tracking after
 * the list has taken the touch, stops the scroll and moves the row. The
 * action slides in beside the row instead of sitting behind it, so a
 * translucent row never shows it.
 */
export function SwipeRow({
  ref,
  actionWidth,
  action,
  children,
}: {
  ref?: Ref<SwipeRowHandle>;
  actionWidth: number;
  action: ReactNode;
  children: ReactNode;
}) {
  const offset = useSharedValue(0);
  const start = useSharedValue(0);
  const [open, setOpen] = useState(false);

  const close = () => {
    offset.set(withSpring(0, SETTLE));
    setOpen(false);
  };

  useImperativeHandle(ref, () => ({ close }));

  const pan = Gesture.Pan()
    .activeOffsetX([-SWIPE_ROW_ACTIVE_OFFSET_X, SWIPE_ROW_ACTIVE_OFFSET_X])
    .failOffsetY([-SWIPE_ROW_FAIL_OFFSET_Y, SWIPE_ROW_FAIL_OFFSET_Y])
    .onStart(() => {
      start.set(offset.get());
    })
    .onUpdate((event) => {
      offset.set(swipeRowOffset(start.get(), event.translationX, actionWidth));
    })
    .onEnd((event, success) => {
      const rest = swipeRowRestingOffset(
        offset.get(),
        success ? event.velocityX : 0,
        actionWidth
      );
      offset.set(withSpring(rest, SETTLE));
      runOnJS(setOpen)(rest !== 0);
    });

  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: offset.get() }],
  }));
  const actionStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: actionWidth + offset.get() }],
  }));

  return (
    <View style={styles.clip}>
      <Animated.View
        style={[styles.action, { width: actionWidth }, actionStyle]}
      >
        {action}
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={rowStyle}>
          {children}
          {open ? (
            <Pressable
              onPress={close}
              accessibilityRole="button"
              accessibilityLabel="Hide actions"
              style={StyleSheet.absoluteFill}
            />
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  action: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    flexDirection: 'row',
  },
});
