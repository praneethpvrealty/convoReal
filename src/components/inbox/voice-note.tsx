'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ImageOff, Pause, Play } from 'lucide-react';

import {
  playedBars,
  voiceClock,
  voiceProgress,
  voiceWaveform,
} from '@/lib/conversations/voice-waveform';
import { cn } from '@/lib/utils';

interface VoiceNoteProps {
  src: string;
}

const SPEEDS = [1, 1.5, 2] as const;
const SEEK_STEP_SECONDS = 5;

export function VoiceNote({ src }: VoiceNoteProps) {
  const audio = useRef<HTMLAudioElement>(null);
  const bars = useMemo(() => voiceWaveform(src), [src]);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    if (element.error) setFailed(true);
    else if (element.readyState >= 1) setDuration(element.duration);
  }, []);

  const known = Number.isFinite(duration) && duration > 0;
  const played = playedBars(voiceProgress(position, duration), bars.length);

  const toggle = () => {
    const element = audio.current;
    if (!element) return;
    if (!element.paused) {
      element.pause();
      return;
    }
    if (element.ended) element.currentTime = 0;
    void element.play().catch(() => setPlaying(false));
  };

  const seekTo = (seconds: number) => {
    const element = audio.current;
    if (!element || !known) return;
    const next = Math.min(duration, Math.max(0, seconds));
    element.currentTime = next;
    setPosition(next);
  };

  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    if (audio.current) audio.current.playbackRate = next;
  };

  if (failed) {
    return (
      <div className="flex items-center gap-2 rounded-lg bg-slate-700/40 px-3 py-2 text-xs text-slate-300">
        <ImageOff className="h-4 w-4 shrink-0 text-slate-500" />
        <span>Audio unavailable</span>
      </div>
    );
  }

  return (
    <div className="flex w-60 max-w-full items-center gap-2.5">
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        className="hidden"
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setFailed(true)}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-current/15 transition-transform duration-200 ease-out hover:bg-current/25 active:scale-90 motion-reduce:transition-none"
      >
        {playing ? (
          <Pause className="size-4 fill-current" />
        ) : (
          <Play className="size-4 translate-x-px fill-current" />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <div
          role="slider"
          tabIndex={0}
          aria-label="Voice note position"
          aria-valuemin={0}
          aria-valuemax={known ? Math.round(duration) : 0}
          aria-valuenow={Math.round(position)}
          aria-valuetext={`${voiceClock(position)} of ${voiceClock(known ? duration : 0)}`}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            if (box.width <= 0) return;
            seekTo(((event.clientX - box.left) / box.width) * duration);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight')
              seekTo(position + SEEK_STEP_SECONDS);
            else if (event.key === 'ArrowLeft')
              seekTo(position - SEEK_STEP_SECONDS);
            else if (event.key === 'Home') seekTo(0);
            else if (event.key === 'End') seekTo(duration);
            else return;
            event.preventDefault();
          }}
          className={cn(
            'focus-visible:ring-ring/60 flex h-6 items-center gap-[3px] rounded-sm outline-none focus-visible:ring-2',
            known && 'cursor-pointer'
          )}
        >
          {bars.map((height, index) => (
            <span
              key={index}
              data-played={index < played}
              style={{ height: `${Math.round(height * 100)}%` }}
              className="min-h-0.5 flex-1 rounded-full bg-current opacity-35 transition-[opacity,scale] duration-200 ease-out data-[played=true]:scale-y-110 data-[played=true]:opacity-100 motion-reduce:transition-none"
            />
          ))}
        </div>
        <div className="mt-0.5 flex items-center justify-between text-[10px] leading-none opacity-70">
          <span className="tabular-nums">
            {voiceClock(position > 0 || !known ? position : duration)}
          </span>
          <button
            type="button"
            onClick={cycleSpeed}
            aria-label={`Playback speed ${speed}×`}
            className="cursor-pointer rounded px-1 py-0.5 font-semibold tabular-nums hover:bg-current/15"
          >
            {speed}×
          </button>
        </div>
      </div>
    </div>
  );
}
