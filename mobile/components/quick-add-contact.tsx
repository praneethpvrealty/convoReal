import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DeviceContactPickerSheet } from '@/components/device-contact-picker-sheet';
import { Banner, PrimaryButton, TextField } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api';
import { importDeviceContactPhoto } from '@/lib/contact-photo';
import { existingContactIdFrom } from '@/lib/duplicate-phone';
import { friendlyError } from '@/lib/errors';
import type { DeviceContactRow } from '@/lib/device-contacts';
import { haptic } from '@/lib/haptics';
import { splitImportedName } from '@/lib/name-tag-split';
import { phoneHints } from '@/lib/phone-hints';
import { supabase } from '@/lib/supabase';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { Classification, Contact } from '@/lib/types';
import { useAccountCountryCode } from '@/lib/use-account-currency';
import {
  quickAddContactPayload,
  quickAddLabel,
  quickAddPrefill,
} from '@shared/lib/contacts/quick-add';

/**
 * Add a contact without leaving a contact search. Collapsed it is one
 * row beside a contact search; opened it asks for a name and a number,
 * posts to the same POST /api/contacts the Contacts tab uses, and hands
 * the new contact back so the caller can select it. A number that is
 * already saved hands back the existing contact instead. The form can
 * also be filled from one entry of the phone book, which is still
 * saved only when the user confirms it.
 */
export function QuickAddContact({
  query = '',
  onCreated,
  classification = 'Buyer',
}: {
  query?: string;
  onCreated: (contact: Contact) => void;
  classification?: Classification;
}) {
  const { colors, fonts: f } = useTheme();
  const queryClient = useQueryClient();
  const countryCode = useAccountCountryCode();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [secondName, setSecondName] = useState('');
  const [nameTag, setNameTag] = useState('');
  const [imported, setImported] = useState<DeviceContactRow | null>(null);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function start() {
    haptic.tap();
    const prefill = quickAddPrefill(query);
    setName(prefill.name);
    setPhone(prefill.phone);
    setSecondName('');
    setNameTag('');
    setImported(null);
    setError(null);
    setOpen(true);
  }

  function fillFromDevice(row: DeviceContactRow) {
    const split = splitImportedName(row.name);
    setName(split.name);
    setSecondName('');
    setImported(row);
    setNameTag(split.nameTag ?? '');
    setPhone(row.phone);
    setError(null);
    setImporting(false);
  }

  // Only for the number the entry came with: a retyped one may belong to
  // someone else.
  async function importPhoto(contactId: string) {
    if (!imported || imported.phone !== phone) return;
    if (await importDeviceContactPhoto(contactId, imported.key)) {
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
      queryClient.invalidateQueries({ queryKey: ['contact', contactId] });
    }
  }

  async function existingContact(id: string): Promise<Contact | null> {
    const { data } = await supabase
      .from('contacts')
      .select(
        'id, name, name_tag, phone, avatar_url, classification, do_not_contact'
      )
      .eq('id', id)
      .maybeSingle();
    return (data as Contact | null) ?? null;
  }

  async function save() {
    const result = quickAddContactPayload(
      imported
        ? { name, secondName, nameTag, phone, classification }
        : { name, phone, classification },
      countryCode
    );
    if ('error' in result) {
      haptic.warn();
      setError(result.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { id } = await apiFetch<{ id: string }>('/api/contacts', {
        method: 'POST',
        body: JSON.stringify(result.payload),
      });
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
      queryClient.invalidateQueries({ queryKey: ['contact-counts'] });
      queryClient.invalidateQueries({ queryKey: ['contact-picker'] });
      setOpen(false);
      void importPhoto(id);
      onCreated({
        id,
        name: result.payload.name,
        second_name: result.payload.second_name ?? null,
        name_tag: result.payload.name_tag,
        phone: result.payload.phone,
        classification,
        do_not_contact: false,
      } as Contact);
    } catch (e) {
      const existingId = existingContactIdFrom(e);
      const existing = existingId ? await existingContact(existingId) : null;
      if (existing) {
        haptic.success();
        setOpen(false);
        void importPhoto(existing.id);
        onCreated(existing);
        return;
      }
      haptic.warn();
      setError(
        friendlyError(
          e instanceof ApiError ? e.message : 'Could not add the contact'
        )
      );
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <Pressable
        onPress={start}
        accessibilityRole="button"
        accessibilityLabel={quickAddLabel(query)}
        accessibilityState={{ expanded: false }}
        style={[styles.row, { backgroundColor: colors.primarySoft }]}
      >
        <Ionicons name="person-add-outline" size={16} color={colors.primary} />
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            fontSize: 13.5,
            fontFamily: f.semibold,
            color: colors.primary,
          }}
        >
          {quickAddLabel(query)}
        </Text>
        <Ionicons name="chevron-down" size={16} color={colors.primary} />
      </Pressable>
    );
  }

  return (
    <View
      style={[
        styles.form,
        { backgroundColor: colors.glass, borderColor: colors.glassBorder },
      ]}
    >
      <Pressable
        disabled={saving}
        onPress={() => {
          haptic.tap();
          setOpen(false);
        }}
        accessibilityRole="button"
        accessibilityLabel="Close new contact"
        accessibilityState={{ expanded: true }}
        hitSlop={8}
        style={styles.header}
      >
        <Text
          style={{
            flex: 1,
            fontSize: 13,
            fontFamily: f.bold,
            color: colors.text,
          }}
        >
          New contact
        </Text>
        <Ionicons name="chevron-up" size={16} color={colors.textMuted} />
      </Pressable>
      {error ? <Banner kind="error" text={error} /> : null}
      <Pressable
        disabled={saving}
        onPress={() => {
          haptic.tap();
          setImporting(true);
        }}
        accessibilityRole="button"
        accessibilityLabel="Import from phone"
        style={[styles.row, { backgroundColor: colors.primarySoft }]}
      >
        <Ionicons
          name="phone-portrait-outline"
          size={16}
          color={colors.primary}
        />
        <Text
          style={{
            flex: 1,
            fontSize: 13.5,
            fontFamily: f.semibold,
            color: colors.primary,
          }}
        >
          Import from phone
        </Text>
      </Pressable>
      <TextField
        placeholder="Name"
        autoCapitalize="words"
        autoFocus={!name}
        value={name}
        onChangeText={setName}
      />
      {imported ? (
        <>
          <TextField
            placeholder="Second name (optional)"
            autoCapitalize="words"
            value={secondName}
            onChangeText={setSecondName}
          />
          <TextField
            placeholder="Name tag (optional)"
            value={nameTag}
            onChangeText={setNameTag}
          />
        </>
      ) : null}
      <TextField
        placeholder={phoneHints(countryCode).quickAdd}
        keyboardType="phone-pad"
        autoComplete="tel"
        autoFocus={!!name}
        value={phone}
        onChangeText={setPhone}
      />
      <PrimaryButton
        label="Add contact"
        busy={saving}
        disabled={!name.trim() || !phone.trim()}
        onPress={save}
      />
      <DeviceContactPickerSheet
        visible={importing}
        onClose={() => setImporting(false)}
        onPick={fillFromDevice}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  form: {
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
  },
});
