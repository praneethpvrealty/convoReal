'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Loader2, CalendarDays } from 'lucide-react';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import { SearchableContactMultiSelect } from '@/components/ui/searchable-contact-multi-select';
import { SearchablePropertySelect } from '@/components/ui/searchable-property-select';
import {
  linkPropertyParticipants,
  linkedPropertyForContacts,
} from '@/lib/calendar/auto-link';
import {
  matchesPropertyTag,
  propertyArea,
  stripPropertyTag,
  titleForLinkedProperty,
  trailingPropertyTag,
} from '@/lib/calendar/property-hashtag';
import {
  DEFAULT_EVENT_TYPE,
  EVENT_TYPE_LABELS,
  type EventTypeValue,
} from '@/lib/calendar/event-type-defaults';
import {
  PAST_START_CONFIRM,
  eventTimesError,
  movedEventEnd,
  startsInPast,
} from '@/lib/calendar/event-timing';

interface SimpleContact {
  id: string;
  name: string;
  phone: string;
  last_inquired_property_id?: string | null;
  name_tag?: string | null;
  classification?: string | null;
}

interface SimpleProperty {
  id: string;
  title: string;
  property_code?: string | null;
  location?: string | null;
  sublocality?: string | null;
  city?: string | null;
  status?: string | null;
  owner_contact_id?: string | null;
  tags?: string[] | null;
  price?: number | null;
  type?: string | null;
  bedrooms?: number | null;
  area_sqft?: number | null;
  area_unit?: string | null;
  images?: string[] | null;
}

interface ScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contactId?: string | null;
  propertyId?: string | null;
  initialTitle?: string;
  eventType?: EventTypeValue;
  onSuccess?: () => void;
}

const pad = (n: number) => String(n).padStart(2, '0');

