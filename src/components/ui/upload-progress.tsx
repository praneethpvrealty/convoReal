'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';

import { cn } from '@/lib/utils';

interface UploadProgressProps {
  fraction: number;
  label: string;
  finished?: boolean;
  className?: string;
}

export function uploadCountLabel(
  done: number,
  total: number,
  finished: boolean
): string {
  if (finished) return `${done} uploaded`;
  return total > 1 ? `Uploading ${done} of ${total}` : 'Uploading…';
}

export function useSettledFlash(holdMs = 1800) {
  const [settled, setSettled] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reset = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setSettled(false);
  }, []);

  const flash = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setSettled(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setSettled(false);
    }, holdMs);
  }, [holdMs]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  return { settled, flash, reset };
}

export function UploadProgress({
  fraction,
  label,
  finished = false,
  className,
}: UploadProgressProps) {
  const percent = finished
    ? 100
    : Math.round(Math.min(1, Math.max(0, fraction || 0)) * 100);

  return (
    <div className={cn('flex items-center gap-2', className)}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800"
      >
        <div
          data-finished={finished}
          style={{ width: `${Math.max(6, percent)}%` }}
          className="bg-primary ease-spring h-full rounded-full transition-[width,background-color] duration-500 data-[finished=true]:bg-emerald-500 motion-reduce:transition-none"
        />
      </div>
      <span
        aria-live="polite"
        className="flex shrink-0 items-center gap-1 text-[11px] text-slate-400 tabular-nums"
      >
        {finished && (
          <span className="animate-pop-in flex size-4 items-center justify-center rounded-full bg-emerald-500 text-white motion-reduce:animate-none">
            <Check className="size-3" strokeWidth={3} />
          </span>
        )}
        {label}
      </span>
    </div>
  );
}
