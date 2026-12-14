import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { BottomSheet, sheetScrollArea } from '@/components/sheet';
import { PrimaryButton, SearchBar, SectionLabel } from '@/components/ui';
import {
  interestChipLabel,
  interestListingSearchFilter,
  interestListingSubtitle,
  isInterestChosen,
  projectOptions,
  toggleInterestFilter,
  type InterestFilter,
} from '@/lib/contact-interest';
import { useAuthStore } from '@/lib/auth-store';
import { haptic } from '@/lib/haptics';
import { supabase } from '@/lib/supabase';
import { radius, spacing, useTheme } from '@/lib/theme';
import { useDebounced } from '@/lib/use-debounced';
import {
  interestCountRequest,
  interestContactsLabel,
  interestOptionCount,
  toInterestCounts,
  type InterestCountRow,
} from '@shared/lib/contacts/interest-counts';
import { INTEREST_SELECTION_CAP } from '@shared/lib/contacts/interest-selection';

/** Web caps Inventory stars at six (STARRED_PROPERTY_CAP); the quick
 *  picks here are the same six. */
const STARRED_CAP = 6;
/** Bound on the inventory page scanned for distinct project names. An
 *  account past this has more projects than a picker can show anyway,
 *  and search still reaches any listing directly. */
const PROJECT_SCAN_LIMIT = 400;

/**
 * Pick the properties and projects to narrow the Contacts list by: the
 * list shows everyone who enquired about any of them.
 *
 * Opens on the account's Inventory stars — the same quick picks the web
 * Contacts page shows as chips — and falls through to search across
 * every listing and project for the rest. Each tap toggles one option
 * and applies at once, so the list behind updates while the sheet stays
 * open for the next pick.
 */
