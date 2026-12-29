import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { AppDialog, useAppDialog } from '@/components/app-dialog';
import { ChoiceChip, TextField } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { haptic } from '@/lib/haptics';
import { sendReport, type ReportTarget } from '@/lib/moderation-api';
import { spacing, useTheme } from '@/lib/theme';
import {
  REPORT_DETAILS_MAX,
  REPORT_REASONS,
  REPORT_SHARED_NOTICE,
  reportSentMessage,
  type ReportReason,
} from '@shared/lib/moderation/report-reasons';

interface ReportDialogProps {
  title: string;
  target: ReportTarget | null;
  onClose: () => void;
}

export function ReportDialog({ title, target, onClose }: ReportDialogProps) {
  const { colors } = useTheme();
  const { show, dialogProps } = useAppDialog();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);

  function finish() {
    setReason(null);
    setDetails('');
    onClose();
  }

  async function send() {
    if (!target || !reason || sending) return;
    setSending(true);
    try {
      const reference = await sendReport(target, reason, details);
      haptic.success();
      finish();
      show({ title: 'Report sent', message: reportSentMessage(reference) });
    } catch (e) {
      haptic.warn();
      finish();
      show({
        title: 'Could not send the report',
        message: friendlyError(e instanceof Error ? e.message : 'Try again.'),
      });
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <AppDialog
        visible={target !== null}
        title={title}
        onClose={sending ? () => {} : finish}
        actions={[
          { label: 'Cancel', variant: 'muted', onPress: finish },
          ...(reason
            ? [
                {
                  label: sending ? 'Sending…' : 'Send report',
                  variant: 'primary' as const,
                  onPress: () => void send(),
                },
              ]
            : []),
        ]}
      >
        <ScrollView
          style={{ flexGrow: 0, flexShrink: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ gap: spacing.md }}>
            <Text style={{ fontSize: 13.5, color: colors.textMuted }}>
              {REPORT_SHARED_NOTICE}
            </Text>
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: spacing.sm,
              }}
            >
              {REPORT_REASONS.map((option) => (
                <ChoiceChip
                  key={option.value}
                  label={option.label}
                  selected={reason === option.value}
                  onPress={() => setReason(option.value)}
                />
              ))}
            </View>
            <TextField
              label="DETAILS (OPTIONAL)"
              value={details}
              onChangeText={setDetails}
              maxLength={REPORT_DETAILS_MAX}
              multiline
              style={{ minHeight: 80 }}
            />
          </View>
        </ScrollView>
      </AppDialog>
      <AppDialog {...dialogProps} />
    </>
  );
}