function formatDateTime(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function announceParticipants(enquirer: string | null, owner: string | null) {
  if (enquirer) {
    toast.info(`Added ${enquirer} — they inquired about this property`, {
      id: `appointment-enquirer-${enquirer}`,
    });
  }
  if (owner) {
    toast.info(
      `Added ${owner} as the property's owner — remove them if they shouldn't get reminders`,
      { id: `appointment-owner-${owner}` }
    );
  }
}

export function ScheduleDialog({
  open,
  onOpenChange,
  contactId,
  propertyId,
  initialTitle,
  eventType,
  onSuccess,
}: ScheduleDialogProps) {
  const supabase = createClient();
  const { user, accountId } = useAuth();

  const [loading, setLoading] = useState(false);
  const [contacts, setContacts] = useState<SimpleContact[]>([]);
  const [properties, setProperties] = useState<SimpleProperty[]>([]);

  // Form fields
  const [title, setTitle] = useState('');
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [location, setLocation] = useState('');
  const [filledPrefillFor, setFilledPrefillFor] = useState<string | null>(null);
  const [prefillAdded, setPrefillAdded] = useState<{
    enquirer: string | null;
    owner: string | null;
  } | null>(null);
  const [notes, setNotes] = useState('');
  const [agenda, setAgenda] = useState('');
  const [remindMe, setRemindMe] = useState(true);

  // Fetch contacts and properties
  const loadOptions = useCallback(async () => {
    if (!accountId) return;
    try {
      const [contactsRes, propertiesRes] = await Promise.all([
        supabase
          .from('contacts')
          .select(
            'id, name, phone, last_inquired_property_id, name_tag, classification'
          )
          .eq('account_id', accountId)
          .eq('status', 'active')
          .order('name'),
        supabase
          .from('properties')
          .select(
            'id, title, property_code, location, sublocality, city, status, owner_contact_id, tags, price, type, bedrooms, area_sqft, area_unit, images'
          )
          .eq('account_id', accountId)
          .order('title'),
      ]);

      if (contactsRes.data) setContacts(contactsRes.data);
      if (propertiesRes.data) setProperties(propertiesRes.data);
    } catch (err) {
      console.error('Failed to load options for schedule dialog:', err);
    }
  }, [accountId, supabase]);

  useEffect(() => {
    if (open && accountId) {
      loadOptions();

      // Reset form states
      setTitle(initialTitle ?? '');
      setSelectedContactIds(contactId ? [contactId] : []);
      setSelectedPropertyId(propertyId || '');
      setFilledPrefillFor(null);
      setLocation('');
      setNotes('');
      setAgenda('');
      setRemindMe(true);

      // Setup default times (e.g. today starting in 1 hour, duration 1 hour)
      const now = new Date();
      now.setMinutes(0, 0, 0);
      const start = new Date(now.getTime() + 60 * 60 * 1000); // +1 hour
      const end = new Date(start.getTime() + 60 * 60 * 1000); // +1 hour duration

      setStartTime(formatDateTime(start));
      setEndTime(formatDateTime(end));
    }
  }, [open, accountId, contactId, propertyId, initialTitle, loadOptions]);

  // Keep selection updated if contactId prop changes
  useEffect(() => {
    if (contactId) {
      setSelectedContactIds((prev) =>
        prev.includes(contactId) ? prev : [contactId, ...prev]
      );
    }
  }, [contactId]);

  // Keep selectedPropertyId updated if propertyId prop changes
  useEffect(() => {
    if (propertyId) {
      setSelectedPropertyId(propertyId);
    }
  }, [propertyId]);

  // Bidirectional auto-link: picking a contact fills the property they
  // inquired about; picking a property pulls in the contact linked to it.
  const fillFromProperty = (property: SimpleProperty) => {
    setTitle((current) =>
      titleForLinkedProperty(
        current,
        EVENT_TYPE_LABELS[DEFAULT_EVENT_TYPE],
        property.title
      )
    );
    setLocation((current) => current || propertyArea(property));
  };

  const participantsWithProperty = (
    property: SimpleProperty,
    current: string[]
  ): string[] => {
    const { ids, enquirer, owner } = linkPropertyParticipants(
      current,
      property,
      contacts
    );
    announceParticipants(
      enquirer ? enquirer.name || 'the enquirer' : null,
      owner ? owner.name || 'the owner' : null
    );
    return ids;
  };

  const handleContactsChange = (ids: string[]) => {
    if (!selectedPropertyId) {
      const hit = linkedPropertyForContacts(ids, contacts, properties);
      if (hit) {
        setSelectedPropertyId(hit.property.id);
        fillFromProperty(hit.property);
        toast.info(
          `Linked property "${hit.property.title}" from ${hit.contact.name}'s inquiry`
        );
        setSelectedContactIds(participantsWithProperty(hit.property, ids));
        return;
      }
    }
    setSelectedContactIds(ids);
  };

  const handlePropertyChange = (val: string | null) => {
    setSelectedPropertyId(val || '');
    const picked = val ? properties.find((p) => p.id === val) : undefined;
    if (!picked) return;
    fillFromProperty(picked);
    setSelectedContactIds(participantsWithProperty(picked, selectedContactIds));
  };

  if (!open && filledPrefillFor) setFilledPrefillFor(null);
  if (open && propertyId && filledPrefillFor !== propertyId) {
    const prefilled = properties.find((p) => p.id === propertyId);
    if (prefilled) {
      setFilledPrefillFor(propertyId);
      fillFromProperty(prefilled);
      const linked = linkPropertyParticipants(
        selectedContactIds,
        prefilled,
        contacts
      );
      setSelectedContactIds(linked.ids);
      if (linked.enquirer || linked.owner) {
        setPrefillAdded({
          enquirer: linked.enquirer
            ? linked.enquirer.name || 'the enquirer'
            : null,
          owner: linked.owner ? linked.owner.name || 'the owner' : null,
        });
      }
    }
  }

  useEffect(() => {
    if (!prefillAdded) return;
    announceParticipants(prefillAdded.enquirer, prefillAdded.owner);
    setPrefillAdded(null);
  }, [prefillAdded]);

  const linkableProperties = properties.filter(
    (p) => p.status !== 'Archived' || p.id === selectedPropertyId
  );

  const propertyTag =
    propertyId || selectedPropertyId ? null : trailingPropertyTag(title);
  const tagMatches =
    propertyTag === null
      ? []
      : linkableProperties
          .filter((p) => matchesPropertyTag(p, propertyTag))
          .slice(0, 5);

  const linkTaggedProperty = (property: SimpleProperty) => {
    setTitle((current) => stripPropertyTag(current));
    handlePropertyChange(property.id);
  };

  const changeStart = (value: string) => {
    const nextStart = new Date(value);
    if (startTime && Number.isFinite(nextStart.getTime())) {
      setEndTime(formatDateTime(movedEventEnd(startTime, endTime, nextStart)));
    }
    setStartTime(value);
  };

  const timesError =
    startTime && endTime
      ? eventTimesError(new Date(startTime), new Date(endTime))
      : null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (!title.trim()) {
      toast.error('Please enter a schedule title / type');
      return;
    }
    if (!startTime || !endTime) {
      toast.error('Start and End times are required');
      return;
    }
    if (timesError) {
      toast.error(timesError);
      return;
    }
    if (
      startsInPast(new Date(startTime)) &&
      !window.confirm(
        `${PAST_START_CONFIRM.title}\n\n${PAST_START_CONFIRM.message}`
      )
    ) {
      return;
    }

    setLoading(true);

    try {
      if (!user || !accountId) {
        throw new Error('Not authenticated or account not loaded');
      }

      const { error } = await supabase.from('appointments').insert({
        account_id: accountId,
        user_id: user.id,
        title: title.trim(),
        description: notes.trim() || null,
        start_time: new Date(startTime).toISOString(),
        end_time: new Date(endTime).toISOString(),
        location: location.trim() || null,
        agenda: agenda.trim() || null,
        status: 'scheduled',
        contact_id: selectedContactIds[0] || null,
        contact_ids: selectedContactIds,
        property_id: selectedPropertyId || null,
        remind_creator: remindMe,
        ...(eventType ? { event_type: eventType } : {}),
      });

      if (error) throw error;

      toast.success('Schedule added successfully');
      onOpenChange(false);
      if (onSuccess) onSuccess();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to save schedule';
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="my-auto max-h-[calc(100vh-2rem)] overflow-y-auto border-slate-700 bg-slate-900 p-6 text-slate-200 shadow-2xl sm:max-w-lg">
        <DialogHeader className="border-b border-slate-800 pb-3">
          <DialogTitle className="flex items-center gap-2 text-white">
            <CalendarDays className="text-primary h-5 w-5" />
            Schedule Appointment
          </DialogTitle>
          <DialogDescription className="text-slate-400">
            Schedule a call, site visit, or meeting with this client.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4 py-3">
          <div className="space-y-1.5">
            <Label htmlFor="title" className="text-xs text-slate-400">
              Title / Activity *
            </Label>
            <Input
              id="title"
              required
              placeholder="e.g. Site Visit - JP Nagar · type # to tag a property"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="h-9 border-slate-700 bg-slate-800 text-sm text-white"
            />
            {tagMatches.length > 0 ? (
              <div className="overflow-hidden rounded-md border border-slate-700 bg-slate-800">
                {tagMatches.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => linkTaggedProperty(p)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-700"
                  >
                    <span className="truncate">{p.title}</span>
                    {p.property_code ? (
                      <span className="shrink-0 text-slate-500">
                        {p.property_code}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-400">
                Link Contacts (buyer, agent…)
              </Label>
              <SearchableContactMultiSelect
                previewable
                contacts={contacts}
                value={selectedContactIds}
                onChange={handleContactsChange}
                placeholder="Search contacts..."
              />
              <p className="text-[10px] font-medium text-slate-500">
                Reminders go to every linked contact — the morning of the day
                &amp; 1 hour before, or the evening before if it starts too
                early.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-slate-400">
                Link Property Listing
              </Label>
              <SearchablePropertySelect
                properties={linkableProperties}
                value={selectedPropertyId || null}
                onChange={handlePropertyChange}
                placeholder="Search by title or ID..."
                disabled={!!propertyId}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="startTime" className="text-xs text-slate-400">
                Start Time *
              </Label>
              <DateTimePicker
                id="startTime"
                value={startTime}
                onChange={changeStart}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="endTime" className="text-xs text-slate-400">
                End Time *
              </Label>
              <DateTimePicker
                id="endTime"
                value={endTime}
                onChange={(val) => setEndTime(val)}
              />
            </div>
            {timesError && (
              <p
                role="alert"
                className="col-span-2 text-xs font-medium text-red-400"
              >
                {timesError}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="location" className="text-xs text-slate-400">
              Location / Meeting Link
            </Label>
            <Input
              id="location"
              placeholder="e.g. JP Nagar 5th Phase, or Google Meet URL"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="h-9 border-slate-700 bg-slate-800 text-sm text-white"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="agenda" className="text-xs text-slate-400">
              Agenda — sent in the pre-event reminder
            </Label>
            <Textarea
              id="agenda"
              placeholder="Points to discuss, decisions needed..."
              value={agenda}
              onChange={(e) => setAgenda(e.target.value)}
              rows={2}
              className="resize-y border-slate-700 bg-slate-800 text-sm text-white"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="notes" className="text-xs text-slate-400">
              Notes / Description
            </Label>
            <Textarea
              id="notes"
              placeholder="Additional details regarding this task..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              className="resize-y border-slate-700 bg-slate-800 text-sm text-white"
            />
          </div>

          <div className="flex items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2.5">
            <div className="space-y-0.5">
              <Label htmlFor="remind-me" className="text-xs text-slate-300">
                Remind me
              </Label>
              <p className="text-[10px] text-slate-500">
                WhatsApp brief before the event and a line in your morning
                digest, as well as the person it is assigned to.
              </p>
            </div>
            <Switch
              id="remind-me"
              checked={remindMe}
              onCheckedChange={setRemindMe}
            />
          </div>

          <DialogFooter className="mt-2 border-t border-slate-800 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="h-9 border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={loading || Boolean(timesError)}
              className="bg-primary hover:bg-primary/90 text-primary-foreground h-9"
            >
              {loading && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              {loading ? 'Saving…' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
