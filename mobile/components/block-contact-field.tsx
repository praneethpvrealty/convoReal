import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { fetchContactBlocked, setContactBlocked } from '@/lib/moderation-api';
import { radius, spacing, useTheme } from '@/lib/theme';
import {
  BLOCK_CONTACT_CONFIRM,
  BLOCK_CONTACT_HINT,
  BLOCK_CONTACT_LABEL,
  UNBLOCK_CONTACT_DONE,
} from '@shared/lib/contacts/blocked';

export function BlockContactField({ contactId }: { contactId: string }) {
  const { colors, fonts: f } = useTheme();
  const queryClient = useQueryClient();
  const { show, close, dialogProps } = useAppDialog();
  const [saving, setSaving] = useState(false);
  const queryKey = ['contact-block', contactId];
  const { data: blocked } = useQuery({
    queryKey,
    queryFn: () => fetchContactBlocked(contactId),
  });

  if (blocked === undefined) return null;

  const apply = async (next: boolean) => {
    if (saving) return;
    setSaving(true);
    try {
      await setContactBlocked(contactId, next);
      queryClient.setQueryData(queryKey, next);
      haptic.success();
      if (!next) show({ title: 'Unblocked', message: UNBLOCK_CONTACT_DONE });
    } catch (e) {
      haptic.warn();
      show({
        title: 'Could not update',
        message: friendlyError(e instanceof Error ? e.message : 'Try again.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const onToggle = (next: boolean) => {
    if (!next) return void apply(false);
    show({
      title: `${BLOCK_CONTACT_LABEL}?`,
      message: BLOCK_CONTACT_CONFIRM,
      actions: [
        { label: 'Cancel', variant: 'muted', onPress: close },
        {
          label: 'Block',
          variant: 'destructive',
          onPress: () => {
            close();
            void apply(true);
          },
        },
      ],
    });
  };

  return (
    <View
      style={{
        gap: spacing.xs,
        padding: spacing.md,
        borderRadius: radius.md,
        borderWidth: blocked ? 1 : StyleSheet.hairlineWidth,
        borderColor: blocked ? colors.danger : colors.border,
        backgroundColor: blocked ? colors.dangerSoft : colors.surface,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing.sm,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Ionicons name="hand-left-outline" size={16} color={colors.danger} />
          <Text
            style={{ fontSize: 14, fontFamily: f.semibold, color: colors.text }}
          >
            {BLOCK_CONTACT_LABEL}
          </Text>
        </View>
        <Switch
          value={blocked}
          disabled={saving}
          onValueChange={onToggle}
          accessibilityLabel={BLOCK_CONTACT_LABEL}
        />
      </View>
      <Text style={{ fontSize: 12, color: colors.textFaint }}>
        {BLOCK_CONTACT_HINT}
      </Text>
      <AppDialog {...dialogProps} />
    </View>
  );
}