export function InterestFilterSheet({
  visible,
  onClose,
  active,
  onApply,
}: {
  visible: boolean;
  onClose: () => void;
  active: InterestFilter[];
  onApply: (filters: InterestFilter[]) => void;
}) {
  const { colors, fonts: f } = useTheme();
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search.trim());

  // Every exit routes through here — backdrop tap, Android back and
  // picking a row all call the sheet's onClose — so the next open
  // starts on the starred quick picks rather than the last search.
  function close() {
    setSearch('');
    onClose();
  }

  // Project names come off the inventory rows rather than the projects
  // table: properties.project stays authoritative for units that were
  // never linked to a project row (migration 227), so the string is the
  // only field that sees the whole tower. Search-independent, so it is
  // cached across keystrokes.
  const projects = useQuery({
    queryKey: ['interest-projects'],
    enabled: visible,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await supabase
        .from('properties')
        .select('project')
        .not('project', 'is', null)
        .limit(PROJECT_SCAN_LIMIT);
      return (data ?? []) as { project: string | null }[];
    },
  });

  const listings = useQuery({
    queryKey: ['interest-listings', debounced],
    enabled: visible,
    queryFn: async () => {
      let query = supabase
        .from('properties')
        .select(
          'id, property_code, title, project, location, sublocality, is_starred'
        );
      if (debounced) {
        const filter = interestListingSearchFilter(debounced);
        if (!filter) return [];
        query = query.or(filter).limit(20);
      } else {
        query = query
          .eq('is_starred', true)
          .order('updated_at', { ascending: false })
          .limit(STARRED_CAP);
      }
      const { data } = await query;
      return (data ?? []) as {
        id: string;
        property_code: string | null;
        title: string | null;
        project: string | null;
        location: string | null;
        sublocality: string | null;
        is_starred: boolean | null;
      }[];
    },
  });

  const projectRows = projectOptions(projects.data ?? [], debounced).slice(
    0,
    debounced ? 8 : 6
  );
  const listingRows = listings.data ?? [];

  // What each option on screen would list, counted in SQL by the
  // filter's own rules. Its own query, so the options never wait on it.
  const accountId = useAuthStore((s) => s.profile?.account_id);
  const optionIds = listingRows.map((p) => p.id);
  const optionProjects = projectRows.map((p) => p.name);
  const counts = useQuery({
    queryKey: ['interest-counts', accountId, optionIds, optionProjects],
    enabled:
      visible &&
      Boolean(accountId) &&
      optionIds.length + optionProjects.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const asked = interestCountRequest(optionIds, optionProjects);
      const { data, error } = await supabase.rpc('contacts_interest_counts', {
        p_account_id: accountId,
        p_property_ids: asked.propertyIds,
        p_projects: asked.projects,
      });
      if (error) throw error;
      return toInterestCounts(data as InterestCountRow[] | null, asked);
    },
  });
  const loading = listings.isFetching || projects.isFetching;
  const empty =
    !loading && projectRows.length === 0 && listingRows.length === 0;

  function toggle(option: InterestFilter) {
    const next = toggleInterestFilter(active, option);
    if (next === active) {
      haptic.warn();
      return;
    }
    haptic.tap();
    onApply(next);
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title="Enquired for"
      contentStyle={{ paddingHorizontal: 0 }}
    >
      <View style={{ paddingHorizontal: spacing.lg, gap: spacing.sm }}>
        <Text style={{ fontSize: 12, color: colors.textMuted }}>
          Show only contacts who enquired about any of the listings or projects
          you pick. Tap to add or remove, up to {INTEREST_SELECTION_CAP}.
        </Text>
        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder="Search code, title, project or area…"
        />
        {active.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.chosenRow}
          >
            {active.map((chosen) => (
              <Pressable
                key={`${chosen.kind}-${chosen.value}`}
                onPress={() => toggle(chosen)}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${chosen.label} from the filter`}
                style={[
                  styles.chosenChip,
                  { backgroundColor: colors.primarySoft },
                ]}
              >
                <Ionicons
                  name={chosen.kind === 'project' ? 'business' : 'home'}
                  size={12}
                  color={colors.primary}
                />
                <Text
                  style={{
                    fontSize: 12,
                    fontFamily: f.semibold,
                    color: colors.primary,
                  }}
                  numberOfLines={1}
                >
                  {interestChipLabel(chosen)}
                </Text>
                <Ionicons name="close" size={12} color={colors.primary} />
              </Pressable>
            ))}
            <Pressable
              onPress={() => {
                haptic.tap();
                onApply([]);
              }}
              accessibilityRole="button"
              accessibilityLabel="Clear every enquired-for choice"
              style={[
                styles.clearRow,
                {
                  backgroundColor: colors.glass,
                  borderColor: colors.glassBorder,
                },
              ]}
            >
              <Ionicons
                name="close-circle"
                size={14}
                color={colors.textMuted}
              />
              <Text
                style={{
                  fontSize: 12,
                  fontFamily: f.semibold,
                  color: colors.text,
                }}
              >
                Clear all
              </Text>
            </Pressable>
          </ScrollView>
        ) : null}
      </View>

      <ScrollView
        style={[sheetScrollArea, { maxHeight: 380 }]}
        contentContainerStyle={{ paddingVertical: spacing.sm }}
        keyboardShouldPersistTaps="handled"
      >
        {loading && listingRows.length === 0 && projectRows.length === 0 ? (
          <ActivityIndicator
            color={colors.primary}
            style={{ paddingVertical: spacing.xl }}
          />
        ) : null}

        {projectRows.length > 0 ? (
          <View style={{ paddingHorizontal: spacing.lg, paddingTop: 2 }}>
            <SectionLabel text="Projects" style={{ color: colors.textMuted }} />
          </View>
        ) : null}
        {projectRows.map((p) => (
          <OptionRow
            key={`project-${p.name.toLowerCase()}`}
            icon="business-outline"
            title={p.name}
            subtitle={`${p.count} listing${p.count === 1 ? '' : 's'} in inventory`}
            count={interestOptionCount(counts.data, 'project', p.name)}
            selected={isInterestChosen(active, {
              kind: 'project',
              value: p.name,
            })}
            onPress={() =>
              toggle({ kind: 'project', value: p.name, label: p.name })
            }
          />
        ))}

        {listingRows.length > 0 ? (
          <View
            style={{
              paddingHorizontal: spacing.lg,
              paddingTop: projectRows.length > 0 ? spacing.md : 2,
            }}
          >
            <SectionLabel
              text={debounced ? 'Listings' : 'Starred in inventory'}
              style={{ color: colors.textMuted }}
            />
          </View>
        ) : null}
        {listingRows.map((p) => {
          const label = p.property_code || p.title || 'Listing';
          return (
            <OptionRow
              key={p.id}
              icon={p.is_starred ? 'star' : 'home-outline'}
              iconColor={p.is_starred ? colors.rating : undefined}
              title={label}
              subtitle={interestListingSubtitle(p)}
              count={interestOptionCount(counts.data, 'property', p.id)}
              selected={isInterestChosen(active, {
                kind: 'property',
                value: p.id,
              })}
              onPress={() => toggle({ kind: 'property', value: p.id, label })}
            />
          );
        })}

        {empty ? (
          <Text
            style={{
              textAlign: 'center',
              paddingHorizontal: spacing.lg,
              paddingVertical: spacing.xl,
              fontSize: 13,
              color: colors.textMuted,
            }}
          >
            {debounced
              ? 'No listing or project matches that.'
              : 'Star a listing on the Properties tab to keep it here as a one-tap filter, or search for any listing above.'}
          </Text>
        ) : null}
      </ScrollView>
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm }}>
        <PrimaryButton
          label={
            active.length === 0
              ? 'Done'
              : `Show contacts for ${active.length} ${active.length === 1 ? 'choice' : 'choices'}`
          }
          onPress={close}
        />
      </View>
    </BottomSheet>
  );
}

function OptionRow({
  icon,
  iconColor,
  title,
  subtitle,
  count,
  selected,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  iconColor?: string;
  title: string;
  subtitle?: string;
  count: number | undefined;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors, fonts: f } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={[
        title,
        subtitle,
        count === undefined ? null : interestContactsLabel(count),
      ]
        .filter(Boolean)
        .join('. ')}
      style={[
        styles.optionRow,
        selected && { backgroundColor: colors.primarySoft },
      ]}
    >
      <View style={[styles.optionIcon, { backgroundColor: colors.glass }]}>
        <Ionicons
          name={icon}
          size={16}
          color={iconColor ?? (selected ? colors.primary : colors.textMuted)}
        />
      </View>
      <View style={{ flex: 1 }}>
        <Text
          style={{
            fontSize: 14,
            fontFamily: f.semibold,
            color: selected ? colors.primary : colors.text,
          }}
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            style={{ fontSize: 12, color: colors.textFaint }}
            numberOfLines={1}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {count === undefined ? null : (
        <View style={styles.optionCount}>
          <Ionicons name="people-outline" size={13} color={colors.textFaint} />
          <Text
            style={{
              fontSize: 12,
              fontFamily: f.semibold,
              color: count > 0 ? colors.textMuted : colors.textFaint,
            }}
          >
            {count}
          </Text>
        </View>
      )}
      <Ionicons
        name={selected ? 'checkbox' : 'square-outline'}
        size={20}
        color={selected ? colors.primary : colors.textFaint}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  clearRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chosenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chosenChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: 200,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.full,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  optionCount: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  optionIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
