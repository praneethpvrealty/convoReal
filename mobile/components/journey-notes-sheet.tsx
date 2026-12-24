import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { ClearableTextInput, PrimaryButton } from '@/components/ui';
import { addJourneyStageNote } from '@/lib/api';
import { haptic } from '@/lib/haptics';
import { loadJourneyStageNotes } from '@/lib/journey-items';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { JourneyItem, JourneyStage } from '@/lib/types';

export function JourneyNotesSheet({
  target,
  canEdit,
  onClose,
}: {
  target: { item: JourneyItem; stage: JourneyStage } | null;
  canEdit: boolean;
  onClose: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  const [noteText, setNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const notesQuery = useQuery({
    queryKey: ['journey-stage-notes', target?.item.id],
    enabled: Boolean(target),
    queryFn: () => loadJourneyStageNotes(target!.item.id),
  });

  function dismiss() {
    setNoteText('');
    setSaveError(null);
    onClose();
  }

  async function saveNote() {
    if (!canEdit || !target || !noteText.trim() || savingNote) return;
    setSavingNote(true);
    setSaveError(null);
    try {
      await addJourneyStageNote({
        itemId: target.item.id,
        note: noteText.trim(),
      });
      haptic.success();
      setNoteText('');
      await notesQuery.refetch();
    } catch (error) {
      haptic.warn();
      setSaveError(
        `Could not save note: ${error instanceof Error ? error.message : 'please try again.'}`
      );
    } finally {
      setSavingNote(false);
    }
  }

  return (
    <BottomSheet visible={Boolean(target)} onClose={dismiss} title="Notes">
      <ScrollView
        style={sheetScrollArea}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}
      >
        {target && canEdit ? (
          <Text style={{ fontSize: 12, color: colors.textFaint }}>
            Saved with the date, time and {target.stage.name}
          </Text>
        ) : null}
        {canEdit ? (
          <>
            <ClearableTextInput
              multiline
              autoFocus
              value={noteText}
              maxLength={1000}
              onChangeText={setNoteText}
              placeholder="Add a note, e.g. ₹1 lakh token paid"
              placeholderTextColor={colors.textFaint}
              style={[
                styles.noteInput,
                {
                  color: colors.text,
                  backgroundColor: colors.glass,
                  borderColor: colors.glassBorder,
                },
              ]}
            />
            {saveError ? (
              <Text style={{ fontSize: 12.5, color: colors.danger }}>
                {saveError}
              </Text>
            ) : null}
            <PrimaryButton
              label="Save note"
              busy={savingNote}
              disabled={!noteText.trim()}
              onPress={() => void saveNote()}
            />
          </>
        ) : null}
        {notesQuery.error ? (
          <Text style={{ fontSize: 12.5, color: colors.danger }}>
            Could not load notes: {notesQuery.error.message}
          </Text>
        ) : null}
        {(notesQuery.data ?? []).length > 0 ? (
          <Text
            style={{
              fontSize: 11,
              fontFamily: f.bold,
              color: colors.textMuted,
              textTransform: 'uppercase',
            }}
          >
            All notes
          </Text>
        ) : null}
        {!notesQuery.isLoading &&
        !notesQuery.error &&
        (notesQuery.data ?? []).length === 0 ? (
          <Text style={{ fontSize: 13, color: colors.textFaint }}>
            No notes yet.
          </Text>
        ) : null}
        {(notesQuery.data ?? []).map((note) => (
          <View
            key={note.id}
            style={[
              styles.note,
              {
                backgroundColor: colors.glass,
                borderColor: colors.glassBorder,
              },
            ]}
          >
            <View style={styles.noteTags}>
              <View
                style={[
                  styles.noteTag,
                  { backgroundColor: colors.surfaceWell },
                ]}
              >
                <Text style={{ fontSize: 10.5, color: colors.textMuted }}>
                  {noteTimestamp(note.created_at)}
                </Text>
              </View>
              <View
                style={[
                  styles.noteTag,
                  { borderWidth: 1, borderColor: colors.glassBorder },
                ]}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: note.stage_color ?? colors.textFaint,
                  }}
                />
                <Text
                  style={{
                    fontSize: 10.5,
                    color: note.stage_color ?? colors.textMuted,
                  }}
                >
                  {note.stage_name}
                </Text>
              </View>
            </View>
            <Text style={{ marginTop: 6, fontSize: 13.5, color: colors.text }}>
              {note.note}
            </Text>
            {note.created_by_name ? (
              <Text
                style={{
                  marginTop: 4,
                  fontSize: 10.5,
                  color: colors.textFaint,
                }}
              >
                {note.created_by_name}
              </Text>
            ) : null}
          </View>
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

function noteTimestamp(createdAt: string) {
  return new Date(createdAt).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const styles = StyleSheet.create({
  noteTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  noteTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  noteInput: {
    minHeight: 96,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    textAlignVertical: 'top',
  },
  note: { borderWidth: 1, borderRadius: radius.md, padding: spacing.md },
});
