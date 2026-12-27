import { Ionicons } from '@expo/vector-icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { QuickAddContact } from '@/components/quick-add-contact';
import { BottomSheet, HiddenWhileTyping } from '@/components/sheet';
import { Avatar, SearchBar, Tag, nameTagCap } from '@/components/ui';
import { chatListTime } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { scoreTone } from '@/lib/match-chips';
import { supabase } from '@/lib/supabase';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { Classification, Contact } from '@/lib/types';
import { useDebounced } from '@/lib/use-debounced';
import { isAlreadySent, pickerSections } from '@/lib/picker-sections';
import { contactHandle } from '@/lib/reachability';
import { rankContactSearchResults } from '@/lib/contact-search-rank';
import {
  DO_NOT_CONTACT_LABEL,
  isDoNotContact,
} from '@shared/lib/contacts/do-not-contact';
import {
  defaultShareRecipients,
  hasRealName,
} from '@shared/lib/inventory/share-recipients';

export interface SuggestedRecipient {
  contact: Contact;
  score: number;
  sharedAt: string | null;
}

/**
 * Pick Engine contacts by name or phone — the same debounced `contacts`
 * typeahead the new-appointment screen uses, lifted into a reusable
 * sheet. `onSkip` renders an escape row (e.g. "share without a contact");
 * `busy` swaps the list for a spinner while the caller's action runs.
 *
 * With `multiSelect`, rows toggle instead of firing immediately and the
 * caller gets the whole set from `onSelectMany`. Picks are held by id
 * rather than read off the visible rows, so searching again to find the
 * next person does not silently drop the ones already chosen.
 */
