'use client';

import { useState } from 'react';
import { MessageSquarePlus, Pencil, Trash2, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  MAX_FEEDBACK_TEXT,
  feedbackActionsFor,
  withFeedback,
  type FeedbackAction,
  type ReviewFeedback,
} from '@/lib/whatsapp/inbound/transcripts/review-feedback';

interface BubbleFeedbackProps {
  index: number;
  sender: string;
  text: string;
  feedback: ReviewFeedback[];
  busy: boolean;
  onSave: (feedback: ReviewFeedback[]) => Promise<boolean>;
}

const ACTIONS = {
  change: {
    icon: Pencil,
    button: 'Change',
    saved: 'Change to',
    prompt: 'What should the bot have said instead?',
  },
  remove: {
    icon: Trash2,
    button: 'Remove',
    saved: 'Remove',
    prompt: 'Why should this message go? (optional)',
  },
  add: {
    icon: MessageSquarePlus,
    button: 'Add after',
    saved: 'Add after this',
    prompt: 'What should the bot have said next?',
  },
} as const;

export function BubbleFeedback({
  index,
  sender,
  text,
  feedback,
  busy,
  onSave,
}: BubbleFeedbackProps) {
  const [editing, setEditing] = useState<FeedbackAction | null>(null);
  const [draft, setDraft] = useState('');
  const mine = feedback.filter((item) => item.message_index === index);

  const open = (action: FeedbackAction) => {
    const existing = mine.find((item) => item.action === action);
    setDraft(existing?.text ?? (action === 'change' ? text : ''));
    setEditing(action);
  };
  const save = async () => {
    if (!editing) return;
    const saved = await onSave(
      withFeedback(feedback, {
        action: editing,
        message_index: index,
        text: draft.trim(),
      })
    );
    if (saved) setEditing(null);
  };
  const incomplete =
    editing !== 'remove' &&
    (!draft.trim() || (editing === 'change' && draft.trim() === text.trim()));

  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-slate-700/60 pt-2 whitespace-normal">
      {mine.map((item) => (
        <div
          key={item.action}
          className="flex items-start gap-2 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-1.5 text-[11px] text-sky-100"
        >
          <div className="min-w-0 flex-1 whitespace-pre-wrap">
            <span className="font-semibold">{ACTIONS[item.action].saved}</span>
            {item.text && `: ${item.text}`}
          </div>
          <button
            type="button"
            aria-label={`Delete suggestion: ${ACTIONS[item.action].saved}, message ${index}`}
            disabled={busy}
            onClick={() => void onSave(feedback.filter((f) => f !== item))}
            className="text-sky-300 hover:text-white disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      {editing ? (
        <div className="flex flex-col gap-2">
          <Textarea
            autoFocus
            aria-label={ACTIONS[editing].prompt}
            placeholder={ACTIONS[editing].prompt}
            maxLength={MAX_FEEDBACK_TEXT}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="min-h-20 border-slate-700 bg-slate-950 text-xs"
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy || incomplete}
              onClick={() => void save()}
            >
              Save
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          {feedbackActionsFor(sender).map((action) => {
            const { icon: Icon, button } = ACTIONS[action];
            return (
              <button
                key={action}
                type="button"
                aria-label={`${button}, message ${index}`}
                disabled={busy}
                onClick={() => open(action)}
                className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white disabled:opacity-50"
              >
                <Icon className="h-3 w-3" /> {button}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
