import { X } from 'lucide-react';

import { cn } from '@/lib/utils';

interface ClearInputButtonProps {
  value: string;
  onClear: () => void;
  label?: string;
  className?: string;
}

export function ClearInputButton({
  value,
  onClear,
  label = 'Clear search',
  className,
}: ClearInputButtonProps) {
  if (!value) return null;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClear}
      className={cn(
        'absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded-md p-1 text-slate-400 transition-colors hover:text-white',
        className
      )}
    >
      <X className="size-3.5" />
    </button>
  );
}
