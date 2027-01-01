import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import { File, Paths } from 'expo-file-system';
import { Stack } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { LoadErrorState } from '@/components/load-error';
import { ConvoRealLoader } from '@/components/loader';
import { OptionSheet } from '@/components/option-sheet';
import {
  Banner,
  PrimaryButton,
  SectionLabel,
  TextField,
} from '@/components/ui';
import { ApiError, authHeaders } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import {
  fetchBillingDetails,
  fetchGstInvoices,
  gstInvoicePdfUrl,
  saveBillingDetails,
} from '@/lib/billing-details-api';
import { haptic } from '@/lib/haptics';
import { queryClient } from '@/lib/query';
import { radius, spacing, useTheme } from '@/lib/theme';
import {
  OUTSIDE_INDIA,
  billingDetailsFormFrom,
  readBillingDetailsForm,
  type BillingDetails,
  type BillingDetailsForm,
} from '@shared/lib/invoices/billing-details';
import type { BillingInvoiceSummary } from '@shared/lib/invoices/billing-invoice';
import { GST_STATE_CODES, stateNameForCode } from '@shared/lib/invoices/gst';

const TITLE = 'Billing details';
const DETAILS_KEY = ['account', 'billing-details'];
const INVOICES_KEY = ['account', 'gst-invoices'];
const OUTSIDE_LABEL = 'Outside India';
const STATE_OPTIONS = [
  { options: [...GST_STATE_CODES.map(({ name }) => name), OUTSIDE_LABEL] },
];

const stateLabel = (state: string) =>
  state === OUTSIDE_INDIA ? OUTSIDE_LABEL : stateNameForCode(state);

const stateFrom = (label: string) =>
  label === OUTSIDE_LABEL
    ? OUTSIDE_INDIA
    : (GST_STATE_CODES.find(({ name }) => name === label)?.code ?? '');

export default function BillingDetailsScreen() {
  const { colors } = useTheme();
  const isOwner = useAuthStore((s) => s.profile?.account_role === 'owner');
  const details = useQuery({
    queryKey: DETAILS_KEY,
    queryFn: fetchBillingDetails,
    enabled: isOwner,
  });

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: true, title: TITLE }} />
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        {!isOwner ? (
          <Text style={[styles.body, { color: colors.textMuted }]}>
            Only the workspace owner can see and change the billing details.
          </Text>
        ) : details.isPending ? (
          <ConvoRealLoader style={styles.loader} />
        ) : details.isError ? (
          <LoadErrorState
            title="Couldn’t load your billing details"
            onRetry={() => void details.refetch()}
          />
        ) : (
          <>
            <DetailsForm details={details.data} />
            <GstInvoices />
          </>
        )}
      </ScrollView>
    </View>
  );
}

function GstInvoices() {
  const { colors } = useTheme();
  const dialog = useAppDialog();
  const [opening, setOpening] = useState<string | null>(null);
  const invoices = useQuery({
    queryKey: INVOICES_KEY,
    queryFn: fetchGstInvoices,
  });

  async function share(invoice: BillingInvoiceSummary) {
    setOpening(invoice.id);
    try {
      const file = await File.downloadFileAsync(
        gstInvoicePdfUrl(invoice.id),
        new File(Paths.cache, `gst-invoice-${invoice.id}.pdf`),
        { headers: await authHeaders(), idempotent: true }
      );
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf' });
      }
    } catch {
      dialog.show({
        title: 'Could not open the invoice',
        message: 'Check your connection and try again.',
      });
    } finally {
      setOpening(null);
    }
  }

  if (invoices.isError) {
    return (
      <LoadErrorState
        title="Couldn’t load your GST invoices"
        onRetry={() => void invoices.refetch()}
      />
    );
  }
  if (!invoices.data?.length) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <SectionLabel text="GST invoices" style={{ color: colors.textMuted }} />
      {invoices.data.map((invoice) => (
        <Pressable
          key={invoice.id}
          onPress={() => void share(invoice)}
          disabled={opening !== null}
          accessibilityRole="button"
          accessibilityLabel={`Open invoice ${invoice.invoice_number}`}
          style={[
            styles.invoice,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, color: colors.text }}>
              {invoice.invoice_number}
            </Text>
            <Text style={[styles.body, { color: colors.textMuted }]}>
              {invoice.invoice_date.split('-').reverse().join('/')} ·{' '}
              {invoice.description}
            </Text>
          </View>
          <Text style={{ fontSize: 15, color: colors.text }}>
            ₹{(invoice.total / 100).toLocaleString('en-IN')}
          </Text>
          {opening === invoice.id ? (
            <ConvoRealLoader />
          ) : (
            <Ionicons name="share-outline" size={18} color={colors.textFaint} />
          )}
        </Pressable>
      ))}
      <AppDialog {...dialog.dialogProps} />
    </View>
  );
}

