'use client';

import { useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import type { LiveResultGroup } from '@/lib/copilot/live/protocol';
import { LIVE_GROUP_SHOWN } from '@/lib/copilot/live/ticks';
import { cn } from '@/lib/utils';

interface LivePeopleGroupProps {
  group: LiveResultGroup;
  busy: boolean;
  onTick: (id: string) => void;
  onTickAll: (on: boolean) => void;
  onOpen: (navigateTo: string) => void;
}

export function LivePeopleGroup({
  group,
  busy,
  onTick,
  onTickAll,
  onOpen,
}: LivePeopleGroupProps) {
  const [all, setAll] = useState(false);
  const rows = group.items.filter((item) => item.tick != null);
  const ticked = rows.filter((item) => item.tick).length;
  const everyone = ticked === rows.length;
  const shown = all ? group.items : group.items.slice(0, LIVE_GROUP_SHOWN);
  return (
    <>
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="text-xs font-bold tracking-wide text-slate-400 uppercase">
          {group.heading}{' '}
          <span className="font-semibold normal-case">
            {rows.length ? `${ticked} of ${rows.length}` : group.items.length}
          </span>
        </p>
        {rows.length > 1 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onTickAll(!everyone)}
            className="text-primary text-xs font-bold hover:underline disabled:opacity-50"
          >
            {everyone ? 'Untick all' : 'Tick all'}
          </button>
        )}
      </div>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {shown.map((item, index) => (
          <div
            key={item.ref?.id ?? index}
            className={cn(
              'flex items-center rounded-lg border bg-slate-900/60',
              item.tick ? 'border-primary/40' : 'border-slate-800'
            )}
          >
            {item.tick != null && item.ref && (
              <button
                type="button"
                role="checkbox"
                aria-checked={item.tick}
                aria-label={item.label}
                disabled={busy}
                onClick={() => onTick(item.ref!.id)}
                className="self-stretch py-2 pr-1 pl-3 disabled:opacity-50"
              >
                <span
                  className={cn(
                    'flex h-5 w-5 items-center justify-center rounded border',
                    item.tick
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-slate-600'
                  )}
                >
                  {item.tick && <Check className="h-3.5 w-3.5" />}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={!item.navigateTo}
              onClick={() => item.navigateTo && onOpen(item.navigateTo)}
              className="group flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left disabled:cursor-default"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-white">
                  {item.label}
                </span>
                {item.subtitle && (
                  <span className="line-clamp-2 text-xs text-slate-400">
                    {item.subtitle}
                  </span>
                )}
              </span>
              {item.navigateTo && (
                <ChevronRight className="group-hover:text-primary h-4 w-4 shrink-0 text-slate-600" />
              )}
            </button>
          </div>
        ))}
      </div>
      {shown.length < group.items.length && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="text-primary mt-2 text-xs font-bold hover:underline"
        >
          Show all {group.items.length}
        </button>
      )}
    </>
  );
}
