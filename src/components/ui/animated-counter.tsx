'use client';

import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

interface AnimatedCounterProps {
  value: number;
  duration?: number;
  className?: string;
  format?: (value: number) => string;
  fromZero?: boolean;
}

export function formatCount(value: number): string {
  return value.toLocaleString();
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function AnimatedCounter({
  value,
  duration = 1000,
  className,
  format,
  fromZero = false,
}: AnimatedCounterProps) {
  const [displayValue, setDisplayValue] = useState(fromZero ? 0 : value);
  const shownRef = useRef(displayValue);

  useEffect(() => {
    const startValue = shownRef.current;
    if (startValue === value) return;

    const span = prefersReducedMotion() ? 0 : duration;
    const startTime = performance.now();
    let frame = 0;

    const tick = (now: number) => {
      const progress = span > 0 ? Math.min(1, (now - startTime) / span) : 1;
      const eased = 1 - Math.pow(1 - progress, 3);
      const next =
        progress >= 1
          ? value
          : Math.round(startValue + (value - startValue) * eased);
      shownRef.current = next;
      setDisplayValue(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  return (
    <span className={cn('tabular-nums', className)}>
      {format ? format(displayValue) : displayValue}
    </span>
  );
}
