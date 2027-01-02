'use client';

import { useState, type ReactNode } from 'react';
import {
  CornerUpLeft,
  Copy,
  Flag,
  Forward,
  Pin,
  RotateCw,
  SmilePlus,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  canRetryDeliveryFailure,
  stripDeliveryFailure,
} from '@/lib/whatsapp/delivery-failure';
import type { Message } from '@/types';
import { HIDE_ACTION_LABEL } from '@/lib/whatsapp/message-state';

// WhatsApp's own quick-reaction bar starts with these six. Picking the same
// set keeps the affordance familiar without pulling in a 300KB emoji library.
const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

interface MessageActionsProps {
  message: Message;
  onReply: () => void;
  onReact: (emoji: string) => void;
  /** Send this message again as a new one. Offered only for our own
   *  messages that still have text — see `canResend`. */
  onResend: () => void;
  /** Send this message's text on to other contacts. */
  onForward: () => void;
  /** Engine-local pin — nothing changes on the contact's phone, since
   *  the Cloud API pins group messages only. */
  onTogglePin: () => void;
  /** Engine-local hide. NOT a recall: WhatsApp has no way to delete a
   *  sent message from the customer's phone, so this label must never
   *  read as "delete for everyone". */
  onHide: () => void;
  onReport: () => void;
  children: ReactNode;
}

/** The message as it was composed, minus the delivery-failure note the
 *  status webhook appends to a failed row's body. Resending or
 *  forwarding that note would send our own error report to a customer. */
export function actionableText(message: Message): string {
  return stripDeliveryFailure(message.content_text);
}

/** Only our own messages can be sent again — "resending" something the
 *  contact wrote would put their words in our voice. Media has no text
 *  to put back on the wire. */
export function canResend(message: Message): boolean {
  return (
    message.sender_type !== 'customer' &&
    actionableText(message) !== '' &&
    canRetryDeliveryFailure(message)
  );
}

/** Anything with text can be forwarded, from either side of the thread. */
export function canForward(message: Message): boolean {
  return actionableText(message) !== '';
}

/**
 * Hover/long-press toolbar wrapper around a `<MessageBubble>`. The bubble
 * itself stays a pure presenter — this component owns the action surface so
 * the bubble's render path is unaffected when the toolbar isn't visible.
 */
export function MessageActions({
  message,
  onReply,
  onReact,
  onResend,
  onForward,
  onTogglePin,
  onHide,
  onReport,
  children,
}: MessageActionsProps) {
  // Touch devices have no hover. Long-press fires `contextmenu`; we capture
  // it, suppress the native menu, and pin the toolbar open until the user
  // interacts elsewhere.
  const [touchOpen, setTouchOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const isAgent =
    message.sender_type === 'agent' || message.sender_type === 'bot';

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setTouchOpen(true);
  };

  const handleCopy = async () => {
    const text = message.content_text ?? '';
    if (!text) {
      toast.error('Nothing to copy');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied');
    } catch {
      toast.error('Copy failed');
    }
    setTouchOpen(false);
  };

  const handlePickEmoji = (emoji: string) => {
    onReact(emoji);
    setPickerOpen(false);
    setTouchOpen(false);
  };

  const handleReply = () => {
    onReply();
    setTouchOpen(false);
  };

  const handleResend = () => {
    onResend();
    setTouchOpen(false);
  };

  const handleForward = () => {
    onForward();
    setTouchOpen(false);
  };

  // Row alignment lives here (not in MessageBubble) so the `group/actions`
  // hover region matches the bubble's content width — hovering empty space
  // in the row no longer reveals the toolbar.
  return (
    <div
      className={cn('flex w-full', isAgent ? 'justify-end' : 'justify-start')}
      onContextMenu={handleContextMenu}
      onBlur={() => setTouchOpen(false)}
    >
      {/* `min-w-0` lets this flex child actually respect the 75% cap.
       *  Default `min-width: auto` lets content (a long quote preview,
       *  an unbroken URL) push past the cap and shove the row past
       *  100%, which used to bleed across into the contact-sidebar
       *  area. See issue #165. */}
      <div className="group/actions relative max-w-[75%] min-w-0">
        {children}
        <div
          data-touch-open={touchOpen || pickerOpen ? 'true' : undefined}
          className={cn(
            'absolute -top-3 z-10 flex h-7 items-center gap-0.5 rounded-full border border-slate-700 bg-slate-900/95 px-1 shadow-md backdrop-blur-sm transition-opacity',
            'opacity-0 group-focus-within/actions:opacity-100 group-hover/actions:opacity-100',
            'data-[touch-open=true]:opacity-100',
            isAgent ? 'right-3' : 'left-3'
          )}
        >
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger
              className="flex h-5 w-5 items-center justify-center rounded-full text-slate-300 hover:bg-slate-700 hover:text-white"
              aria-label="React"
            >
              <SmilePlus className="h-3.5 w-3.5" />
            </PopoverTrigger>
            <PopoverContent
              className="flex w-auto flex-row gap-1 p-1.5"
              sideOffset={6}
            >
              {QUICK_EMOJIS.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => handlePickEmoji(e)}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none transition-transform hover:scale-125 hover:bg-slate-700"
                  aria-label={`React with ${e}`}
                >
                  {e}
                </button>
              ))}
            </PopoverContent>
          </Popover>
          <button
            type="button"
            onClick={handleReply}
            className="flex h-5 w-5 items-center justify-center rounded-full text-slate-300 hover:bg-slate-700 hover:text-white"
            aria-label="Reply"
          >
            <CornerUpLeft className="h-3.5 w-3.5" />
          </button>
          {canResend(message) && (
            <button
              type="button"
              onClick={handleResend}
              className="flex h-5 w-5 items-center justify-center rounded-full text-slate-300 hover:bg-slate-700 hover:text-white"
              aria-label="Send again"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          )}
          {canForward(message) && (
            <button
              type="button"
              onClick={handleForward}
              className="flex h-5 w-5 items-center justify-center rounded-full text-slate-300 hover:bg-slate-700 hover:text-white"
              aria-label="Forward"
            >
              <Forward className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="flex h-5 w-5 items-center justify-center rounded-full text-slate-300 hover:bg-slate-700 hover:text-white"
            aria-label="Copy"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onTogglePin}
            className="flex h-5 w-5 items-center justify-center rounded-full text-slate-300 hover:bg-slate-700 hover:text-white"
            aria-label={message.pinned_at ? 'Unpin' : 'Pin'}
            title={
              message.pinned_at
                ? 'Unpin from this conversation'
                : 'Pin for your team — the contact sees no change'
            }
          >
            <Pin className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onHide}
            className="flex h-5 w-5 items-center justify-center rounded-full text-slate-300 hover:bg-slate-700 hover:text-rose-300"
            aria-label={HIDE_ACTION_LABEL}
            title={`${HIDE_ACTION_LABEL} — removes it from your inbox only`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          {message.sender_type === 'customer' && (
            <button
              type="button"
              onClick={onReport}
              className="flex h-5 w-5 items-center justify-center rounded-full text-slate-300 hover:bg-slate-700 hover:text-rose-300"
              aria-label="Report message"
              title="Report message to ConvoReal"
            >
              <Flag className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
