import { Ionicons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { BottomSheet } from '@/components/sheet';
import { Avatar } from '@/components/ui';
import {
  pickContactPhoto,
  removeContactPhoto,
  uploadContactPhoto,
  type ContactPhotoSource,
} from '@/lib/contact-photo';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { spacing, useTheme } from '@/lib/theme';
import {
  hasContactPhoto,
  type ContactPhotoRef,
} from '@shared/lib/contacts/photo-ref';

const AVATAR_SIZE = 72;

/**
 * The large avatar on the contact record. Tapping it offers a new photo
 * from the camera or the gallery, or removes the one there.
 */
export function ContactPhotoButton({
  contact,
  name,
  canEdit,
  onSaved,
  onProblem,
}: {
  contact: ContactPhotoRef;
  name: string;
  canEdit: boolean;
  onSaved: () => void;
  onProblem: (message: string) => void;
}) {
  const { colors, fonts: f } = useTheme();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const pickOnDismiss = useRef<ContactPhotoSource | null>(null);
  const hasPhoto = hasContactPhoto(contact);

  async function save(work: () => Promise<void>) {
    setSaving(true);
    try {
      await work();
      haptic.success();
      onSaved();
    } catch (err) {
      haptic.warn();
      onProblem(
        friendlyError(err instanceof Error ? err.message : 'Try again.')
      );
    } finally {
      setSaving(false);
    }
  }

  // iOS drops a picker presented while the sheet is still closing.
  function choose(source: ContactPhotoSource) {
    setOpen(false);
    if (Platform.OS === 'ios') pickOnDismiss.current = source;
    else void pick(source);
  }

  function pickAfterDismiss() {
    const source = pickOnDismiss.current;
    pickOnDismiss.current = null;
    if (source) void pick(source);
  }

  async function pick(source: ContactPhotoSource) {
    try {
      const picked = await pickContactPhoto(source);
      if (picked.status === 'problem') onProblem(picked.message);
      if (picked.status === 'picked') {
        await save(() => uploadContactPhoto(contact.id, picked.uri));
      }
    } catch {
      onProblem('Could not open that photo. Try another one.');
    }
  }

  if (!canEdit) {
    return <Avatar name={name} size={AVATAR_SIZE} contact={contact} />;
  }

  const choices: {
    label: string;
    icon: React.ComponentProps<typeof Ionicons>['name'];
    color: string;
    onPress: () => void;
  }[] = [
    {
      label: 'Take photo',
      icon: 'camera-outline',
      color: colors.primary,
      onPress: () => choose('camera'),
    },
    {
      label: 'Choose from gallery',
      icon: 'images-outline',
      color: colors.primary,
      onPress: () => choose('library'),
    },
  ];
  if (hasPhoto) {
    choices.push({
      label: 'Remove photo',
      icon: 'trash-outline',
      color: colors.danger,
      onPress: () => {
        setOpen(false);
        void save(() => removeContactPhoto(contact.id));
      },
    });
  }

  return (
    <>
      <Pressable
        onPress={() => {
          haptic.tap();
          setOpen(true);
        }}
        disabled={saving}
        accessibilityRole="button"
        accessibilityLabel={
          hasPhoto ? `Change ${name}'s photo` : `Add a photo of ${name}`
        }
        accessibilityState={{ disabled: saving, busy: saving }}
      >
        <Avatar name={name} size={AVATAR_SIZE} contact={contact} />
        <View
          style={[
            styles.badge,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          {saving ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons name="camera" size={13} color={colors.primary} />
          )}
        </View>
      </Pressable>
      <BottomSheet
        visible={open}
        onClose={() => setOpen(false)}
        onDismiss={pickAfterDismiss}
        title="Contact photo"
      >
        <View style={{ paddingBottom: spacing.md }}>
          {choices.map((choice) => (
            <Pressable
              key={choice.label}
              onPress={() => {
                haptic.tap();
                choice.onPress();
              }}
              accessibilityRole="button"
              accessibilityLabel={choice.label}
              android_ripple={{ color: colors.border }}
              style={styles.choice}
            >
              <Ionicons name={choice.icon} size={20} color={choice.color} />
              <Text
                style={{
                  fontSize: 15,
                  fontFamily: f.semibold,
                  color:
                    choice.color === colors.danger
                      ? colors.danger
                      : colors.text,
                }}
              >
                {choice.label}
              </Text>
            </Pressable>
          ))}
          <Text
            style={{
              fontSize: 12,
              color: colors.textMuted,
              paddingHorizontal: spacing.md,
              paddingTop: spacing.sm,
            }}
          >
            Only your team sees this photo.
          </Text>
        </View>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 48,
    paddingHorizontal: spacing.md,
  },
});
