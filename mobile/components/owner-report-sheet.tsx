import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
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
import { ClearableTextInput, SectionLabel } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { fetchOwnerReport } from '@/lib/owner-report';
import { radius, spacing, useTheme } from '@/lib/theme';

export function OwnerReportSheet({
  onClose,
  propertyId,
}: {
  onClose: () => void;
  propertyId: string;
}) {
  const { colors, fonts: f } = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const {
    data: report,
    error,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ['owner-report', propertyId],
    queryFn: () => fetchOwnerReport(propertyId),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const message = draft ?? report?.message ?? '';
  const ownerName = report?.owner.name || 'the owner';

  function openWhatsApp() {
    const digits = (report?.owner.phone ?? '').replace(/\D/g, '');
    if (!digits) return;
    haptic.send();
    void Linking.openURL(
      `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
    );
    onClose();
  }

  async function copyMessage() {
    haptic.tap();
    await Clipboard.setStringAsync(message);
    setCopied(true);
  }

  async function sendFromOffice() {
    if (!report || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await apiFetch('/api/owners/details-request', {
        method: 'POST',
        body: JSON.stringify({
          contact_id: report.owner.contact_id,
          property_id: propertyId,
          message,
        }),
      });
      haptic.success();
      onClose();
    } catch (err) {
      haptic.warn();
      setSendError(
        err instanceof ApiError && err.status === 409
          ? `${ownerName} has not messaged the office number in the last 24 hours, so it cannot go from there. Use Send from my WhatsApp.`
          : friendlyError(err instanceof Error ? err.message : 'Could not send')
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <BottomSheet visible onClose={onClose} title="Report to owner">
      {report ? (
        <ScrollView
          style={sheetScrollArea}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            gap: spacing.md,
            paddingHorizontal: spacing.lg,
          }}
        >
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {[
              { label: 'Enquiries', value: report.enquiries },
              { label: 'Shortlisted', value: report.shortlisted },
              { label: 'Quotes', value: report.quotes.length },
            ].map((stat) => (
              <View
                key={stat.label}
                style={[
                  styles.stat,
                  {
                    backgroundColor: colors.glass,
                    borderColor: colors.glassBorder,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 20,
                    fontFamily: f.bold,
                    color: colors.text,
                  }}
                >
                  {stat.value}
                </Text>
                <Text style={{ fontSize: 11.5, color: colors.textMuted }}>
                  {stat.label}
                </Text>
              </View>
            ))}
          </View>
          {report.quotes.length === 0 ? (
            <Text style={{ fontSize: 12, color: colors.textMuted }}>
              No quotes recorded. Tap Quote on an enquired contact to add what
              they offered.
            </Text>
          ) : null}

          <SectionLabel text="Message — tap to edit" />
          <ClearableTextInput
            multiline
            scrollEnabled={false}
            value={message}
            onChangeText={(text) => {
              setDraft(text);
              setCopied(false);
            }}
            accessibilityLabel="Report to owner"
            style={[
              styles.draft,
              {
                backgroundColor: colors.surfaceRaised,
                borderColor: colors.border,
                color: colors.text,
              },
            ]}
          />
          <Text style={{ fontSize: 11, color: colors.textMuted }}>
            Buyer names and numbers are left out.
          </Text>

          {sendError ? (
            <Text style={{ fontSize: 12.5, color: colors.text }}>
              {sendError}
            </Text>
          ) : null}

          <Pressable
            onPress={openWhatsApp}
            disabled={!message.trim()}
            accessibilityRole="button"
            accessibilityLabel={`Send the report to ${ownerName} from my own WhatsApp`}
            style={[
              styles.action,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.primary,
              },
              !message.trim() && { opacity: 0.4 },
            ]}
          >
            <Ionicons name="logo-whatsapp" size={18} color={colors.primary} />
            <Text
              style={{
                fontSize: 14,
                fontFamily: f.bold,
                color: colors.primary,
              }}
            >
              Send from my WhatsApp
            </Text>
          </Pressable>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Pressable
              onPress={() => void copyMessage()}
              accessibilityRole="button"
              accessibilityLabel="Copy the report"
              style={[
                styles.action,
                {
                  flex: 1,
                  backgroundColor: colors.glass,
                  borderColor: colors.glassBorder,
                },
              ]}
            >
              <Ionicons
                name={copied ? 'checkmark' : 'copy-outline'}
                size={16}
                color={copied ? colors.success : colors.primary}
              />
              <Text
                style={{
                  fontSize: 12.5,
                  fontFamily: f.semibold,
                  color: colors.text,
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void sendFromOffice()}
              disabled={sending || !message.trim()}
              accessibilityRole="button"
              accessibilityLabel="Send the report from the office number"
              accessibilityState={{ disabled: sending, busy: sending }}
              style={[
                styles.action,
                {
                  flex: 1,
                  backgroundColor: colors.glass,
                  borderColor: colors.glassBorder,
                },
              ]}
            >
              {sending ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons name="send" size={16} color={colors.primary} />
              )}
              <Text
                style={{
                  fontSize: 12.5,
                  fontFamily: f.semibold,
                  color: colors.text,
                }}
              >
                From office
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      ) : error && !isFetching ? (
        <View style={{ gap: spacing.md, paddingHorizontal: spacing.lg }}>
          <Text style={{ fontSize: 13.5, color: colors.text }}>
            {friendlyError(error.message)}
          </Text>
          <Pressable
            onPress={() => void refetch()}
            accessibilityRole="button"
            style={[
              styles.action,
              {
                backgroundColor: colors.glass,
                borderColor: colors.glassBorder,
              },
            ]}
          >
            <Text style={{ fontFamily: f.semibold, color: colors.primary }}>
              Try again
            </Text>
          </Pressable>
        </View>
      ) : (
        <ActivityIndicator color={colors.primary} />
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  stat: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
  },
  draft: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: 13,
    lineHeight: 19,
    minHeight: 180,
    textAlignVertical: 'top',
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
  },
});
