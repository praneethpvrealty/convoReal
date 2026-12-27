import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { liveAppHref } from '@/lib/copilot-live';
import { haptic } from '@/lib/haptics';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { LiveResultGroup } from '@shared/lib/copilot/live/protocol';
import { LIVE_GROUP_SHOWN } from '@shared/lib/copilot/live/ticks';

export function LivePeopleGroup({
  group,
  onTick,
  onTickAll,
  onOpen,
}: {
  group: LiveResultGroup;
  onTick: (id: string) => void;
  onTickAll: (on: boolean) => void;
  onOpen: (navigateTo: string) => void;
}) {
  const { colors, fonts: f, type } = useTheme();
  const [all, setAll] = useState(false);
  const rows = group.items.filter((item) => item.tick != null);
  const ticked = rows.filter((item) => item.tick).length;
  const everyone = ticked === rows.length;
  const shown = all ? group.items : group.items.slice(0, LIVE_GROUP_SHOWN);
  return (
    <>
      <View style={styles.header}>
        <Text
          style={[type.caption, styles.heading, { color: colors.textFaint }]}
        >
          {group.heading}{' '}
          {rows.length ? `${ticked} of ${rows.length}` : group.items.length}
        </Text>
        {rows.length > 1 ? (
          <Pressable
            onPress={() => {
              haptic.tap();
              onTickAll(!everyone);
            }}
            hitSlop={8}
            accessibilityRole="button"
          >
            <Text
              style={{
                color: colors.primary,
                fontFamily: f.bold,
                fontSize: 13,
              }}
            >
              {everyone ? 'Untick all' : 'Tick all'}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {shown.map((item, index) => {
        const id = item.tick != null ? item.ref?.id : undefined;
        const openable = !!liveAppHref(item.navigateTo);
        return (
          <View
            key={item.ref?.id ?? index}
            style={[
              styles.item,
              {
                borderColor: item.tick ? colors.primary : colors.border,
                backgroundColor: colors.surfaceSunken,
              },
            ]}
          >
            {id ? (
              <Pressable
                onPress={() => {
                  haptic.tap();
                  onTick(id);
                }}
                hitSlop={8}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: !!item.tick }}
                accessibilityLabel={item.label}
                style={styles.tick}
              >
                <Ionicons
                  name={item.tick ? 'checkbox' : 'square-outline'}
                  size={22}
                  color={item.tick ? colors.primary : colors.textFaint}
                />
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => item.navigateTo && onOpen(item.navigateTo)}
              disabled={!openable}
              accessibilityRole="button"
              style={styles.row}
            >
              <View style={styles.flex}>
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.text,
                    fontFamily: f.semibold,
                    fontSize: 14,
                  }}
                >
                  {item.label}
                </Text>
                {item.subtitle ? (
                  <Text
                    numberOfLines={2}
                    style={[type.caption, { color: colors.textMuted }]}
                  >
                    {item.subtitle}
                  </Text>
                ) : null}
              </View>
              {openable ? (
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={colors.textFaint}
                />
              ) : null}
            </Pressable>
          </View>
        );
      })}
      {shown.length < group.items.length ? (
        <Pressable
          onPress={() => setAll(true)}
          hitSlop={6}
          accessibilityRole="button"
        >
          <Text
            style={{ color: colors.primary, fontFamily: f.bold, fontSize: 13 }}
          >
            Show all {group.items.length}
          </Text>
        </Pressable>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  heading: { letterSpacing: 0.5, flexShrink: 1 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: radius.md,
  },
  tick: { paddingLeft: spacing.md, paddingVertical: 10 },
  row: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
});
