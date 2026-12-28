import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  MAX_SEND_LIST,
  NO_SEND_LIST_EDITS,
  SEND_LIST_SKIP_LABELS,
  addSendListPeople,
  canUseSendList,
  filterSendList,
  sendListCountLabel,
  sendListLeftOutNote,
  sendListPeople,
  sendListSaveLabel,
  sendListSummary,
  splitSendListPicks,
  toggleSendListPerson,
  type SendList,
  type SendListPerson,
} from '@shared/lib/broadcasts/send-list';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { ContactPickerSheet } from '@/components/contact-picker-sheet';
import { InlineLoadError } from '@/components/load-error';
import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { Avatar, PrimaryButton, SearchBar, Tag } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api';
import type { AudienceConfig } from '@/lib/broadcast-compose';
import { haptic } from '@/lib/haptics';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { Contact } from '@/lib/types';

const SEARCH_FROM = 8;

async function readSendList(
  audience: AudienceConfig,
  optedInOnly: boolean,
  skipLimited: boolean
): Promise<SendList> {
  const res = await apiFetch<{ data: SendList }>(
    '/api/broadcasts/audience-list',
    {
      method: 'POST',
      body: JSON.stringify({ audience, optedInOnly, skipLimited }),
    }
  );
  return res.data;
}

/**
 * Everyone behind the chosen audience by name, to take people off or add
 * more before a broadcast is sent. Nothing changes in the composer until
 * the agent uses the list. Web parity: SendListDialog.
 */
