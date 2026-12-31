'use client';

import { useLayoutEffect, useRef } from 'react';

import { cn } from '@/lib/utils';

interface SlidingIndicatorProps {
  activeKey: string | null;
  className?: string;
}

export const SLIDING_ACTIVE_ATTRIBUTE = 'data-sliding-active';

export function SlidingIndicator({
  activeKey,
  className,
}: SlidingIndicatorProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  useLayoutEffect(() => {
    const indicator = ref.current;
    const parent = indicator?.parentElement;
    if (!indicator || !parent) return;

    const place = () => {
      const target = parent.querySelector<HTMLElement>(
        `[${SLIDING_ACTIVE_ATTRIBUTE}="true"]`
      );
      if (!target) {
        indicator.style.opacity = '0';
        placed.current = false;
        return;
      }
      const first = !placed.current;
      if (first) indicator.style.transition = 'none';
      indicator.style.setProperty('--sliding-left', `${target.offsetLeft}px`);
      indicator.style.setProperty('--sliding-top', `${target.offsetTop}px`);
      indicator.style.setProperty('--sliding-width', `${target.offsetWidth}px`);
      indicator.style.setProperty(
        '--sliding-height',
        `${target.offsetHeight}px`
      );
      indicator.style.opacity = '1';
      placed.current = true;
      if (first) {
        void indicator.offsetWidth;
        indicator.style.transition = '';
      }
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [activeKey]);

  return (
    <span
      ref={ref}
      aria-hidden
      data-slot="sliding-indicator"
      className={cn(
        'ease-spring pointer-events-none absolute top-0 left-0 h-(--sliding-height) w-(--sliding-width) translate-x-(--sliding-left) translate-y-(--sliding-top) opacity-0 transition-[translate,width,height] duration-500 motion-reduce:transition-none',
        className
      )}
    />
  );
}
