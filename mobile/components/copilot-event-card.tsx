import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { InlineDateTimePicker } from '@/components/datetime-field';
import { QuickAddContact } from '@/components/quick-add-contact';
import { TextField } from '@/components/ui';
import { useAuthStore } from '@/lib/auth-store';
import { editCopilotCommand, type CopilotActionProposal } from '@/lib/copilot';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { supabase } from '@/lib/supabase';
import { radius, spacing, useTheme } from '@/lib/theme';
import { useDebounced } from '@/lib/use-debounced';
import {
  EVENT_TIME_CHOICES,
  missingCardParts,
  type CopilotEventCard,
  type CopilotEventCardChanges,
  type CopilotEventCardPart,
} from '@shared/lib/copilot/commands';
import { ilikeAcross, ilikeTerm } from '@shared/lib/postgrest-search';

type EventAction = Extract<CopilotActionProposal, { fields: unknown }>;

const pad = (value: number) => String(value).padStart(2, '0');
const dateText = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const timeText = (date: Date) =>
  `${pad(date.getHours())}:${pad(date.getMinutes())}`;

/** The card's wall-clock text as a device Date, so the picker shows the
 *  same numbers as the card in any time zone. */
function pickerValue(date: string | null, time: string | null): Date {
  const now = new Date();
  const [year, month, day] = (date ?? dateText(now)).split('-').map(Number);
  const [hour, minute] = (time ?? '10:00').split(':').map(Number);
  return new Date(year, month - 1, day, hour, minute);
}

/** The rows of a calendar card. Each change is stored on the card straight
 *  away; the calendar itself is only written when the card is confirmed. */
