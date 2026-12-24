import { useLayoutEffect, useRef, useState } from 'react';

type Actions<T> = { [K in keyof T]: (...args: never[]) => unknown };

/**
 * The same functions on every render, each calling the latest version it
 * was given, so memoised children keep their props. For event handlers
 * only: not for use while rendering.
 */
export function useStableActions<T extends Actions<T>>(actions: T): T {
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  });
  const [stable] = useState(
    () =>
      Object.fromEntries(
        (Object.keys(actions) as (keyof T)[]).map((name) => [
          name,
          (...args: never[]) => latest.current[name](...args),
        ])
      ) as T
  );
  return stable;
}
