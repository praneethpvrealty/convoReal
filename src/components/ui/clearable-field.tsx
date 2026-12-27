'use client';

import * as React from 'react';
import { X } from 'lucide-react';

import { cn } from '@/lib/utils';

const CLEARABLE_TYPES = new Set([
  'text',
  'email',
  'tel',
  'url',
  'search',
  'number',
  'password',
]);

const LAYOUT_CLASS =
  /^(?:(?:sm|md|lg|xl|2xl):)*-?(?:(?:w|min-w|max-w|basis|grow|shrink|col|row|self|justify-self|order|m[trblxyse]?)-|flex-(?:1|auto|none|initial)$|(?:grow|shrink|hidden|h-full)$)/;

interface ClearableProps {
  clearable?: boolean;
}

interface ClearableState {
  type?: string;
  value?: unknown;
  disabled?: boolean;
  readOnly?: boolean;
  clearable?: boolean;
}

export function isClearableField({
  type = 'text',
  value,
  disabled,
  readOnly,
  clearable = true,
}: ClearableState): boolean {
  return (
    clearable &&
    !disabled &&
    !readOnly &&
    CLEARABLE_TYPES.has(type) &&
    value !== undefined &&
    value !== null &&
    String(value) !== ''
  );
}

export function splitLayoutClasses(className = ''): {
  layout: string;
  field: string;
} {
  const tokens = className.split(/\s+/).filter(Boolean);
  return {
    layout: tokens.filter((token) => LAYOUT_CLASS.test(token)).join(' '),
    field: tokens
      .filter((token) => !LAYOUT_CLASS.test(token) || token === 'h-full')
      .join(' '),
  };
}

function clearField(field: HTMLInputElement | HTMLTextAreaElement) {
  const prototype =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, '');
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.focus();
}

export function ClearableFrame({
  className,
  show,
  multiline = false,
  children,
}: {
  className?: string;
  show: boolean;
  multiline?: boolean;
  children: React.ReactNode;
}) {
  return (
    <span
      data-slot="clearable-field"
      className={cn(
        'grid min-w-0 grid-cols-[minmax(0,1fr)] *:col-start-1 *:row-start-1',
        className
      )}
    >
      {children}
      {show && (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Clear text"
          title="Clear"
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            const field = event.currentTarget.previousElementSibling;
            if (
              field instanceof HTMLInputElement ||
              field instanceof HTMLTextAreaElement
            ) {
              clearField(field);
            }
          }}
          className={cn(
            'text-muted-foreground hover:text-foreground mr-1.5 cursor-pointer justify-self-end rounded-md p-1 transition-colors disabled:hidden',
            multiline ? 'mt-1.5 self-start' : '-my-1 self-center'
          )}
        >
          <X className="size-3.5" />
        </button>
      )}
    </span>
  );
}

const CLEAR_ROOM = 'pr-8 [&::-webkit-search-cancel-button]:hidden';

export function clearableFieldClasses(show: boolean) {
  return show ? CLEAR_ROOM : undefined;
}

export function ClearableInput({
  className,
  clearable,
  ...props
}: React.ComponentProps<'input'> & ClearableProps) {
  const show = isClearableField({ ...props, clearable });
  const { layout, field } = splitLayoutClasses(className);
  return (
    <ClearableFrame className={layout} show={show}>
      <input
        {...props}
        className={cn('w-full min-w-0', field, clearableFieldClasses(show))}
      />
    </ClearableFrame>
  );
}

export function ClearableTextarea({
  className,
  clearable,
  ...props
}: React.ComponentProps<'textarea'> & ClearableProps) {
  const show = isClearableField({ ...props, type: 'text', clearable });
  const { layout, field } = splitLayoutClasses(className);
  return (
    <ClearableFrame className={layout} show={show} multiline>
      <textarea
        {...props}
        className={cn('w-full min-w-0', field, clearableFieldClasses(show))}
      />
    </ClearableFrame>
  );
}