export function CopilotEventCardFields({
  action,
  event,
  locked,
  onChange,
  onEditing,
}: {
  action: EventAction;
  event: CopilotEventCard;
  locked: boolean;
  onChange: (action: CopilotActionProposal) => void;
  /** True while a change is open or being stored, so the card waits. */
  onEditing: (editing: boolean) => void;
}) {
  const { colors, fonts: f } = useTheme();
  const [part, setPart] = useState<CopilotEventCardPart | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef(false);

  // Closing the Helper drops an open editor, so the card stops waiting.
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      onEditing(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = (next: CopilotEventCardPart | null) => {
    haptic.tap();
    setPart(next);
    setError(null);
    onEditing(next !== null);
  };

  const save = async (changes: CopilotEventCardChanges) => {
    if (saving) return;
    haptic.tap();
    setSaving(true);
    setError(null);
    onEditing(true);
    let stillOpen = part !== null;
    try {
      onChange(await editCopilotCommand(action, changes));
      setPart(null);
      stillOpen = false;
    } catch (err) {
      haptic.warn();
      setError(friendlyError(err instanceof Error ? err.message : String(err)));
    } finally {
      setSaving(false);
      onEditing(stillOpen && shown.current);
    }
  };

  const chip = (key: string, label: string, onPress: () => void) => (
    <Pressable
      key={key}
      disabled={saving}
      onPress={onPress}
      accessibilityRole="button"
      hitSlop={4}
      style={[
        styles.chip,
        { borderColor: colors.border, opacity: saving ? 0.5 : 1 },
      ]}
    >
      <Text
        style={{ fontSize: 13, color: colors.text, fontFamily: f.semibold }}
      >
        {label}
      </Text>
    </Pressable>
  );
  const ask = (text: string) => (
    <Text style={{ fontSize: 13, color: colors.text, fontFamily: f.bold }}>
      {text}
    </Text>
  );

  return (
    <View style={[styles.box, { backgroundColor: colors.background }]}>
      {action.fields.map(({ label, value, edit }) => (
        <Pressable
          key={label}
          disabled={!edit || locked || saving}
          onPress={() => edit && open(part === edit ? null : edit)}
          accessibilityRole={edit && !locked ? 'button' : undefined}
          accessibilityLabel={
            edit && !locked ? `Change ${label}: ${value}` : `${label}: ${value}`
          }
          accessibilityState={
            edit && !locked ? { expanded: part === edit } : undefined
          }
          hitSlop={3}
          style={styles.row}
        >
          <Text
            style={{
              width: 68,
              fontSize: 12,
              color: colors.textFaint,
              fontFamily: f.semibold,
            }}
          >
            {label}
          </Text>
          <Text
            style={{
              flex: 1,
              fontSize: 13,
              color: colors.text,
              fontFamily: f.medium,
            }}
          >
            {value}
          </Text>
          {edit && !locked ? (
            <Ionicons name="pencil" size={13} color={colors.textFaint} />
          ) : null}
        </Pressable>
      ))}

      {!locked && part === null && event.timeAssumed ? (
        <View style={styles.chips}>
          {ask('What time?')}
          {EVENT_TIME_CHOICES.map(({ time, label }) =>
            chip(time, label, () => void save({ time }))
          )}
          {chip('other', 'Other time', () => open('when'))}
        </View>
      ) : null}

      {!locked && part === null && event.unmatchedName ? (
        <View style={styles.chips}>
          {ask(
            event.suggestions.length
              ? 'Did you mean?'
              : `Who is ${event.unmatchedName}?`
          )}
          {event.suggestions.map(({ id, name, detail }) =>
            chip(
              id,
              detail ? `${name} · ${detail}` : name,
              () => void save({ contactId: id })
            )
          )}
          {chip('search', 'Search or add', () => open('person'))}
        </View>
      ) : null}

      {!locked && part === null ? (
        <View style={styles.chips}>
          {missingCardParts(action.fields).map(({ part: missing, label }) =>
            chip(missing, label, () => open(missing))
          )}
        </View>
      ) : null}

      {!locked && part === 'title' ? (
        <TextEditor
          label="What"
          initial={event.title}
          maxLength={160}
          saving={saving}
          onSave={(title) => void save({ title })}
          onClose={() => open(null)}
        />
      ) : null}
      {!locked && part === 'place' ? (
        <TextEditor
          label="Where"
          initial={event.location ?? ''}
          maxLength={120}
          optional
          saving={saving}
          onSave={(location) => void save({ location: location || null })}
          onClose={() => open(null)}
        />
      ) : null}
      {!locked && part === 'when' ? (
        <WhenEditor
          event={event}
          saving={saving}
          onSave={(changes) => void save(changes)}
          onClose={() => open(null)}
        />
      ) : null}
      {!locked && part === 'person' ? (
        <PersonEditor
          event={event}
          saving={saving}
          onPick={(contactId) => void save({ contactId })}
          onClose={() => open(null)}
        />
      ) : null}
      {error ? (
        <Text
          accessibilityRole="alert"
          style={{ fontSize: 13, color: colors.danger, fontFamily: f.medium }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function EditorButtons({
  saving,
  disabled = false,
  onSave,
  onClose,
  onRemove,
}: {
  saving: boolean;
  disabled?: boolean;
  onSave?: () => void;
  onClose: () => void;
  onRemove?: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const button = (
    label: string,
    color: string,
    off: boolean,
    run: () => void
  ) => (
    <Pressable
      disabled={off}
      onPress={run}
      accessibilityRole="button"
      hitSlop={8}
      style={{ opacity: off ? 0.5 : 1, paddingVertical: 6 }}
    >
      <Text style={{ fontSize: 14, color, fontFamily: f.bold }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.buttons}>
      {onSave
        ? button('Update card', colors.primary, saving || disabled, onSave)
        : null}
      {button('Back', colors.textMuted, saving, onClose)}
      {onRemove
        ? button('Remove person', colors.danger, saving, onRemove)
        : null}
      {saving ? (
        <ActivityIndicator size="small" color={colors.primary} />
      ) : null}
    </View>
  );
}

function TextEditor({
  label,
  initial,
  maxLength,
  optional = false,
  saving,
  onSave,
  onClose,
}: {
  label: string;
  initial: string;
  maxLength: number;
  optional?: boolean;
  saving: boolean;
  onSave: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  return (
    <View style={{ gap: spacing.sm }}>
      <TextField
        autoFocus
        label={label}
        maxLength={maxLength}
        value={text}
        onChangeText={setText}
      />
      <EditorButtons
        saving={saving}
        disabled={!optional && !text.trim()}
        onSave={() => onSave(text.trim())}
        onClose={onClose}
      />
    </View>
  );
}

function WhenEditor({
  event,
  saving,
  onSave,
  onClose,
}: {
  event: CopilotEventCard;
  saving: boolean;
  onSave: (changes: CopilotEventCardChanges) => void;
  onClose: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const [date, setDate] = useState(event.date);
  const [time, setTime] = useState(event.timeAssumed ? null : event.time);
  const [picker, setPicker] = useState<'date' | 'time' | null>(null);
  const value = pickerValue(date, time);
  const field = (mode: 'date' | 'time', label: string, shown: string) => (
    <Pressable
      disabled={saving}
      onPress={() => {
        haptic.tap();
        setPicker(picker === mode ? null : mode);
      }}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${shown}`}
      style={[
        styles.when,
        { borderColor: colors.border, backgroundColor: colors.surface },
      ]}
    >
      <Text style={{ fontSize: 14, color: colors.text, fontFamily: f.medium }}>
        {shown}
      </Text>
    </Pressable>
  );
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        {field(
          'date',
          'Date',
          date
            ? value.toLocaleDateString([], {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
              })
            : 'Pick a date'
        )}
        {field(
          'time',
          'Time',
          time
            ? value.toLocaleTimeString([], {
                hour: 'numeric',
                minute: '2-digit',
              })
            : 'Pick a time'
        )}
      </View>
      {picker ? (
        <InlineDateTimePicker
          key={picker}
          value={value}
          mode={picker}
          onChange={(next) =>
            picker === 'date'
              ? setDate(dateText(next))
              : setTime(timeText(next))
          }
          onClose={() => setPicker(null)}
        />
      ) : null}
      <EditorButtons
        saving={saving}
        disabled={!date}
        onSave={() => date && onSave({ date, ...(time ? { time } : {}) })}
        onClose={onClose}
      />
    </View>
  );
}

function PersonEditor({
  event,
  saving,
  onPick,
  onClose,
}: {
  event: CopilotEventCard;
  saving: boolean;
  onPick: (contactId: string | null) => void;
  onClose: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const [search, setSearch] = useState(event.unmatchedName ?? '');
  const term = ilikeTerm(useDebounced(search)) ?? '';
  const results = useQuery({
    queryKey: ['copilot-card-contacts', accountId, term],
    enabled: !!accountId && term.length >= 2,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('contacts')
        .select('id, name, phone, name_tag')
        .eq('account_id', accountId!)
        .eq('is_merged', false)
        .or(ilikeAcross(['name', 'name_tag', 'phone'], term))
        .limit(6);
      if (error) throw error;
      return data;
    },
  });
  return (
    <View style={{ gap: spacing.sm }}>
      <TextField
        autoFocus
        placeholder="Search name or phone"
        accessibilityLabel="Search contacts"
        value={search}
        onChangeText={setSearch}
      />
      {results.isError ? (
        <Text style={{ fontSize: 13, color: colors.danger }}>
          Could not search contacts.
        </Text>
      ) : results.data?.length === 0 ? (
        <Text style={{ fontSize: 13, color: colors.textMuted }}>
          No saved contact matches.
        </Text>
      ) : (
        results.data?.map((contact) => (
          <Pressable
            key={contact.id}
            disabled={saving}
            onPress={() => onPick(contact.id)}
            accessibilityRole="button"
            style={[
              styles.contact,
              { borderColor: colors.border, backgroundColor: colors.surface },
            ]}
          >
            <Text
              style={{ fontSize: 14, color: colors.text, fontFamily: f.medium }}
            >
              {[
                contact.name || contact.phone,
                contact.name_tag,
                contact.name && contact.phone,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </Pressable>
        ))
      )}
      <QuickAddContact
        query={search}
        onCreated={(contact) => onPick(contact.id)}
      />
      <EditorButtons
        saving={saving}
        onClose={onClose}
        onRemove={
          event.contactId || event.unmatchedName
            ? () => onPick(null)
            : undefined
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.md, padding: spacing.sm, gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  chip: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  when: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  contact: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
});
