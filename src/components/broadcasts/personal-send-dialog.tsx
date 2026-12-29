'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Loader2, MessageCircle } from 'lucide-react';
import { LiveFollowUp } from '@/components/copilot/live-follow-up';
import { LivePeopleGroup } from '@/components/copilot/live-people-group';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { LoadError } from '@/components/ui/load-error';
import { Textarea } from '@/components/ui/textarea';
import { BROADCAST_MESSAGE_MAX } from '@/lib/broadcasts/carrier-template';
import {
  PERSONAL_SEND_LABEL,
  PERSONAL_SEND_WRITE,
  personalSendLinkLabel,
} from '@/lib/broadcasts/personal-follow-up';
import {
  LIVE_FOLLOW_UP_NOBODY,
  LIVE_FOLLOW_UP_START,
  settledFollowUp,
} from '@/lib/copilot/live/follow-up';
import type { LiveResult } from '@/lib/copilot/live/protocol';
import {
  liveTickedPeople,
  markLivePersonSent,
  tickLiveGroup,
  tickLivePerson,
} from '@/lib/copilot/live/ticks';

interface PersonalSendDialogProps {
  broadcastId: string;
  onSent: () => void;
  onClose: () => void;
}

/**
 * The people a broadcast did not reach, messaged one chat at a time from the
 * member's own WhatsApp. Mobile parity: PersonalSendSheet.
 */
export function PersonalSendDialog({
  broadcastId,
  onSent,
  onClose,
}: PersonalSendDialogProps) {
  const router = useRouter();
  const [edited, setEdited] = useState<LiveResult | null>(null);
  const [written, setWritten] = useState('');
  const [withLink, setWithLink] = useState(true);
  const [stepping, setStepping] = useState(false);

  const listQuery = useQuery({
    queryKey: ['broadcast-personal', broadcastId],
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/broadcasts/${broadcastId}/personal`, {
        signal,
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: LiveResult;
        error?: string;
      };
      if (!res.ok || !body.data) {
        throw new Error(body.error || 'Could not load the people');
      }
      return body.data;
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: 1,
  });

  const result = edited ?? listQuery.data;
  const edit = (change: (shown: LiveResult) => LiveResult) =>
    setEdited((kept) => {
      const shown = kept ?? listQuery.data;
      return shown ? change(shown) : null;
    });
  const followUp = result?.followUp;
  const settled = followUp
    ? settledFollowUp(followUp, { written, withLink })
    : null;
  const ticked = result ? liveTickedPeople(result).length : 0;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[85vh] flex-col border-slate-700 bg-slate-900 text-slate-200 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-white">
            {result?.title ?? PERSONAL_SEND_LABEL}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-400">
            {result?.summary ??
              result?.text ??
              'Finding who this broadcast did not reach.'}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto">
              {followUp && !followUp.message && !stepping && (
                <label className="block space-y-1.5 text-xs text-slate-300">
                  {PERSONAL_SEND_WRITE}
                  <Textarea
                    value={written}
                    maxLength={BROADCAST_MESSAGE_MAX}
                    onChange={(e) => setWritten(e.target.value)}
                    className="border-slate-700 bg-slate-950 text-white"
                  />
                </label>
              )}
              {followUp?.listing && !stepping && (
                <label className="flex items-start gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={withLink}
                    onChange={(e) => setWithLink(e.target.checked)}
                    className="accent-primary h-4 w-4 shrink-0"
                  />
                  {personalSendLinkLabel(followUp.listing.title)}
                </label>
              )}
              {result.groups.map((group, index) => (
                <div key={group.heading ?? index}>
                  <LivePeopleGroup
                    group={group}
                    busy={stepping}
                    onTick={(id) => edit((shown) => tickLivePerson(shown, id))}
                    onTickAll={(on) =>
                      edit((shown) => tickLiveGroup(shown, index, on))
                    }
                    onOpen={(href) => router.push(href)}
                  />
                </div>
              ))}
              {result.notes.map((note) => (
                <p key={note} className="text-xs text-slate-400">
                  {note}
                </p>
              ))}
            </div>
            {stepping && settled ? (
              <LiveFollowUp
                result={result}
                followUp={settled}
                onSent={(contactId) => {
                  edit((shown) => markLivePersonSent(shown, contactId));
                  onSent();
                }}
                onClose={() => setStepping(false)}
              />
            ) : followUp ? (
              <Button
                disabled={!settled || ticked === 0}
                onClick={() => setStepping(true)}
                className="bg-primary text-primary-foreground hover:bg-primary/90 w-full"
              >
                <MessageCircle className="h-4 w-4" />
                {ticked ? LIVE_FOLLOW_UP_START : LIVE_FOLLOW_UP_NOBODY}
              </Button>
            ) : null}
          </>
        ) : listQuery.isError ? (
          <LoadError
            what="the people"
            onRetry={() => void listQuery.refetch()}
            retrying={listQuery.isFetching}
          />
        ) : (
          <div className="flex justify-center py-10">
            <Loader2 className="text-primary h-5 w-5 animate-spin" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