export function ContactPickerSheet({
  visible,
  onClose,
  onSelect,
  onSelectMany,
  multiSelect = false,
  confirmLabel = 'Send',
  confirmText,
  title = 'Choose a contact',
  hint,
  nudge,
  skipLabel,
  onSkip,
  busy,
  busyLabel,
  searchContacts,
  searchKey,
  initialSelected,
  maxSelections = Number.POSITIVE_INFINITY,
  recentWhenEmpty = false,
  suggested,
  suggestedHeader,
  extraSuggested,
  quickAdd,
  quickAddClassification,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  onSelect?: (contact: Contact) => void;
  /** Required when `multiSelect` — receives every picked contact. */
  onSelectMany?: (contacts: Contact[]) => void;
  multiSelect?: boolean;
  confirmLabel?: string;
  /** The whole confirm button text, where "<label> to N contacts" does
   *  not read right. */
  confirmText?: (count: number) => string;
  title?: string;
  hint?: string;
  /** Secondary suggestion under the hint — e.g. pointing a one-at-a-time
   *  channel at Broadcasts. Tappable when `onPress` is given. */
  nudge?: {
    icon?: React.ComponentProps<typeof Ionicons>['name'];
    text: string;
    onPress?: () => void;
  };
  skipLabel?: string;
  onSkip?: () => void;
  busy?: boolean;
  busyLabel?: string;
  /** Optional server-owned search for surfaces with stricter eligibility
   *  than the general Engine picker (for example Match Radar). */
  searchContacts?: (query: string) => Promise<Contact[]>;
  searchKey?: string;
  initialSelected?: Contact[];
  maxSelections?: number;
  /** Before anything is typed, list the eight most recently contacted
   *  reachable contacts, the same default the web share dialog uses. */
  recentWhenEmpty?: boolean;
  /** Before anything is typed, ranked contacts listed above the recent
   *  ones with their match score — a listing's matches when it is being
   *  broadcast. */
  suggested?: SuggestedRecipient[];
  /** Controls shown above the default rows — the match criteria and the
   *  other-listings source of a broadcast. Hidden while searching. */
  suggestedHeader?: React.ReactNode;
  /** A second ranked section under the suggestions. With `autoSelect`,
   *  every row that scores above zero is picked as it arrives. */
  extraSuggested?: {
    label: string;
    rows: SuggestedRecipient[];
    autoSelect?: boolean;
  };
  /** Offer "add a new contact" under the search box. On by default for
   *  the general Engine picker and off for a caller-owned search, whose
   *  eligibility rule a brand-new contact may not meet. */
  quickAdd?: boolean;
  /** What a quick-added contact is saved as; Buyer when unset. */
  quickAddClassification?: Classification;
  /** A sheet stacked over this one, such as a listing chooser. */
  children?: React.ReactNode;
}) {
  const { colors, fonts: f } = useTheme();
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Contact[]>(initialSelected ?? []);
  const debounced = useDebounced(search.trim());

  const tickedIds = useRef<Set<string>>(new Set());
  const searchedIds = useRef<Set<string>>(new Set());
  const extraIds = useRef<Set<string>>(new Set());
  const autoPickedIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!visible) {
      setSearch('');
      setPicked([]);
      untickedIds.current = new Set();
      tickedIds.current = new Set();
      searchedIds.current = new Set();
      extraIds.current = new Set();
      autoPickedIds.current = new Set();
    }
  }, [visible]);

  // A suggested pick is only as good as the ranking that offered it:
  // when the ranking changes, picks it no longer offers are dropped, so
  // the confirm count never carries contacts the list stopped showing.
  const offeredIds = useRef<Set<string>>(new Set());
  const untickedIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    // No ranking to compare against (none given, or it failed to load):
    // the picks stand as they are.
    if (!suggested) return;
    const extraRows = extraSuggested?.rows ?? [];
    const next = new Set(
      [...suggested, ...extraRows].map((row) => row.contact.id)
    );
    const previous = offeredIds.current;
    offeredIds.current = next;
    // A buyer only the extra section selected leaves with it, even when
    // the suggestions above still offer them.
    const nextExtra = new Set(extraRows.map((row) => row.contact.id));
    const previousExtra = extraIds.current;
    extraIds.current = nextExtra;
    const unmatchedExtra = new Set(
      extraRows.filter((row) => row.score <= 0).map((row) => row.contact.id)
    );
    const autoPicked = autoPickedIds.current;
    // A buyer the agent unticked is never ticked again by a re-rank,
    // however often the ranking drops and offers them.
    const added = extraSuggested?.autoSelect
      ? extraRows
          .filter((row) => row.score > 0)
          .map((row) => row.contact)
          .filter((c) => !untickedIds.current.has(c.id))
      : [];
    setPicked((prev) => {
      const kept = prev.filter(
        (c) =>
          (!previous.has(c.id) ||
            next.has(c.id) ||
            searchedIds.current.has(c.id)) &&
          (!previousExtra.has(c.id) ||
            nextExtra.has(c.id) ||
            tickedIds.current.has(c.id)) &&
          (!autoPicked.has(c.id) ||
            !unmatchedExtra.has(c.id) ||
            tickedIds.current.has(c.id))
      );
      const keptIds = new Set(kept.map((c) => c.id));
      const fresh = added.filter((c) => !keptIds.has(c.id));
      fresh.forEach((c) => autoPicked.add(c.id));
      if (kept.length === prev.length && fresh.length === 0) return prev;
      return [...kept, ...fresh].slice(0, maxSelections);
    });
  }, [suggested, extraSuggested, maxSelections]);

  function togglePicked(contact: Contact, fromSearch = false) {
    haptic.tap();
    if (picked.some((p) => p.id === contact.id)) {
      untickedIds.current.add(contact.id);
      tickedIds.current.delete(contact.id);
      searchedIds.current.delete(contact.id);
    } else {
      untickedIds.current.delete(contact.id);
      tickedIds.current.add(contact.id);
      if (fromSearch || !offeredIds.current.has(contact.id)) {
        searchedIds.current.add(contact.id);
      }
    }
    setPicked((prev) => {
      if (prev.some((p) => p.id === contact.id)) {
        return prev.filter((p) => p.id !== contact.id);
      }
      return prev.length >= maxSelections ? prev : [...prev, contact];
    });
  }

  const { data, isFetching } = useQuery({
    queryKey: ['contact-picker', searchKey ?? 'all', debounced],
    enabled: visible && debounced.length >= 2,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      if (searchContacts) {
        return { contacts: await searchContacts(debounced), tags: {} };
      }
      const term = `%${debounced}%`;
      // Digits-only phone match so "+91 97006 06010" finds "+919700606010".
      const digits = debounced.replace(/\D/g, '');
      // name_tag is searchable here for the same reason it is on the
      // Contacts tab: "Bank DSA" is often the only thing the agent
      // remembers about a Nataraj.
      const or =
        digits.length >= 4
          ? `name.ilike.${term},name_tag.ilike.${term},phone.ilike.${term},phone.ilike.%${digits}%`
          : `name.ilike.${term},name_tag.ilike.${term},phone.ilike.${term}`;
      const columns = 'id, name, name_tag, phone, avatar_url, do_not_contact';
      const [exactResult, broadResult] = await Promise.all([
        supabase
          .from('contacts')
          .select(columns)
          .eq('is_merged', false)
          .ilike('name', debounced)
          .limit(8),
        supabase
          .from('contacts')
          .select(columns)
          .eq('is_merged', false)
          .or(or)
          .limit(50),
      ]);
      const contacts = rankContactSearchResults(
        [...(exactResult.data ?? []), ...(broadResult.data ?? [])] as Contact[],
        debounced,
        8
      );

      // Tag chips for the handful of rows on screen — the same
      // decoration the Contacts tab batches, so a picker row identifies
      // the contact as well as the list does.
      const ids = contacts.map((c) => c.id);
      const tags: Record<string, string[]> = {};
      if (ids.length > 0) {
        const { data: tagRows } = await supabase
          .from('contact_tags')
          .select('contact_id, tag:tags(name)')
          .in('contact_id', ids)
          .limit(80);
        for (const row of (tagRows ?? []) as {
          contact_id: string;
          tag: { name: string } | { name: string }[] | null;
        }[]) {
          const tag = Array.isArray(row.tag) ? row.tag[0] : row.tag;
          if (!tag?.name) continue;
          (tags[row.contact_id] ??= []).push(tag.name);
        }
      }
      return { contacts, tags };
    },
  });
  const showDefault = !searchContacts && debounced.length < 2;
  const showRecent = recentWhenEmpty && showDefault;
  const suggestions = showDefault ? (suggested ?? []) : [];
  const { data: recentData, isFetching: recentFetching } = useQuery({
    queryKey: ['contact-picker-recent', searchKey ?? 'all'],
    enabled: visible && showRecent,
    queryFn: async () => {
      const { data: rows } = await supabase
        .from('contacts')
        .select(
          'id, name, name_tag, phone, avatar_url, last_contacted_at, do_not_contact'
        )
        .eq('is_merged', false)
        .eq('status', 'active')
        .not('phone', 'is', null)
        .order('last_contacted_at', { ascending: false, nullsFirst: false })
        .limit(40);
      return defaultShareRecipients(
        (rows ?? []) as (Contact & { last_contacted_at: string | null })[]
      );
    },
  });
  const extraRows = showDefault
    ? (extraSuggested?.rows ?? []).filter(
        (row) => !suggestions.some((s) => s.contact.id === row.contact.id)
      )
    : [];
  const suggestedIds = new Set(
    [...suggestions, ...extraRows].map((s) => s.contact.id)
  );
  const recent = (recentData ?? []).filter((c) => !suggestedIds.has(c.id));
  function toggleAllSuggested() {
    haptic.tap();
    const ids = new Set(suggestions.map((s) => s.contact.id));
    for (const id of ids) {
      untickedIds.current.delete(id);
      tickedIds.current.add(id);
    }
    setPicked((prev) => {
      const have = new Set(prev.map((p) => p.id));
      return [
        ...prev,
        ...suggestions.map((s) => s.contact).filter((c) => !have.has(c.id)),
      ].slice(0, maxSelections);
    });
  }
  function clearPicked() {
    haptic.tap();
    for (const contact of picked) {
      untickedIds.current.add(contact.id);
      tickedIds.current.delete(contact.id);
      searchedIds.current.delete(contact.id);
    }
    setPicked([]);
  }
  const results = data?.contacts ?? [];
  const offerQuickAdd =
    (quickAdd ?? !searchContacts) &&
    !(multiSelect && picked.length >= maxSelections);

  function addCreated(contact: Contact) {
    setSearch('');
    if (!multiSelect) {
      onSelect?.(contact);
      return;
    }
    setPicked((prev) =>
      prev.some((p) => p.id === contact.id) || prev.length >= maxSelections
        ? prev
        : [...prev, contact]
    );
  }
  const tagsById = data?.tags ?? {};
  const sections = pickerSections(
    multiSelect ? picked : [],
    suggestions,
    extraRows,
    showRecent ? recent : []
  );
  const showDefaultRows =
    showDefault &&
    (sections.selected.length > 0 ||
      suggestions.length > 0 ||
      extraRows.length > 0 ||
      (showRecent && recent.length > 0));

  function sectionLabel(text: string) {
    return (
      <Text
        style={{
          fontSize: 12,
          fontFamily: f.semibold,
          color: colors.textMuted,
        }}
      >
        {text}
      </Text>
    );
  }

  function scoreColor(score: number): string {
    const tone = scoreTone(score);
    return tone === 'strong'
      ? colors.success
      : tone === 'fair'
        ? colors.warning
        : colors.textFaint;
  }

  function renderRow(
    c: Contact,
    tags: string[],
    match?: Omit<SuggestedRecipient, 'contact'>,
    fromSearch = false
  ) {
    const isPicked = picked.some((p) => p.id === c.id);
    const alreadySent = isAlreadySent(match?.sharedAt, isPicked);
    return (
      <Pressable
        key={c.id}
        disabled={multiSelect && !isPicked && picked.length >= maxSelections}
        onPress={() => {
          if (multiSelect) {
            togglePicked(c, fromSearch);
            return;
          }
          haptic.tap();
          onSelect?.(c);
        }}
        accessibilityRole={multiSelect ? 'checkbox' : 'button'}
        accessibilityState={multiSelect ? { checked: isPicked } : undefined}
        accessibilityLabel={
          match
            ? `${c.name || contactHandle(c)}, ${match.score > 0 ? `${match.score}% match` : 'not a match'}${match.sharedAt ? ', already shared' : ''}`
            : c.name || contactHandle(c)
        }
        style={[
          styles.row,
          {
            backgroundColor: colors.glass,
            borderColor: colors.glassBorder,
          },
          isPicked && {
            borderColor: colors.primary,
            backgroundColor: colors.primarySoft,
          },
          (alreadySent ||
            (multiSelect && !isPicked && picked.length >= maxSelections)) && {
            opacity: 0.45,
          },
        ]}
      >
        {multiSelect ? (
          <Ionicons
            name={isPicked ? 'checkbox' : 'square-outline'}
            size={20}
            color={isPicked ? colors.primary : colors.textFaint}
          />
        ) : null}
        <Avatar name={c.name || contactHandle(c)} size={34} contact={c} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.nameRow}>
            <Text
              style={{
                flexShrink: 1,
                fontSize: 14.5,
                fontFamily: f.semibold,
                color: colors.text,
              }}
              numberOfLines={1}
            >
              {hasRealName(c) ? c.name : c.phone}
            </Text>
            {c.name_tag ? (
              <View style={nameTagCap}>
                <Tag label={c.name_tag} />
              </View>
            ) : null}
            {isDoNotContact(c) ? (
              <Tag label={DO_NOT_CONTACT_LABEL} color={colors.danger} />
            ) : null}
          </View>
          <View style={styles.metaRow}>
            {hasRealName(c) ? (
              <Text
                style={{
                  fontSize: 12,
                  color: colors.textMuted,
                }}
                numberOfLines={1}
              >
                {c.phone}
              </Text>
            ) : null}
            {match ? (
              <Tag
                label={
                  match.score > 0 ? `${match.score}% match` : 'Not a match'
                }
                color={scoreColor(match.score)}
              />
            ) : null}
            {match?.sharedAt ? (
              <Tag
                label={`Shared ${chatListTime(match.sharedAt)}`}
                color={colors.textMuted}
              />
            ) : null}
            {tags.slice(0, 2).map((t) => (
              <Tag key={t} label={t} />
            ))}
          </View>
        </View>
        {multiSelect ? null : (
          <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
        )}
      </Pressable>
    );
  }

  return (
    <BottomSheet visible={visible} onClose={onClose} title={title}>
      <View
        style={{
          paddingHorizontal: spacing.lg,
          gap: spacing.md,
          flexShrink: 1,
        }}
      >
        {busy ? (
          <View
            style={{
              paddingVertical: spacing.xl,
              alignItems: 'center',
              gap: spacing.md,
            }}
          >
            <ActivityIndicator color={colors.primary} />
            <Text style={{ fontSize: 13, color: colors.textMuted }}>
              {busyLabel ?? 'Sending…'}
            </Text>
          </View>
        ) : (
          <>
            {hint ? (
              <HiddenWhileTyping>
                <Text style={{ fontSize: 12.5, color: colors.textMuted }}>
                  {hint}
                </Text>
              </HiddenWhileTyping>
            ) : null}

            {nudge ? (
              <Pressable
                disabled={!nudge.onPress}
                onPress={nudge.onPress}
                accessibilityRole={nudge.onPress ? 'button' : 'text'}
                accessibilityLabel={nudge.text}
                style={[styles.nudge, { backgroundColor: colors.primarySoft }]}
              >
                <Ionicons
                  name={nudge.icon ?? 'megaphone-outline'}
                  size={15}
                  color={colors.primary}
                />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 12,
                    lineHeight: 17,
                    color: colors.primary,
                  }}
                >
                  {nudge.text}
                </Text>
                {nudge.onPress ? (
                  <Ionicons
                    name="chevron-forward"
                    size={14}
                    color={colors.primary}
                  />
                ) : null}
              </Pressable>
            ) : null}

            {onSkip ? (
              <Pressable
                onPress={onSkip}
                accessibilityRole="button"
                accessibilityLabel={skipLabel ?? 'Continue without a contact'}
                style={[
                  styles.skip,
                  {
                    backgroundColor: colors.glass,
                    borderColor: colors.glassBorder,
                  },
                ]}
              >
                <Ionicons
                  name="logo-whatsapp"
                  size={17}
                  color={colors.success}
                />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 13.5,
                    fontFamily: f.semibold,
                    color: colors.text,
                  }}
                >
                  {skipLabel ?? 'Continue without a contact'}
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={colors.textFaint}
                />
              </Pressable>
            ) : null}

            <SearchBar
              value={search}
              onChangeText={setSearch}
              placeholder="Search name or phone"
              autoFocus
            />

            {offerQuickAdd ? (
              <QuickAddContact
                query={search}
                onCreated={addCreated}
                classification={quickAddClassification}
              />
            ) : null}

            {suggestedHeader && showDefault ? (
              <HiddenWhileTyping>{suggestedHeader}</HiddenWhileTyping>
            ) : null}

            <View style={{ minHeight: 96, maxHeight: 300, flexShrink: 1 }}>
              {showDefaultRows ? (
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="on-drag"
                  showsVerticalScrollIndicator={false}
                >
                  <View style={{ gap: spacing.sm }}>
                    {sections.selected.length > 0 ? (
                      <View style={styles.sectionRow}>
                        {sectionLabel(`Selected · ${sections.selected.length}`)}
                        <Pressable
                          onPress={clearPicked}
                          hitSlop={10}
                          accessibilityRole="button"
                          accessibilityLabel="Clear every selected contact"
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              fontFamily: f.bold,
                              color: colors.primary,
                            }}
                          >
                            Clear
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}
                    {sections.selected.map(({ contact, match }) =>
                      renderRow(contact, [], match)
                    )}
                    {sections.suggestions.length > 0 ? (
                      <View style={styles.sectionRow}>
                        {sectionLabel('Suggested for this listing')}
                        {multiSelect ? (
                          <Pressable
                            onPress={toggleAllSuggested}
                            hitSlop={10}
                            accessibilityRole="button"
                            accessibilityLabel={`Select all ${sections.suggestions.length} suggested buyers`}
                          >
                            <Text
                              style={{
                                fontSize: 12,
                                fontFamily: f.bold,
                                color: colors.primary,
                              }}
                            >
                              {`Select all ${sections.suggestions.length}`}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    ) : null}
                    {sections.suggestions.map(({ contact, ...match }) =>
                      renderRow(contact, [], match)
                    )}
                    {sections.extra.length > 0 && extraSuggested
                      ? sectionLabel(extraSuggested.label)
                      : null}
                    {sections.extra.map(({ contact, ...match }) =>
                      renderRow(contact, [], match)
                    )}
                    {sections.recent.length > 0
                      ? sectionLabel('Recently contacted')
                      : null}
                    {sections.recent.map((c) => renderRow(c, []))}
                  </View>
                </ScrollView>
              ) : debounced.length < 2 ? (
                showRecent && recentFetching ? (
                  <View
                    style={{
                      paddingVertical: spacing.xl,
                      alignItems: 'center',
                    }}
                  >
                    <ActivityIndicator color={colors.primary} />
                  </View>
                ) : (
                  <Text style={[styles.hint, { color: colors.textFaint }]}>
                    Type at least 2 characters to search your contacts.
                  </Text>
                )
              ) : isFetching && results.length === 0 ? (
                <View
                  style={{ paddingVertical: spacing.xl, alignItems: 'center' }}
                >
                  <ActivityIndicator color={colors.primary} />
                </View>
              ) : results.length === 0 ? (
                <Text style={[styles.hint, { color: colors.textFaint }]}>
                  No contacts match “{debounced}”.
                </Text>
              ) : (
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="on-drag"
                  showsVerticalScrollIndicator={false}
                >
                  <View style={{ gap: spacing.sm }}>
                    {results.map((c) =>
                      renderRow(c, tagsById[c.id] ?? [], undefined, true)
                    )}
                  </View>
                </ScrollView>
              )}
            </View>

            {/* Picks live above the search box's results, so the count and
                the confirm stay visible while searching for the next one. */}
            {multiSelect ? (
              <Pressable
                disabled={picked.length === 0}
                onPress={() => {
                  haptic.send();
                  onSelectMany?.(picked);
                }}
                accessibilityRole="button"
                accessibilityState={{ disabled: picked.length === 0 }}
                accessibilityLabel={
                  picked.length === 0
                    ? 'Select contacts first'
                    : (confirmText?.(picked.length) ??
                      `${confirmLabel} to ${picked.length} contacts`)
                }
                style={[
                  styles.confirm,
                  {
                    backgroundColor:
                      picked.length === 0
                        ? colors.surfaceSunken
                        : colors.primary,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 14.5,
                    fontFamily: f.bold,
                    color:
                      picked.length === 0 ? colors.textFaint : colors.onPrimary,
                  }}
                >
                  {picked.length === 0
                    ? 'Select contacts'
                    : (confirmText?.(picked.length) ??
                      `${confirmLabel} to ${picked.length} contact${picked.length === 1 ? '' : 's'}`)}
                </Text>
              </Pressable>
            ) : null}
          </>
        )}
      </View>
      {children}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  skip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 8,
  },
  nudge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
  },
  confirm: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    paddingVertical: 13,
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  hint: {
    fontSize: 12.5,
    textAlign: 'center',
    paddingVertical: spacing.lg,
  },
});
