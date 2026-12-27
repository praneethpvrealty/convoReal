import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { ClearableTextInput, SectionLabel } from '@/components/ui';
import { pickAndUploadFloorPlan } from '@/lib/floor-plan-upload';
import { isPlanPdf } from '@/lib/floor-plans';
import { haptic } from '@/lib/haptics';
import {
  LAND_DOCUMENT_TYPES,
  OTHER_LAND_DOCUMENT_TYPE,
  customLandDocumentName,
  landDocumentNameFromDraft,
  landDocumentShowsArea,
  planMediaCopy,
  selectedLandDocumentType,
  shiftPickedOther,
} from '@/lib/plan-media-copy';
import { storagePublicUrl } from '@/lib/storage-url';
import { radius, spacing, useTheme } from '@/lib/theme';

/** String draft of a lib/inventory/floor-plans row (web parity). */
export interface FloorPlanDraft {
  floor: string;
  image: string;
  area_sqft: string;
  notes: string;
}

export const emptyFloorPlan: FloorPlanDraft = {
  floor: '',
  image: '',
  area_sqft: '',
  notes: '',
};

/**
 * Plan-media editor: floor drawings for built assets and survey/layout
 * sketches for land. Both use the same `floor_plans` JSON field and
 * `property-images` bucket so web and mobile render them identically.
 */