export function SendListSheet({
  audience,
  optedInOnly,
  skipLimited,
  onClose,
  onSave,
}: {
  audience: AudienceConfig;
  optedInOnly: boolean;
  skipLimited: boolean;
  onClose: () => void;
  onSave: (contactIds: string[]) => void;
}) {
  const { colors, fonts: f } = useTheme();
  const dialog = useAppDialog();
  const [edits, setEdits] = useState(NO_SEND_LIST_EDITS);
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['broadcast-send-list', audience, optedInOnly, skipLimited],
    queryFn: () => readSendList(audience, optedInOnly, skipLimited),
    staleTime: Infinity,
    gcTime: 0,
    retry: (count, err) =>
      count < 2 && !(err instanceof ApiError && err.status < 500),
  });

  const loaded = data?.people ?? [];
  const people = sendListPeople(loaded, edits);
  const summary = sendListSummary(loaded, edits);
  const removed = new Set(edits.removedIds);
  const shown = filterSendList(people, search);
  const leftOut = sendListLeftOutNote(data?.leftOut ?? 0);
  const room = MAX_SEND_LIST - summary.ids.length;

  function requestClose() {
    if (!summary.changed) {
      onClose();
      return;
    }
    dialog.show({
      title: 'Discard changes?',
      message: 'Your changes to the send list are lost.',
      actions: [
        { label: 'Keep editing', variant: 'muted', onPress: dialog.close },
        {
          label: 'Discard',
          variant: 'destructive',
          onPress: () => {
            dialog.close();
            onClose();
          },
        },
      ],
    });
  }

  async function addPeople(contacts: Contact[]) {
    const { listed, newIds } = splitSendListPicks(
      people,
      contacts.map((contact) => contact.id)
    );
    setAdding(true);
    setNotice(null);
    try {
      const found: SendList = newIds.length
        ? await readSendList(
            {
              type: 'contacts',
              contactIds: newIds,
              excludeTagIds: audience.excludeTagIds,
            },
            optedInOnly,
            skipLimited
          )
        : { people: [], leftOut: 0 };
      setEdits((prev) => addSendListPeople(prev, [...found.people, ...listed]));
      setNotice(sendListLeftOutNote(found.leftOut));
      setSearch('');
    } catch {
      haptic.warn();
      setNotice(
        'Could not add them. Check your connection and try again. The list is unchanged.'
      );
    } finally {
      setAdding(false);
      setPicking(false);
    }
  }

  function renderPerson(person: SendListPerson) {
    const kept = !removed.has(person.id);
    const label = person.name ?? person.phone ?? 'No name';
    return (
      <Pressable
        onPress={() => {
          haptic.tap();
          setEdits((prev) => toggleSendListPerson(prev, person.id));
        }}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: kept }}
        accessibilityLabel={
          person.skip
            ? `${label}, ${SEND_LIST_SKIP_LABELS[person.skip]}`
            : label
        }
        style={[
          styles.row,
          {
            backgroundColor: colors.glass,
            borderColor: colors.glassBorder,
            opacity: kept ? 1 : 0.5,
          },
        ]}
      >
        <Ionicons
          name={kept ? 'checkbox' : 'square-outline'}
          size={20}
          color={kept ? colors.primary : colors.textFaint}
        />
        <Avatar name={label} size={34} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{
              fontSize: 14.5,
              fontFamily: f.semibold,
              color: colors.text,
            }}
          >
            {label}
          </Text>
          <View style={styles.meta}>
            {person.name ? (
              <Text style={{ fontSize: 12, color: colors.textMuted }}>
                {person.phone}
              </Text>
            ) : null}
            {person.name_tag ? <Tag label={person.name_tag} /> : null}
            {person.skip ? (
              <Tag
                label={SEND_LIST_SKIP_LABELS[person.skip]}
                color={colors.warning}
              />
            ) : null}
          </View>
        </View>
      </Pressable>
    );
  }

  return (
    <BottomSheet visible onClose={requestClose} title="Send list">
      <View style={styles.body}>
        {data ? (
          <>
            <Text
              accessibilityLiveRegion="polite"
              style={{
                fontSize: 13,
                fontFamily: f.semibold,
                color: colors.text,
              }}
            >
              {sendListCountLabel(summary)}
            </Text>
            {(notice ?? leftOut) ? (
              <Text style={{ fontSize: 12, color: colors.textMuted }}>
                {notice ?? leftOut}
              </Text>
            ) : null}
            {people.length > SEARCH_FROM ? (
              <SearchBar
                value={search}
                onChangeText={setSearch}
                placeholder="Find someone on this list"
              />
            ) : null}
            <Pressable
              disabled={room <= 0}
              onPress={() => {
                haptic.tap();
                setPicking(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Add people to the send list"
              accessibilityState={{ disabled: room <= 0 }}
              style={[
                styles.add,
                {
                  backgroundColor: colors.primarySoft,
                  opacity: room <= 0 ? 0.5 : 1,
                },
              ]}
            >
              <Ionicons name="person-add" size={16} color={colors.primary} />
              <Text
                style={{
                  fontSize: 13.5,
                  fontFamily: f.semibold,
                  color: colors.primary,
                }}
              >
                Add people
              </Text>
            </Pressable>
            <FlatList
              data={shown}
              extraData={edits}
              keyExtractor={(person) => person.id}
              renderItem={({ item }) => renderPerson(item)}
              style={sheetScrollArea}
              contentContainerStyle={{ gap: spacing.sm }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              ListEmptyComponent={
                <Text style={[styles.empty, { color: colors.textFaint }]}>
                  {search.trim()
                    ? `Nobody on this list matches “${search.trim()}”.`
                    : 'Nobody in this audience can receive a broadcast. Add people to build the list.'}
                </Text>
              }
            />
            <PrimaryButton
              label={sendListSaveLabel(summary)}
              disabled={!canUseSendList(summary)}
              onPress={() => {
                if (summary.changed) {
                  onSave(summary.ids);
                } else {
                  onClose();
                }
              }}
            />
          </>
        ) : isFetching ? (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <InlineLoadError
            label={
              error instanceof ApiError && error.status < 500
                ? error.message
                : 'Couldn’t load the send list'
            }
            onRetry={() => void refetch()}
          />
        )}
      </View>
      <ContactPickerSheet
        visible={picking}
        onClose={() => setPicking(false)}
        multiSelect
        recentWhenEmpty
        maxSelections={room}
        title="Add people"
        confirmText={(count) => `Add ${count} to the list`}
        onSelectMany={(contacts) => void addPeople(contacts)}
        busy={adding}
        busyLabel="Adding…"
      />
      <AppDialog {...dialog.dialogProps} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
    flexShrink: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 8,
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  add: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    minHeight: 44,
  },
  empty: {
    fontSize: 12.5,
    textAlign: 'center',
    paddingVertical: spacing.lg,
  },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
});
