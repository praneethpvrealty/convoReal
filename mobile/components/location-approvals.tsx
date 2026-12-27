import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { SectionLabel } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { chatListTime } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { queryClient } from '@/lib/query';
import { radius, spacing, useTheme } from '@/lib/theme';
import {
  canDecideLocationRequest,
  canResendReveal,
  isUndeliveredReveal,
  locationApprovalStatus,
  splitLocationApprovals,
  type LocationApprovalTone,
} from '@shared/lib/dashboard/approval-order';

interface LocationApprovalRow {
  id: string;
  property_id: string;
  property_title: string;
  property_code: string | null;
  requester_name: string;
  requester_phone: string;
  identity_protected: boolean;
  via_contact_name: string | null;
  status: string;
  pending_consent_contact_name: string | null;
  stalled_contact_name: string | null;
  share_sent_at: string | null;
  created_at: string;
}

export const LOCATION_APPROVALS_QUERY_KEY = 'location-approvals';

/** Guarded-location reveal requests with inline Approve/Reject —
 *  the mobile arm of the web dashboard's approvals panel. Hidden
 *  when the account has no requests. */
export function LocationApprovals() {
  const { colors, fonts: f } = useTheme();
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [showApproved, setShowApproved] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const { show, dialogProps } = useAppDialog();

  const { data } = useQuery({
    queryKey: [LOCATION_APPROVALS_QUERY_KEY],
    staleTime: 30_000,
    queryFn: () =>
      apiFetch<{ data: LocationApprovalRow[] }>(
        '/api/location-requests?limit=10'
      ),
  });
  const rows = data?.data ?? [];
  if (rows.length === 0) return null;
  const { open, closed, approved } = splitLocationApprovals(rows);

  const act = async (
    row: LocationApprovalRow,
    action: 'approve' | 'reject' | 'reask' | 'resend'
  ) => {
    haptic.tap();
    setProcessingId(row.id);
    try {
      const res = await apiFetch<{ reveal_sent?: boolean }>(
        `/api/properties/${row.property_id}/location-requests`,
        {
          method: 'PATCH',
          body: JSON.stringify({ request_id: row.id, action }),
        }
      );
      if (
        (action === 'approve' || action === 'resend') &&
        res?.reveal_sent === false
      ) {
        haptic.warn();
        show({
          title: 'Link not delivered',
          message:
            'WhatsApp could not deliver the location link. Try Send link now in a moment, or share the location yourself.',
        });
      } else {
        haptic.success();
      }
      await queryClient.invalidateQueries({
        queryKey: [LOCATION_APPROVALS_QUERY_KEY],
      });
    } catch (err) {
      haptic.warn();
      show({
        title:
          action === 'approve'
            ? 'Approval failed'
            : action === 'reask'
              ? 'Could not ask again'
              : action === 'resend'
                ? 'Could not send the link'
                : 'Rejection failed',
        message: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setProcessingId(null);
    }
  };

  const toneColor: Record<LocationApprovalTone, string> = {
    decide: colors.danger,
    stalled: colors.danger,
    wait: colors.primary,
    ok: colors.primary,
    muted: colors.textMuted,
  };

  const renderRow = (row: LocationApprovalRow) => {
    const s = locationApprovalStatus(row);
    const actionable = canDecideLocationRequest(row);
    return (
      <View
        key={row.id}
        style={[
          styles.card,
          {
            backgroundColor: colors.glass,
            borderColor: colors.glassBorder,
          },
        ]}
      >
        <View style={styles.head}>
          <Ionicons name="location-outline" size={17} color={colors.primary} />
          <Text
            style={{
              flex: 1,
              fontSize: 14,
              fontFamily: f.bold,
              color: colors.text,
            }}
            numberOfLines={1}
          >
            {row.property_title}
            {row.property_code ? `  ·  ${row.property_code}` : ''}
          </Text>
          <Text style={{ fontSize: 11, color: colors.textFaint }}>
            {chatListTime(row.created_at)}
          </Text>
        </View>
        <View style={styles.head}>
          <Ionicons name="person-outline" size={13} color={colors.textMuted} />
          <Text
            style={{ flex: 1, fontSize: 12.5, color: colors.textMuted }}
            numberOfLines={1}
          >
            {row.requester_name} · {row.requester_phone}
            {row.identity_protected ? '  🔒' : ''}
          </Text>
        </View>
        <Text
          style={{
            fontSize: 12,
            fontFamily: f.bold,
            color: toneColor[s.tone],
          }}
        >
          {s.text}
          {row.via_contact_name ? `  ·  via ${row.via_contact_name}` : ''}
        </Text>
        {actionable ? (
          <View style={styles.actions}>
            <Pressable
              onPress={() => act(row, 'approve')}
              disabled={processingId === row.id}
              accessibilityRole="button"
              accessibilityLabel={`Approve location request for ${row.property_title}`}
              style={({ pressed }) => [
                styles.button,
                {
                  backgroundColor: colors.primary,
                  opacity: processingId === row.id ? 0.5 : pressed ? 0.8 : 1,
                },
              ]}
            >
              <Ionicons name="checkmark" size={15} color={colors.onPrimary} />
              <Text
                style={[
                  styles.buttonText,
                  { fontFamily: f.bold, color: colors.onPrimary },
                ]}
              >
                Approve
              </Text>
            </Pressable>
            <Pressable
              onPress={() => act(row, 'reject')}
              disabled={processingId === row.id}
              accessibilityRole="button"
              accessibilityLabel={`Reject location request for ${row.property_title}`}
              style={({ pressed }) => [
                styles.button,
                styles.rejectButton,
                {
                  borderColor: colors.danger,
                  opacity: processingId === row.id ? 0.5 : pressed ? 0.8 : 1,
                },
              ]}
            >
              <Ionicons name="close" size={15} color={colors.danger} />
              <Text
                style={[
                  styles.buttonText,
                  { color: colors.danger, fontFamily: f.bold },
                ]}
              >
                Reject
              </Text>
            </Pressable>
          </View>
        ) : null}
        {canResendReveal(row) ? (
          <Pressable
            onPress={() => act(row, 'resend')}
            disabled={processingId === row.id}
            accessibilityRole="button"
            accessibilityLabel={`Send the location link for ${row.property_title} again`}
            style={({ pressed }) => [
              styles.button,
              styles.rejectButton,
              {
                flex: 0,
                borderColor: colors.primary,
                opacity: processingId === row.id ? 0.5 : pressed ? 0.8 : 1,
              },
            ]}
          >
            <Ionicons name="send-outline" size={14} color={colors.primary} />
            <Text
              style={[
                styles.buttonText,
                { fontFamily: f.bold, color: colors.primary },
              ]}
            >
              {isUndeliveredReveal(row) ? 'Send link now' : 'Resend link'}
            </Text>
          </Pressable>
        ) : null}
        {actionable && row.stalled_contact_name ? (
          <Pressable
            onPress={() => act(row, 'reask')}
            disabled={processingId === row.id}
            accessibilityRole="button"
            accessibilityLabel={`Ask ${row.stalled_contact_name} again`}
            style={({ pressed }) => [
              styles.button,
              styles.rejectButton,
              {
                flex: 0,
                borderColor: colors.primary,
                opacity: processingId === row.id ? 0.5 : pressed ? 0.8 : 1,
              },
            ]}
          >
            <Ionicons name="send-outline" size={14} color={colors.primary} />
            <Text
              style={[
                styles.buttonText,
                { fontFamily: f.bold, color: colors.primary },
              ]}
            >
              Ask {row.stalled_contact_name} again
            </Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  return (
    <View style={{ gap: spacing.sm }}>
      <SectionLabel text="Location approvals" />
      {open.map(renderRow)}
      {approved.length > 0 ? (
        <Pressable
          onPress={() => setShowApproved((v) => !v)}
          accessibilityRole="button"
          accessibilityState={{ expanded: showApproved }}
          style={styles.disclosure}
        >
          <Ionicons
            name={showApproved ? 'chevron-down' : 'chevron-forward'}
            size={14}
            color={colors.textMuted}
          />
          <Text
            style={{
              fontSize: 12.5,
              fontFamily: f.bold,
              color: colors.textMuted,
            }}
          >
            Recently approved ({approved.length})
          </Text>
        </Pressable>
      ) : null}
      {showApproved ? approved.map(renderRow) : null}
      {closed.length > 0 ? (
        <Pressable
          onPress={() => setShowClosed((v) => !v)}
          accessibilityRole="button"
          accessibilityState={{ expanded: showClosed }}
          style={styles.disclosure}
        >
          <Ionicons
            name={showClosed ? 'chevron-down' : 'chevron-forward'}
            size={14}
            color={colors.textMuted}
          />
          <Text
            style={{
              fontSize: 12.5,
              fontFamily: f.bold,
              color: colors.textMuted,
            }}
          >
            Closed ({closed.length})
          </Text>
        </Pressable>
      ) : null}
      {showClosed ? closed.map(renderRow) : null}
      <AppDialog {...dialogProps} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: 6,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: 2 },
  button: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: radius.md,
    paddingVertical: 8,
  },
  rejectButton: { backgroundColor: 'transparent', borderWidth: 1 },
  disclosure: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
  },
  buttonText: { fontSize: 13 },
});
