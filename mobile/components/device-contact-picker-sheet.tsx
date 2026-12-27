import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { Banner, TextField } from '@/components/ui';
import {
  DEVICE_CONTACTS_DENIED,
  DEVICE_CONTACTS_UNAVAILABLE,
  filterDeviceContacts,
  loadDeviceContacts,
  type DeviceContactRow,
} from '@/lib/device-contacts';
import { haptic } from '@/lib/haptics';
import { spacing, useTheme } from '@/lib/theme';

const SHOWN_LIMIT = 200;

/**
 * Pick one entry from the phone book. Nothing is saved here: the
 * chosen name and number go back to the caller, which decides what to
 * do with them.
 */
export function DeviceContactPickerSheet({
  visible,
  onClose,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (row: DeviceContactRow) => void;
}) {
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Import from phone"
      contentStyle={{ paddingHorizontal: 0 }}
    >
      {visible ? <DeviceContactList onPick={onPick} /> : null}
    </BottomSheet>
  );
}

function DeviceContactList({
  onPick,
}: {
  onPick: (row: DeviceContactRow) => void;
}) {
  const { colors, fonts: f } = useTheme();
  const [rows, setRows] = useState<DeviceContactRow[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    loadDeviceContacts()
      .then((loaded) => {
        if (cancelled) return;
        if (loaded.status === 'ok') setRows(loaded.rows);
        else
          setProblem(
            loaded.status === 'denied'
              ? DEVICE_CONTACTS_DENIED
              : DEVICE_CONTACTS_UNAVAILABLE
          );
      })
      .catch(() => {
        if (!cancelled) setProblem('Could not read your phone contacts.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const matches = filterDeviceContacts(rows ?? [], filter);
  const shown = matches.slice(0, SHOWN_LIMIT);

  return (
    <>
      <View style={{ paddingHorizontal: spacing.lg, gap: spacing.sm }}>
        {problem ? <Banner kind="error" text={problem} /> : null}
        <TextField
          placeholder="Search your phone contacts…"
          value={filter}
          onChangeText={setFilter}
        />
      </View>
      <ScrollView
        style={[sheetScrollArea, { maxHeight: 360 }]}
        contentContainerStyle={{ paddingVertical: spacing.sm }}
        keyboardShouldPersistTaps="handled"
      >
        {rows === null && !problem ? (
          <Text style={[styles.note, { color: colors.textMuted }]}>
            Loading phone contacts…
          </Text>
        ) : null}
        {rows !== null && shown.length === 0 ? (
          <Text style={[styles.note, { color: colors.textMuted }]}>
            {rows.length === 0
              ? 'No contacts with a phone number on this phone.'
              : 'No phone contact matches that search.'}
          </Text>
        ) : null}
        {shown.map((r) => (
          <Pressable
            key={r.key}
            onPress={() => {
              haptic.tap();
              onPick(r);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Use ${r.name || r.phone}`}
            style={[styles.row, { borderTopColor: colors.glassBorder }]}
          >
            <Ionicons
              name="person-circle-outline"
              size={22}
              color={colors.textFaint}
            />
            <View style={{ flex: 1 }}>
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 14,
                  fontFamily: f.semibold,
                  color: colors.text,
                }}
              >
                {r.name || r.phone}
              </Text>
              {r.name ? (
                <Text style={{ fontSize: 12, color: colors.textFaint }}>
                  {r.phone}
                </Text>
              ) : null}
            </View>
          </Pressable>
        ))}
        {matches.length > SHOWN_LIMIT ? (
          <Text style={[styles.note, { color: colors.textMuted }]}>
            Showing the first {SHOWN_LIMIT}. Search to narrow the list.
          </Text>
        ) : null}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  note: {
    textAlign: 'center',
    fontSize: 13,
    padding: spacing.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
