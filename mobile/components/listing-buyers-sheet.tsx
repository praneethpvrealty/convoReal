import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { SUGGESTION_LISTING_LIMIT } from '@shared/lib/inventory/share-recipients';

import { fetchPropertyPage } from '@/app/(app)/(tabs)/properties';
import { BottomSheet } from '@/components/sheet';
import { SearchBar } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, spacing, useTheme } from '@/lib/theme';
import type { Property } from '@/lib/types';
import { useDebounced } from '@/lib/use-debounced';

export interface BuyerSourceListing {
  id: string;
  title: string;
  propertyCode: string | null;
}

/**
 * Web parity: ListingBuyersPicker. Choose other Available listings whose
 * suggested buyers should also receive the property being broadcast.
 * Picks are held by id, so searching for the next listing keeps the ones
 * already chosen.
 */
export function ListingBuyersSheet({
  visible,
  onClose,
  onConfirm,
  excludePropertyId,
  initialSelected,
}: {
  visible: boolean;
  onClose: () => void;
  onConfirm: (listings: BuyerSourceListing[]) => void;
  excludePropertyId: string;
  initialSelected: BuyerSourceListing[];
}) {
  const { colors, fonts: f } = useTheme();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<BuyerSourceListing[]>([]);
  const debounced = useDebounced(search.trim());

  useEffect(() => {
    if (visible) {
      setSelected(initialSelected);
      setSearch('');
    }
  }, [visible, initialSelected]);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['property-share-search', debounced],
    enabled: visible,
    queryFn: () => fetchPropertyPage(0, debounced, 'All', null, false),
  });
  const results = (data?.data ?? []).filter(
    (property) => property.id !== excludePropertyId
  );
  const full = selected.length >= SUGGESTION_LISTING_LIMIT;

  function toggle(property: Property) {
    haptic.tap();
    setSelected((prev) => {
      if (prev.some((p) => p.id === property.id)) {
        return prev.filter((p) => p.id !== property.id);
      }
      if (prev.length >= SUGGESTION_LISTING_LIMIT) return prev;
      return [
        ...prev,
        {
          id: property.id,
          title: property.title,
          propertyCode: property.property_code ?? null,
        },
      ];
    });
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Add buyers from other listings"
    >
      <View
        style={{
          paddingHorizontal: spacing.lg,
          gap: spacing.md,
          flexShrink: 1,
        }}
      >
        <Text
          style={{ fontSize: 12.5, lineHeight: 18, color: colors.textMuted }}
        >
          Pick up to {SUGGESTION_LISTING_LIMIT} listings. Every buyer suggested
          for them is added to this broadcast, ranked on the same match
          criteria.
        </Text>
        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder="Search listings by title, code or area"
        />
        <View style={{ minHeight: 96, maxHeight: 300, flexShrink: 1 }}>
          {isLoading ? (
            <View style={{ paddingVertical: spacing.xl, alignItems: 'center' }}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : isError ? (
            <Text style={[styles.note, { color: colors.danger }]}>
              Couldn&apos;t load your listings. Check your connection and try
              again.
            </Text>
          ) : results.length === 0 ? (
            <Text style={[styles.note, { color: colors.textFaint }]}>
              {debounced
                ? `No listings match “${debounced}”.`
                : 'No other Available listings yet.'}
            </Text>
          ) : (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
            >
              <View style={{ gap: spacing.sm }}>
                {results.map((property) => {
                  const isPicked = selected.some((p) => p.id === property.id);
                  const place = [property.sublocality, property.city]
                    .filter(Boolean)
                    .join(', ');
                  return (
                    <Pressable
                      key={property.id}
                      disabled={!isPicked && full}
                      onPress={() => toggle(property)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: isPicked }}
                      accessibilityLabel={property.title}
                      style={[
                        styles.row,
                        {
                          backgroundColor: isPicked
                            ? colors.primarySoft
                            : colors.glass,
                          borderColor: isPicked
                            ? colors.primary
                            : colors.glassBorder,
                          opacity: !isPicked && full ? 0.45 : 1,
                        },
                      ]}
                    >
                      <Ionicons
                        name={isPicked ? 'checkbox' : 'square-outline'}
                        size={20}
                        color={isPicked ? colors.primary : colors.textFaint}
                      />
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text
                          numberOfLines={1}
                          style={{
                            fontSize: 14,
                            fontFamily: f.semibold,
                            color: colors.text,
                          }}
                        >
                          {property.title || 'Untitled listing'}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={{ fontSize: 12, color: colors.textMuted }}
                        >
                          {[property.property_code, place]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          )}
        </View>
        <Pressable
          onPress={() => {
            haptic.tap();
            onConfirm(selected);
          }}
          disabled={selected.length === 0 && initialSelected.length === 0}
          accessibilityRole="button"
          accessibilityLabel={
            selected.length === 0
              ? 'Remove the other listings'
              : `Add buyers from ${selected.length} listings`
          }
          style={[
            styles.confirm,
            {
              backgroundColor:
                selected.length === 0 && initialSelected.length === 0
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
                selected.length === 0 && initialSelected.length === 0
                  ? colors.textFaint
                  : colors.onPrimary,
            }}
          >
            {selected.length === 0
              ? initialSelected.length === 0
                ? 'Select listings'
                : 'Remove the other listings'
              : `Add buyers from ${selected.length} listing${selected.length === 1 ? '' : 's'}`}
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 10,
  },
  note: {
    fontSize: 12.5,
    textAlign: 'center',
    paddingVertical: spacing.lg,
  },
  confirm: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    paddingVertical: 13,
  },
});
