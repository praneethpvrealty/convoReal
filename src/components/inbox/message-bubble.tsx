'use client';

import { useState, useEffect, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { clockTime } from '@/lib/format/list-time';
import { FormattedText } from '@/components/inbox/formatted-text';
import type { Message, MessageReaction } from '@/types';
import {
  Clock,
  Check,
  CheckCheck,
  XCircle,
  FileText,
  MapPin,
  LayoutTemplate,
  ImageOff,
  CornerDownLeft,
  ExternalLink,
  Phone,
  Copy,
} from 'lucide-react';
import { format } from 'date-fns';
import { ReplyQuote } from './reply-quote';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { MessageReactions } from './message-reactions';
import { VoiceNote } from './voice-note';
import {
  deliveryFailurePresentation,
  stripDeliveryFailure,
  type DeliveryFailurePresentation,
} from '@/lib/whatsapp/delivery-failure';
import type { TemplateBubbleButton } from '@/lib/conversations/template-bubble-buttons';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface MessageBubbleProps {
  message: Message;
  /** Pre-computed quote info for messages that reply to another. */
  reply?: { authorLabel: string; preview: string } | null;
  reactions?: MessageReaction[];
  currentUserId?: string;
  onToggleReaction?: (emoji: string) => void;
  /** The sent template's buttons, resolved by the thread from the
   *  account's template rows; a message row keeps only the name. */
  templateButtons?: TemplateBubbleButton[];
}

function StatusIcon({
  status,
  failure,
}: {
  status: Message['status'];
  failure: DeliveryFailurePresentation | null;
}) {
  switch (status) {
    case 'sending':
      return <Clock className="h-3 w-3 text-slate-400" />;
    case 'sent':
      return <Check className="h-3 w-3 text-slate-400" />;
    case 'delivered':
      return <CheckCheck className="h-3 w-3 text-slate-400" />;
    case 'read':
      return <CheckCheck className="h-3 w-3 text-blue-400" />;
    case 'failed':
      if (failure) {
        return (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger>
                <XCircle className="h-3 w-3 text-red-400" />
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-80">
                <p className="text-sm font-medium text-red-400">
                  {failure.title}
                </p>
                <p className="mt-1 text-xs text-slate-300">{failure.detail}</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        );
      }
      return <XCircle className="h-3 w-3 text-red-400" />;
    default:
      return null;
  }
}

function MediaUnavailable({
  label,
  reason,
}: {
  label: string;
  reason?: string;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-slate-700/40 px-3 py-2 text-xs text-slate-300">
      <ImageOff className="h-4 w-4 shrink-0 text-slate-500" />
      <div>
        <span>{label} unavailable</span>
        {reason && (
          <span className="block text-[10px] text-slate-500">{reason}</span>
        )}
      </div>
    </div>
  );
}

function MediaImage({ url, alt }: { url: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [viewerOpen, setViewerOpen] = useState(false);

  const loadImage = useCallback(async () => {
    if (!url) return;

    // Proxy URLs need auth fetch to create blob URL
    if (url.startsWith('/api/whatsapp/media/')) {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('Failed to load media');
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        setSrc(blobUrl);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    } else {
      setSrc(url);
      setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    loadImage();
    return () => {
      if (src?.startsWith('blob:')) {
        URL.revokeObjectURL(src);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadImage]);

  if (error) {
    return (
      <div className="flex h-40 w-60 flex-col items-center justify-center gap-1 rounded-lg bg-slate-700">
        <ImageOff className="h-8 w-8 text-slate-500" />
        <span className="px-2 text-center text-[10px] text-slate-500">
          Media unavailable - may have been deleted
        </span>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex h-40 w-60 items-center justify-center rounded-lg bg-slate-700">
        <div className="border-primary h-5 w-5 animate-spin rounded-full border-2 border-t-transparent" />
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setViewerOpen(true)}
        aria-label="View image"
        className="block cursor-zoom-in rounded-lg"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src ?? ''}
          alt={alt}
          className="max-h-64 max-w-60 rounded-lg object-cover"
          onError={() => setError(true)}
        />
      </button>
      <div
        className="contents"
        onContextMenu={(e) => e.stopPropagation()}
        onBlur={(e) => e.stopPropagation()}
      >
        <Dialog open={viewerOpen} onOpenChange={setViewerOpen}>
          <DialogContent className="max-h-[95vh] w-auto max-w-[95vw] bg-slate-950 p-2 sm:max-w-[95vw]">
            <DialogTitle className="sr-only">{alt}</DialogTitle>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src ?? ''}
              alt={alt}
              className="max-h-[90vh] max-w-[92vw] rounded-lg object-contain"
            />
          </DialogContent>
        </Dialog>
      </div>
    </>
  );
}

const TEMPLATE_BUTTON_ICONS = {
  url: ExternalLink,
  call: Phone,
  copy: Copy,
  reply: CornerDownLeft,
} as const;

function TemplateButtons({ buttons }: { buttons: TemplateBubbleButton[] }) {
  if (buttons.length === 0) return null;
  return (
    <ul
      aria-label="Template buttons"
      className="mt-2 flex flex-col gap-1 border-t border-white/15 pt-2"
    >
      {buttons.map((button, index) => {
        const Icon = TEMPLATE_BUTTON_ICONS[button.kind];
        return (
          <li
            key={`${button.kind}-${index}`}
            className="flex items-center justify-center gap-1.5 rounded-md bg-white/10 px-2 py-1 text-xs font-medium"
          >
            <Icon className="h-3 w-3 shrink-0 opacity-80" />
            <span className="truncate">{button.label}</span>
          </li>
        );
      })}
    </ul>
  );
}

function MessageContent({
  message,
  templateButtons = [],
}: {
  message: Message;
  templateButtons?: TemplateBubbleButton[];
}) {
  const displayText = stripDeliveryFailure(message.content_text);
  switch (message.content_type) {
    case 'text':
      return (
        <p className="text-sm break-words whitespace-pre-wrap">
          <FormattedText links text={displayText} />
        </p>
      );

    case 'image':
      return (
        <div>
          {message.media_url ? (
            <MediaImage url={message.media_url} alt="Shared image" />
          ) : (
            <MediaUnavailable label="Image" />
          )}
          {displayText && (
            <p className="mt-1 text-sm break-words whitespace-pre-wrap">
              <FormattedText links text={displayText} />
            </p>
          )}
        </div>
      );

    case 'video':
      return (
        <div>
          {message.media_url ? (
            <video
              src={message.media_url}
              controls
              className="max-h-64 max-w-60 rounded-lg"
            />
          ) : (
            <MediaUnavailable label="Video" />
          )}
          {displayText && (
            <p className="mt-1 text-sm break-words whitespace-pre-wrap">
              <FormattedText links text={displayText} />
            </p>
          )}
        </div>
      );

    case 'audio':
      return (
        <div>
          {message.media_url ? (
            <VoiceNote src={message.media_url} />
          ) : (
            <MediaUnavailable label="Audio" />
          )}
        </div>
      );

    case 'document':
      if (!message.media_url) {
        return <MediaUnavailable label={displayText || 'Document'} />;
      }
      return (
        <a
          href={message.media_url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 rounded-lg bg-slate-700/50 px-3 py-2 text-sm hover:bg-slate-700"
        >
          <FileText className="h-5 w-5 shrink-0 text-slate-400" />
          <span className="truncate">{displayText || 'Document'}</span>
        </a>
      );

    case 'template':
      return (
        <div>
          <span className="bg-primary/20 text-primary mb-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium">
            <LayoutTemplate className="h-3 w-3" />
            Template
          </span>
          {displayText && (
            <p className="mt-1 text-sm break-words whitespace-pre-wrap">
              <FormattedText links text={displayText} />
            </p>
          )}
          <TemplateButtons buttons={templateButtons} />
        </div>
      );

    case 'location':
      return (
        <div className="flex items-center gap-2 text-sm">
          <MapPin className="h-4 w-4 shrink-0 text-slate-400" />
          <span>{displayText || 'Location shared'}</span>
        </div>
      );

    case 'interactive': {
      // Customer tapped a reply button or list row on a message the bot
      // sent. We show the tapped option's title (already in content_text,
      // set by parseMessageContent in the webhook) with a small affordance
      // so agents reading the inbox can tell at a glance that this is a
      // tap rather than the customer typing the same words.
      return (
        <div className="flex flex-col gap-0.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-medium tracking-wide text-slate-400 uppercase">
            <CornerDownLeft className="h-3 w-3" />
            Button reply
          </span>
          <p className="text-sm break-words whitespace-pre-wrap">
            <FormattedText links text={displayText || '[Interactive reply]'} />
          </p>
        </div>
      );
    }

    default:
      return (
        <p className="text-sm break-words whitespace-pre-wrap">
          <FormattedText
            links
            text={displayText || '[Unsupported message type]'}
          />
        </p>
      );
  }
}

export function MessageBubble({
  message,
  reply,
  reactions,
  currentUserId,
  onToggleReaction,
  templateButtons,
}: MessageBubbleProps) {
  const isAgent =
    message.sender_type === 'agent' || message.sender_type === 'bot';
  const time = clockTime(message.created_at);
  const failure = deliveryFailurePresentation(message);

  // An internal note never reached WhatsApp. Rendering it as an
  // outgoing bubble would read as something the contact received.
  if (message.private) {
    return (
      <div className="flex justify-center">
        <div className="max-w-[85%] rounded-lg border border-dashed border-slate-700 bg-slate-900/60 px-3 py-1.5 text-center text-[11px] text-slate-400">
          {message.content_text}
          <span className="ml-1.5 text-[10px] text-slate-500">{time}</span>
        </div>
      </div>
    );
  }

  // Row alignment + width cap are owned by <MessageActions> so its hover
  // group matches the bubble's content area, not the full row.
  return (
    <div className={cn('flex flex-col', isAgent ? 'items-end' : 'items-start')}>
      <div
        className={cn(
          'relative rounded-2xl px-3 py-2',
          isAgent
            ? 'bg-primary text-primary-foreground rounded-br-md'
            : 'rounded-bl-md bg-slate-800 text-slate-100'
        )}
      >
        {reply && (
          <ReplyQuote authorLabel={reply.authorLabel} preview={reply.preview} />
        )}
        <MessageContent message={message} templateButtons={templateButtons} />
        <div
          className={cn(
            'mt-1 flex items-center gap-1',
            isAgent ? 'justify-end' : 'justify-start'
          )}
        >
          <span className="text-[10px] text-white/60">{time}</span>
          {isAgent && <StatusIcon status={message.status} failure={failure} />}
        </div>
      </div>
      {failure && (
        <div className="mt-1 max-w-sm rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-left text-[11px] text-amber-100">
          <p className="font-medium">{failure.title}</p>
          <p className="mt-0.5 text-amber-100/80">{failure.detail}</p>
          {failure.retryAt && !failure.canRetry && (
            <p className="mt-1 text-amber-200/70">
              Retry after {format(new Date(failure.retryAt), 'dd MMM, HH:mm')}
            </p>
          )}
        </div>
      )}
      {reactions && reactions.length > 0 && onToggleReaction && (
        <MessageReactions
          reactions={reactions}
          currentUserId={currentUserId}
          onToggle={onToggleReaction}
        />
      )}
    </div>
  );
}