export function PropertyFloorPlans({
  plans,
  onChange,
  isLand = false,
}: {
  plans: FloorPlanDraft[];
  onChange: (next: FloorPlanDraft[]) => void;
  isLand?: boolean;
}) {
  const { colors, fonts: f } = useTheme();
  const [busyIdx, setBusyIdx] = useState<number | null>(null);
  const [pickedOther, setPickedOther] = useState<Map<number, string>>(
    () => new Map()
  );
  const { show, dialogProps } = useAppDialog();
  const copy = planMediaCopy(isLand);
  const imageKind = isLand ? 'land-sketch' : 'floor-plan';

  const update = (idx: number, key: keyof FloorPlanDraft, value: string) =>
    onChange(plans.map((p, i) => (i === idx ? { ...p, [key]: value } : p)));

  function chooseLandType(idx: number, type: string, floor: string) {
    const isOther = type === OTHER_LAND_DOCUMENT_TYPE;
    const wasOther =
      selectedLandDocumentType(floor, pickedOther.has(idx)) ===
      OTHER_LAND_DOCUMENT_TYPE;
    setPickedOther((prev) => {
      const next = new Map(prev);
      if (!isOther) next.delete(idx);
      else if (!next.has(idx))
        next.set(idx, wasOther ? customLandDocumentName(floor) : '');
      return next;
    });
    if (!(isOther && wasOther)) update(idx, 'floor', type);
  }

  function typeCustomName(idx: number, name: string) {
    setPickedOther((prev) => new Map(prev).set(idx, name));
    update(idx, 'floor', landDocumentNameFromDraft(name));
  }

  async function attach(idx: number) {
    if (busyIdx !== null) return;
    setBusyIdx(idx);
    haptic.tap();
    const outcome = await pickAndUploadFloorPlan(imageKind);
    setBusyIdx(null);
    if (outcome.status === 'uploaded') {
      update(idx, 'image', outcome.path);
      haptic.success();
    } else if (outcome.status === 'error') {
      haptic.warn();
      show({ title: outcome.title, message: outcome.message });
    }
  }

  async function addSketch() {
    if (busyIdx !== null) return;
    setBusyIdx(-1);
    haptic.tap();
    const outcome = await pickAndUploadFloorPlan('land-sketch');
    setBusyIdx(null);
    if (outcome.status === 'uploaded') {
      onChange([...plans, { ...emptyFloorPlan, image: outcome.path }]);
      haptic.success();
    } else if (outcome.status === 'error') {
      haptic.warn();
      show({ title: outcome.title, message: outcome.message });
    }
  }

  const field = {
    backgroundColor: colors.glass,
    borderColor: colors.glassBorder,
    color: colors.text,
    fontFamily: f.regular,
  };

  return (
    <View style={{ gap: spacing.sm }}>
      <View style={styles.head}>
        <SectionLabel text={copy.heading} />
        <Pressable
          onPress={() => {
            if (isLand) {
              void addSketch();
              return;
            }
            haptic.tap();
            onChange([...plans, { ...emptyFloorPlan }]);
          }}
          disabled={busyIdx !== null}
          accessibilityRole="button"
          accessibilityLabel={copy.addAction}
          style={styles.addBtn}
        >
          {busyIdx === -1 ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons name="add" size={15} color={colors.primary} />
          )}
          <Text
            style={{ fontSize: 12, fontFamily: f.bold, color: colors.primary }}
          >
            {copy.addAction}
          </Text>
        </Pressable>
      </View>

      {plans.map((plan, i) => (
        <View
          key={i}
          style={[
            styles.card,
            { backgroundColor: colors.glass, borderColor: colors.glassBorder },
          ]}
        >
          <View style={styles.row}>
            <Pressable
              onPress={() => attach(i)}
              accessibilityRole="button"
              accessibilityLabel={`Attach ${copy.uploadLabel.toLowerCase()} for ${copy.itemLabel.toLowerCase()} ${i + 1}`}
              style={[styles.thumb, { borderColor: colors.glassBorder }]}
            >
              {busyIdx === i ? (
                <ActivityIndicator color={colors.primary} />
              ) : plan.image && isPlanPdf(plan.image) ? (
                <View style={styles.pdfThumb}>
                  <Ionicons
                    name="document-text"
                    size={24}
                    color={colors.primary}
                  />
                  <Text
                    style={{
                      fontSize: 9,
                      fontFamily: f.bold,
                      color: colors.primary,
                    }}
                  >
                    PDF
                  </Text>
                </View>
              ) : plan.image ? (
                <Image
                  source={{ uri: storagePublicUrl(plan.image) }}
                  style={styles.thumbImg}
                  resizeMode="contain"
                />
              ) : (
                <Ionicons
                  name={isLand ? 'map-outline' : 'grid-outline'}
                  size={22}
                  color={colors.textMuted}
                />
              )}
            </Pressable>

            {isLand ? (
              <View style={{ flex: 1, gap: spacing.xs }}>
                <Text
                  style={{
                    fontSize: 11,
                    fontFamily: f.bold,
                    color: colors.textMuted,
                  }}
                >
                  {copy.nameLabel}
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6 }}
                  keyboardShouldPersistTaps="handled"
                >
                  {LAND_DOCUMENT_TYPES.map((type) => {
                    const active =
                      selectedLandDocumentType(
                        plan.floor,
                        pickedOther.has(i)
                      ) === type;
                    return (
                      <Pressable
                        key={type}
                        onPress={() => {
                          haptic.tap();
                          chooseLandType(i, type, plan.floor);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={`${type} for document ${i + 1}`}
                        style={[
                          styles.chip,
                          {
                            borderColor: active
                              ? colors.primary
                              : colors.glassBorder,
                            backgroundColor: active
                              ? colors.primarySoft
                              : 'transparent',
                          },
                        ]}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontFamily: active ? f.bold : f.regular,
                            color: active ? colors.primary : colors.text,
                          }}
                        >
                          {type}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                {selectedLandDocumentType(plan.floor, pickedOther.has(i)) ===
                OTHER_LAND_DOCUMENT_TYPE ? (
                  <ClearableTextInput
                    value={
                      pickedOther.get(i) ?? customLandDocumentName(plan.floor)
                    }
                    onChangeText={(v) => typeCustomName(i, v)}
                    placeholder={copy.namePlaceholder}
                    placeholderTextColor={colors.textMuted}
                    style={[styles.input, field]}
                  />
                ) : null}
                {landDocumentShowsArea(
                  selectedLandDocumentType(plan.floor, pickedOther.has(i)) ??
                    '',
                  plan.area_sqft
                ) ? (
                  <ClearableTextInput
                    value={plan.area_sqft}
                    onChangeText={(v) =>
                      update(i, 'area_sqft', v.replace(/[^0-9]/g, ''))
                    }
                    placeholder="Area (Sq.Ft.)"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="number-pad"
                    style={[styles.input, field]}
                  />
                ) : null}
              </View>
            ) : (
              <View style={{ flex: 1, gap: spacing.xs }}>
                <ClearableTextInput
                  value={plan.floor}
                  onChangeText={(v) => update(i, 'floor', v)}
                  placeholder={copy.namePlaceholder}
                  placeholderTextColor={colors.textMuted}
                  style={[styles.input, field]}
                />
                <ClearableTextInput
                  value={plan.area_sqft}
                  onChangeText={(v) =>
                    update(i, 'area_sqft', v.replace(/[^0-9]/g, ''))
                  }
                  placeholder="Area (Sq.Ft.)"
                  placeholderTextColor={colors.textMuted}
                  keyboardType="number-pad"
                  style={[styles.input, field]}
                />
              </View>
            )}

            <Pressable
              onPress={() => {
                haptic.tap();
                setPickedOther((prev) => shiftPickedOther(prev, i));
                onChange(plans.filter((_, idx) => idx !== i));
              }}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${copy.itemLabel.toLowerCase()} ${i + 1}`}
              style={{ padding: spacing.xs }}
            >
              <Ionicons
                name="trash-outline"
                size={16}
                color={colors.textMuted}
              />
            </Pressable>
          </View>

          <ClearableTextInput
            value={plan.notes}
            onChangeText={(v) => update(i, 'notes', v)}
            placeholder={copy.notesPlaceholder}
            placeholderTextColor={colors.textMuted}
            style={[styles.input, field]}
          />
        </View>
      ))}

      {plans.length === 0 ? (
        <Text
          style={{
            fontSize: 12,
            fontFamily: f.regular,
            color: colors.textMuted,
          }}
        >
          {copy.emptyText}
        </Text>
      ) : null}

      <AppDialog {...dialogProps} />
    </View>
  );
}

const styles = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  card: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  thumb: {
    width: 60,
    height: 60,
    borderWidth: 1,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  thumbImg: { width: '100%', height: '100%' },
  pdfThumb: { alignItems: 'center', gap: 2 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  input: {
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    fontSize: 13,
  },
});