function DetailsForm({ details }: { details: BillingDetails | null }) {
  const { colors } = useTheme();
  const [form, setForm] = useState(() => billingDetailsFormFrom(details));
  const [picking, setPicking] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const read = readBillingDetailsForm(form);
      if ('error' in read) throw new ApiError(400, read.error);
      return saveBillingDetails(read.details);
    },
    onSuccess: (saved) => {
      haptic.success();
      queryClient.setQueryData(DETAILS_KEY, saved);
      setForm(billingDetailsFormFrom(saved));
    },
    onError: () => haptic.warn(),
  });

  const set = (key: keyof BillingDetailsForm) => (value: string) => {
    save.reset();
    setForm((prev) => ({ ...prev, [key]: value }));
  };
  const state = stateLabel(form.state);

  return (
    <>
      <Text style={[styles.body, { color: colors.textMuted }]}>
        Who your workspace is billed as by ConvoReal. Separate from the agency
        details printed on invoices you send your clients.
      </Text>

      <TextField
        label="Billing name"
        value={form.name}
        onChangeText={set('name')}
      />
      <Text style={[styles.hint, { color: colors.textFaint }]}>
        Your firm’s registered name, or your own name if you pay as an
        individual.
      </Text>
      <TextField
        label="Address (one line per row)"
        value={form.address}
        onChangeText={set('address')}
        multiline
      />
      <Text style={[styles.hint, { color: colors.textFaint }]}>
        Include the city and PIN code.
      </Text>

      <View style={{ gap: spacing.sm }}>
        <SectionLabel text="State" style={{ color: colors.textMuted }} />
        <Pressable
          onPress={() => setPicking(true)}
          accessibilityRole="button"
          accessibilityLabel={`State: ${state || 'not chosen'}`}
          style={[
            styles.select,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text
            style={{
              flex: 1,
              fontSize: 15,
              color: state ? colors.text : colors.textFaint,
            }}
          >
            {state || 'Choose a State'}
          </Text>
          <Ionicons name="chevron-down" size={18} color={colors.textFaint} />
        </Pressable>
      </View>

      {form.state === OUTSIDE_INDIA ? (
        <TextField
          label="Country"
          value={form.country}
          onChangeText={set('country')}
        />
      ) : (
        <TextField
          label="GSTIN (optional)"
          value={form.gstin}
          onChangeText={set('gstin')}
          autoCapitalize="characters"
          autoCorrect={false}
        />
      )}

      {save.isSuccess ? (
        <Banner kind="success" text="Billing details saved." />
      ) : null}
      {save.error ? (
        <Banner
          kind="error"
          text={
            save.error instanceof ApiError
              ? save.error.message
              : 'Could not save your billing details. Please try again.'
          }
        />
      ) : null}
      <PrimaryButton
        label="Save billing details"
        onPress={() => save.mutate()}
        busy={save.isPending}
      />

      <OptionSheet
        visible={picking}
        onClose={() => setPicking(false)}
        title="State"
        groups={STATE_OPTIONS}
        selected={state ? [state] : []}
        onChange={(next) => set('state')(stateFrom(next[0] ?? ''))}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, gap: spacing.md },
  body: { fontSize: 13, lineHeight: 19 },
  hint: { fontSize: 12, lineHeight: 17, marginTop: -4 },
  invoice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: 14,
  },
  loader: { alignSelf: 'center', paddingVertical: spacing.xl },
  select: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: 14,
  },
});
