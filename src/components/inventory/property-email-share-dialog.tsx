'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';
import type { Property, Contact } from '@/types';
import { ClearInputButton } from '@/components/ui/clear-input-button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { QuickAddContact } from '@/components/contacts/quick-add-contact';
import { NameTagBadge } from '@/components/contacts/name-tag-badge';
import {
  Loader2,
  Mail,
  X,
  Copy,
  Check,
  ExternalLink,
  Paperclip,
  Search,
  ImageIcon,
  Sparkles,
} from 'lucide-react';
import { buildPropertyShareEmailContent } from '@/lib/email/property-share-email';
import {
  SHARE_UNRECORDED_NOTICE,
  recordPropertyShares,
} from '@/lib/inventory/share-log';
import { AI_FEATURE_COSTS } from '@/lib/credits/types';

interface PropertyEmailShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  property: Property | null;
}

interface EmailRecipient {
  id: string; // contact id, or `manual:<email>` for typed-in addresses
  name: string;
  email: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function firstName(name: string): string {
  return (name || '').trim().split(/\s+/)[0] || name;
}

function hasDocumentUrl(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as { url?: string };
    return !!parsed.url?.trim();
  } catch {
    return false;
  }
}

export function PropertyEmailShareDialog({
  open,
  onOpenChange,
  property,
}: PropertyEmailShareDialogProps) {
  const supabase = createClient();
  const { accountId, profile, user } = useAuth();

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [recipients, setRecipients] = useState<EmailRecipient[]>([]);
  const [manualEmailInput, setManualEmailInput] = useState('');

  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [bodyDirty, setBodyDirty] = useState(false);
  const [copied, setCopied] = useState(false);
  const [drafting, setDrafting] = useState(false);
  /** Set once the draft has been handed to Gmail or the mail app. The
   *  send happens in that client, so the agent is the only one who can
   *  tell us it went out. */
  const [handedOff, setHandedOff] = useState(false);
  const [logging, setLogging] = useState(false);

  const documentCount = useMemo(
    () => (property?.documents || []).filter(hasDocumentUrl).length,
    [property?.documents]
  );
  const imageCount = useMemo(
    () => (property?.images || []).filter(Boolean).length,
    [property?.images]
  );

  const fetchContacts = useCallback(async () => {
    if (!accountId) return;
    setLoadingContacts(true);
    try {
      const { data, error } = await supabase
        .from('contacts')
        .select('id, name, email, phone, classification, name_tag')
        .eq('account_id', accountId)
        .eq('status', 'active')
        .not('email', 'is', null)
        .order('name');
      if (error) throw error;
      setContacts(
        (data || []).filter(
          (c) => c.email && EMAIL_PATTERN.test(c.email)
        ) as Contact[]
      );
    } catch {
      toast.error('Could not load contacts');
    } finally {
      setLoadingContacts(false);
    }
  }, [supabase, accountId]);

  // Reset + regenerate the draft each time the dialog opens for a property.
  useEffect(() => {
    if (!open || !property) return;
    setRecipients([]);
    setManualEmailInput('');
    setContactSearch('');
    setBodyDirty(false);
    setCopied(false);
    setDrafting(false);
    setHandedOff(false);
    setLogging(false);
    fetchContacts();
    const { subject: s, body: b } = buildPropertyShareEmailContent(property, {
      agentName: profile?.full_name || null,
      agentPhone: profile?.phone || null,
      showcaseBaseUrl:
        typeof window !== 'undefined' ? window.location.origin : null,
    });
    setSubject(s);
    setBody(b);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, property?.id]);

  // Regenerate the greeting when recipients change, as long as the agent
  // hasn't started hand-editing the body (don't clobber their edits).
  useEffect(() => {
    if (!open || !property || bodyDirty) return;
    const { body: b } = buildPropertyShareEmailContent(property, {
      recipientNames: recipients.map((r) => firstName(r.name)),
      agentName: profile?.full_name || null,
      agentPhone: profile?.phone || null,
      showcaseBaseUrl:
        typeof window !== 'undefined' ? window.location.origin : null,
    });
    setBody(b);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipients]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    const pool = q
      ? contacts.filter(
          (c) =>
            c.name?.toLowerCase().includes(q) ||
            c.email?.toLowerCase().includes(q)
        )
      : contacts;
    return pool.filter((c) => !recipients.some((r) => r.id === c.id));
  }, [contacts, contactSearch, recipients]);

  function addContactRecipient(contact: Contact) {
    if (!contact.email) return;
    setRecipients((prev) => [
      ...prev,
      {
        id: contact.id,
        name: contact.name || contact.email!,
        email: contact.email!,
      },
    ]);
    setContactSearch('');
  }

  function addManualEmail() {
    const email = manualEmailInput.trim();
    if (!email) return;
    if (!EMAIL_PATTERN.test(email)) {
      toast.error('Enter a valid email address');
      return;
    }
    if (recipients.some((r) => r.email.toLowerCase() === email.toLowerCase())) {
      toast.error('That address is already added');
      return;
    }
    setRecipients((prev) => [
      ...prev,
      { id: `manual:${email}`, name: email.split('@')[0], email },
    ]);
    setManualEmailInput('');
  }

  function removeRecipient(id: string) {
    setRecipients((prev) => prev.filter((r) => r.id !== id));
  }

  const toList = recipients.map((r) => r.email);

  function openInGmail() {
    if (toList.length === 0) {
      toast.error('Add at least one recipient first');
      return;
    }
    const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(toList.join(','))}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    setHandedOff(true);
  }

  function openInMailApp() {
    if (toList.length === 0) {
      toast.error('Add at least one recipient first');
      return;
    }
    window.location.href = `mailto:${encodeURIComponent(toList.join(','))}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    setHandedOff(true);
  }

  /** Recipients picked from the contact book. A typed-in address has no
   *  contact row to hang a share on, so it stays out of the ledger. */
  const contactRecipients = useMemo(
    () =>
      recipients
        .filter((r) => !r.id.startsWith('manual:'))
        .map((r) => ({
          contactId: r.id,
          classification:
            contacts.find((c) => c.id === r.id)?.classification ?? null,
        })),
    [recipients, contacts]
  );

  async function confirmSent() {
    if (!property || !accountId) return;
    if (contactRecipients.length === 0) {
      toast.success(
        'Noted. Typed-in addresses aren’t contacts, so there’s nothing to log.'
      );
      onOpenChange(false);
      return;
    }
    setLogging(true);
    // recordPropertyShares captures the journey item too — see its
    // header for why the two are one call.
    const { created, error } = await recordPropertyShares({
      accountId,
      propertyId: property.id,
      userId: user?.id,
      recipients: contactRecipients,
      channel: 'email',
    });
    setLogging(false);
    if (error) {
      toast.warning(SHARE_UNRECORDED_NOTICE);
      return;
    }
    toast.success(
      created > 0
        ? `Logged as shared with ${created} contact${created === 1 ? '' : 's'}`
        : 'Already logged as shared with these contacts'
    );
    onOpenChange(false);
  }

  async function draftWithAi() {
    if (!property || drafting) return;
    setDrafting(true);
    try {
      const res = await fetch('/api/ai/share-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          property_id: property.id,
          recipient_names: recipients.map((r) => firstName(r.name)),
          agent_name: profile?.full_name || undefined,
          agent_phone: profile?.phone || undefined,
          showcase_base_url: window.location.origin,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 402) {
        toast.error('Not enough credits to draft with AI.');
        return;
      }
      if (!res.ok || !data.draft) {
        toast.error(
          data.error || 'Could not draft the email. Please try again.'
        );
        return;
      }
      setSubject(data.draft.subject);
      setBody(data.draft.body);
      // Treat the AI draft like a hand edit so recipient changes don't
      // regenerate the deterministic template over it.
      setBodyDirty(true);
      toast.success('Draft rewritten by AI');
    } catch {
      toast.error('Could not draft the email. Please try again.');
    } finally {
      setDrafting(false);
    }
  }

  async function copyBody() {
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      toast.success('Email body copied');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Could not copy to clipboard');
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-x-hidden overflow-y-auto border-slate-800 bg-slate-900 text-white sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="text-primary size-5" /> Share via Email
          </DialogTitle>
          <DialogDescription className="text-slate-400">
            Prefills a draft from this listing&apos;s details. Review, then open
            it in Gmail or your mail app to send.
          </DialogDescription>
        </DialogHeader>

        {!property ? (
          <div className="flex justify-center py-10">
            <Loader2 className="size-6 animate-spin text-slate-500" />
          </div>
        ) : (
          <div className="space-y-5">
            {/* Recipients */}
            <div className="space-y-2">
              <Label className="text-slate-300">To</Label>
              {recipients.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {recipients.map((r) => (
                    <Badge
                      key={r.id}
                      className="max-w-full gap-1.5 border border-slate-700 bg-slate-800 py-1 pr-1 font-medium text-slate-200"
                    >
                      <span className="truncate">{r.name}</span>{' '}
                      <span className="truncate text-slate-500">
                        ({r.email})
                      </span>
                      <button
                        type="button"
                        onClick={() => removeRecipient(r.id)}
                        className="ml-1 rounded-full p-0.5 hover:bg-slate-700"
                      >
                        <X className="size-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}

              <div className="relative">
                <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-slate-500" />
                <Input
                  clearable={false}
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  placeholder="Search contacts by name or email..."
                  className="h-9 border-slate-700 bg-slate-800 pr-9 pl-8 text-white placeholder:text-slate-500"
                />
                <ClearInputButton
                  value={contactSearch}
                  onClear={() => setContactSearch('')}
                />
              </div>
              {contactSearch.trim() && (
                <div className="max-h-40 divide-y divide-slate-800 overflow-y-auto rounded-md border border-slate-800">
                  {loadingContacts ? (
                    <div className="flex items-center gap-2 p-3 text-xs text-slate-500">
                      <Loader2 className="size-3.5 animate-spin" /> Loading
                      contacts...
                    </div>
                  ) : filteredContacts.length === 0 ? (
                    <div className="p-3 text-xs text-slate-500">
                      No matching contacts with an email on file.
                    </div>
                  ) : (
                    filteredContacts.slice(0, 8).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => addContactRecipient(c)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-slate-800"
                      >
                        <span className="flex items-center gap-1.5 truncate font-medium text-slate-200">
                          {c.name}
                          <NameTagBadge tag={c.name_tag} />
                        </span>
                        <span className="truncate text-slate-500">
                          {c.email}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}

              <QuickAddContact
                withEmail
                query={contactSearch}
                onCreated={(contact) => {
                  const email = contact.email;
                  if (!email) {
                    toast.info(
                      `${contact.name} has no email on file — add one to email them`
                    );
                    return;
                  }
                  setRecipients((prev) =>
                    prev.some((r) => r.id === contact.id)
                      ? prev
                      : [
                          ...prev,
                          {
                            id: contact.id,
                            name: contact.name || email,
                            email,
                          },
                        ]
                  );
                  setContactSearch('');
                }}
              />

              <div className="flex gap-2">
                <Input
                  value={manualEmailInput}
                  onChange={(e) => setManualEmailInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addManualEmail();
                    }
                  }}
                  placeholder="Or type any other email address..."
                  className="h-9 border-slate-700 bg-slate-800 text-white placeholder:text-slate-500"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addManualEmail}
                  className="h-9 border-slate-700"
                >
                  Add
                </Button>
              </div>
            </div>

            {/* Subject */}
            <div className="space-y-1.5">
              <Label htmlFor="email-share-subject" className="text-slate-300">
                Subject
              </Label>
              <Input
                id="email-share-subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="border-slate-700 bg-slate-800 text-white"
              />
            </div>

            {/* Body */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <Label htmlFor="email-share-body" className="text-slate-300">
                  Body
                </Label>
                <button
                  type="button"
                  onClick={draftWithAi}
                  disabled={drafting}
                  className="text-primary hover:text-primary/80 flex shrink-0 items-center gap-1.5 text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {drafting ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin" />
                  ) : (
                    <Sparkles className="size-3.5 shrink-0" />
                  )}
                  <span className="whitespace-nowrap">
                    {drafting ? 'Drafting...' : 'Draft with AI'}
                  </span>
                  <span className="rounded border border-slate-800 px-1 py-0.5 font-mono text-[10px] whitespace-nowrap text-slate-500">
                    {AI_FEATURE_COSTS.share_email} cr
                  </span>
                </button>
              </div>
              <Textarea
                id="email-share-body"
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                  setBodyDirty(true);
                }}
                rows={14}
                // field-sizing-fixed: the base Textarea's field-sizing-content
                // sizes intrinsic width to the longest unbroken line — a long
                // storage URL blows the dialog past the viewport on mobile.
                className="field-sizing-fixed min-h-72 w-full border-slate-700 bg-slate-800 font-mono text-xs leading-relaxed [overflow-wrap:anywhere] text-white"
              />
            </div>

            {/* Photo/document links info — this draft can't carry real file
                attachments, so photos and documents are inlined as clickable
                links in the body instead. */}
            {imageCount > 0 && (
              <div className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/30 p-3 text-xs text-slate-400">
                <ImageIcon className="mt-0.5 size-3.5 shrink-0" />
                <div className="min-w-0 break-words">
                  {`${imageCount} photo${imageCount === 1 ? '' : 's'} linked in the body above — the recipient can click through to view ${imageCount === 1 ? 'it' : 'them'}.`}
                </div>
              </div>
            )}
            {documentCount > 0 && (
              <div className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/30 p-3 text-xs text-slate-400">
                <Paperclip className="mt-0.5 size-3.5 shrink-0" />
                <div className="min-w-0 break-words">
                  {`${documentCount} document${documentCount === 1 ? '' : 's'} linked in the body above — the recipient can click through to view ${documentCount === 1 ? 'it' : 'them'}.`}
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-wrap gap-2 border-t border-slate-800 pt-2">
              <Button
                type="button"
                onClick={openInGmail}
                className="bg-primary hover:bg-primary/90 text-primary-foreground gap-1.5"
              >
                <ExternalLink className="size-4" /> Open in Gmail
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={openInMailApp}
                className="gap-1.5 border-slate-700 hover:bg-slate-800"
              >
                <Mail className="size-4" /> Open in Mail App
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={copyBody}
                className="gap-1.5 border-slate-700 hover:bg-slate-800"
              >
                {copied ? (
                  <Check className="size-4 text-emerald-400" />
                ) : (
                  <Copy className="size-4" />
                )}
                {copied ? 'Copied' : 'Copy Body'}
              </Button>
            </div>

            {/* The mail leaves from the agent's own client, so the app
                never sees the send. Ask rather than assume — a share
                logged on the handoff alone would count drafts the agent
                closed without sending. */}
            {handedOff && (
              <div className="border-primary/30 bg-primary/5 flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white">
                    Did you send it?
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {contactRecipients.length > 0
                      ? `Confirming logs this listing as shared with ${contactRecipients.length} contact${contactRecipients.length === 1 ? '' : 's'} and adds it to their journey.`
                      : 'These are typed-in addresses, not contacts, so there is nothing to log against them.'}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setHandedOff(false)}
                    disabled={logging}
                    className="border-slate-700 hover:bg-slate-800"
                  >
                    Not yet
                  </Button>
                  <Button
                    type="button"
                    onClick={confirmSent}
                    disabled={logging}
                    className="bg-primary text-primary-foreground hover:bg-primary/90 gap-1.5"
                  >
                    {logging ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Check className="size-4" />
                    )}
                    Yes, sent
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
