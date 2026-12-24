import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { ClearableTextInput } from '@/components/ui';
import { BottomSheet } from '@/components/sheet';
import { BUDGET_UNIT_OPTIONS, budgetToRupees } from '@/lib/budget-amount';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { saveBuyerQuote } from '@/lib/owner-report';
import { radius, spacing, useTheme } from '@/lib/theme';
import { quoteInput } from '@shared/lib/owners/report-rules';

export function BuyerQuoteSheet({
  onClose,
  onSaved,
  propertyId,
  contactId,
  contactName,
  currentAmount,
}: {
  onClose: () => void;
  onSaved: () => void;
  propertyId: string;
  contactId: string;
  contactName: string;
  currentAmount: number | null;
}) {
  const { colors, fonts: f } = useTheme();
  const initial = quoteInput(currentAmount);
  const [amount, setAmount] = useState(initial.amount);
  const [unit, setUnit] = useState(initial.unit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(value: number | null) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await saveBuyerQuote(propertyId, contactId, value);
      haptic.success();
      onSaved();
      onClose();
    } catch (err) {
      haptic.warn();
      setError(
        friendlyError(err instanceof Error ? err.message : 'Could not save')
      );
    } finally {
      setSaving(false);
    }
  }

  function submit() {
    const rupees = budgetToRupees(amount, unit);
    if (!rupees) {
      setError('Enter the amount they quoted.');
      return;
    }
    void save(rupees);
  }

  return (
    <BottomSheet visible onClose={onClose} title={`Quote from ${contactName}`}>
      <View style={{ gap: spacing.md }}>
        <ClearableTextInput
          autoFocus
          keyboardType="decimal-pad"
          value={amount}
          onChangeText={setAmount}
          placeholder="Amount they offered"
          placeholderTextColor={colors.textFaint}
          accessibilityLabel="Quoted amount"
          style={[
            styles.input,
            {
              backgroundColor: colors.surfaceRaised,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
        />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {BUDGET_UNIT_OPTIONS.map((option) => (
            <Pressable
              key={option.value}
              onPress={() => {
                haptic.tap();
                setUnit(option.value);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: unit === option.value }}
              style={[
                styles.button,
                {
                  backgroundColor:
                    unit === option.value ? colors.primarySoft : colors.glass,
                  borderColor:
                    unit === option.value ? colors.primary : colors.glassBorder,
                },
              ]}
            >
              <Text style={{ fontFamily: f.semibold, color: colors.text }}>
                {option.label}
              </Text>
            </Pressable>
          ))}
        </View>
        {error ? (
          <Text style={{ fontSize: 12.5, color: colors.text }}>{error}</Text>
        ) : null}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {currentAmount !== null ? (
            <Pressable
              onPress={() => void save(null)}
              disabled={saving}
              accessibilityRole="button"
              style={[
                styles.button,
                {
                  backgroundColor: colors.glass,
                  borderColor: colors.glassBorder,
                },
              ]}
            >
              <Text style={{ fontFamily: f.semibold, color: colors.textMuted }}>
                Remove
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={submit}
            disabled={saving}
            accessibilityRole="button"
            accessibilityState={{ disabled: saving, busy: saving }}
            style={[
              styles.button,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.primary,
              },
            ]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text style={{ fontFamily: f.bold, color: colors.primary }}>
                Save quote
              </Text>
            )}
          </Pressable>
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: 16,
  },
  button: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
  },
});
