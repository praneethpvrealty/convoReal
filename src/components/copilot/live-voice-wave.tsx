'use client';

import { useEffect, useState, type RefObject } from 'react';

import {
  nextVoiceBar,
  pushVoiceBar,
  restingVoiceBars,
  VOICE_WAVE_TICK_MS,
} from '@/lib/copilot/live/voice-activity';
import { cn } from '@/lib/utils';

export function LiveVoiceWave({
  levelRef,
  count,
  className,
}: {
  levelRef: RefObject<number>;
  count: number;
  className?: string;
}) {
  const [bars, setBars] = useState(() => restingVoiceBars(count));

  useEffect(() => {
    const still =
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let tick = 0;
    const timer = window.setInterval(() => {
      tick += 1;
      const next = nextVoiceBar(levelRef.current, tick, still);
      setBars((current) => pushVoiceBar(current, next));
    }, VOICE_WAVE_TICK_MS);
    return () => window.clearInterval(timer);
  }, [levelRef]);

  return (
    <div
      aria-hidden
      data-slot="live-voice-wave"
      className={cn(
        'flex max-w-full items-center justify-end gap-[3px] overflow-hidden',
        className
      )}
    >
      {bars.map((height, index) => (
        <span
          key={index}
          className="bg-primary w-[3px] shrink-0 rounded-full transition-[height] duration-100 ease-linear motion-reduce:transition-none"
          style={{
            height: `${Math.round(height * 100)}%`,
            opacity: 0.25 + (0.75 * (index + 1)) / count,
          }}
        />
      ))}
    </div>
  );
}
