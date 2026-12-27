// The maths behind a list row that slides left to uncover one action,
// kept apart from the gesture wiring like `swipe-reply.ts`.
//
// Every function here is called from a Reanimated gesture callback on the
// UI thread, hence the worklet directives — they are also plain functions
// under Node, which is how the tests reach them.

/** Sideways travel before the row takes the touch from the list. */
export const SWIPE_ROW_ACTIVE_OFFSET_X = 14;

/** Vertical travel that hands the touch back to the list for good. A
 *  scroll that drifts sideways afterwards must not move the row. */
export const SWIPE_ROW_FAIL_OFFSET_Y = 12;

/** Seconds of release velocity counted as extra travel, so a quick flick
 *  opens or closes the row without being dragged half-way. */
const TOSS_SECONDS = 0.05;

/**
 * Where the row sits for a pan that began at `start`. It never moves
 * right of its resting place and never further left than the action is
 * wide.
 */
export function swipeRowOffset(
  start: number,
  translationX: number,
  actionWidth: number
): number {
  'worklet';
  return Math.min(0, Math.max(-actionWidth, start + translationX));
}

/** Where the row comes to rest when released at `offset`: open once it is
 *  past half the action, counting the flick, and closed otherwise. */
export function swipeRowRestingOffset(
  offset: number,
  velocityX: number,
  actionWidth: number
): number {
  'worklet';
  const projected = offset + velocityX * TOSS_SECONDS;
  return projected < -actionWidth / 2 ? -actionWidth : 0;
}
