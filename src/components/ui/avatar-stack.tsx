'use client';

import {
  PEOPLE_STACK_FACES,
  peopleStack,
  personInitials,
  type StackPerson,
} from '@/lib/people-stack';
import { cn } from '@/lib/utils';

// A face is an opaque disc with the tint laid over it, so it cleanly
// covers the face beneath instead of letting it show through.
const FACE_CLASS =
  'ease-spring relative flex size-7 shrink-0 rounded-full bg-slate-900 text-[9px] leading-none font-black ring-2 ring-slate-900 transition-[margin] duration-500 select-none motion-reduce:transition-none';

// Faces overlap just short of the initials at rest and lean apart under the pointer or the keyboard;
// under reduced motion they stay put.
const LEAN_CLASS =
  '-ml-1.5 motion-safe:group-hover/stack:-ml-0.5 motion-safe:group-focus-visible/stack:-ml-0.5';

interface AvatarStackProps {
  /** The people folded away, in the order their rows will appear. */
  people: readonly StackPerson[];
  /** What pressing the stack does, e.g. "Show all 8". The button's name. */
  label: string;
  onExpand: () => void;
  /** Faces drawn before the rest become a "+N". */
  faces?: number;
  className?: string;
}

/**
 * People a list is holding back, drawn as overlapping initials with a
 * count. One button: pressing it opens the list. The faces lean apart
 * under the pointer so the stack reads as something that opens.
 *
 * Mobile parity: mobile/components/avatar-stack.tsx.
 */
export function AvatarStack({
  people,
  label,
  onExpand,
  faces = PEOPLE_STACK_FACES,
  className,
}: AvatarStackProps) {
  const stack = peopleStack(people, faces);
  if (people.length === 0) return null;

  return (
    <button
      type="button"
      onClick={onExpand}
      aria-expanded={false}
      className={cn(
        'group/stack text-primary focus-visible:ring-primary inline-flex cursor-pointer items-center gap-2 rounded-full py-0.5 pr-2 text-[11px] font-extrabold focus:outline-none focus-visible:ring-1',
        className
      )}
    >
      <span
        aria-hidden="true"
        data-slot="avatar-stack-faces"
        className="flex items-center"
      >
        {stack.faces.map((person, index) => (
          <span
            key={person.id}
            data-slot="avatar-stack-face"
            className={cn(FACE_CLASS, index > 0 && LEAN_CLASS)}
          >
            <span className="bg-primary/20 text-primary flex size-full items-center justify-center rounded-full">
              {personInitials(person.name)}
            </span>
          </span>
        ))}
        {stack.extra > 0 && (
          <span
            data-slot="avatar-stack-count"
            className={cn(
              FACE_CLASS,
              'w-auto min-w-7',
              stack.faces.length > 0 && LEAN_CLASS
            )}
          >
            <span className="flex size-full items-center justify-center rounded-full bg-slate-800 px-1.5 text-slate-300 tabular-nums">
              +{stack.extra}
            </span>
          </span>
        )}
      </span>
      <span className="group-hover/stack:underline">{label}</span>
    </button>
  );
}
