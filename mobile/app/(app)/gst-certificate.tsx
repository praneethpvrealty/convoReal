import { useMutation, useQuery } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { Stack } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { showAppDialog } from '@/components/app-dialog';
import { ConvoRealLoader } from '@/components/loader';
import {
  Banner,
  PrimaryButton,
  SectionLabel,
  TextField,
} from '@/components/ui';
import { ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import {
  agencyTaxFormFrom,
  agencyTaxPatch,
  fillAgencyTaxForm,
  gstinStateName,
  isAgencyTaxFormChanged,
  type AgencyTaxForm,
} from '@/lib/gst-certificate';
import {
  fetchAgencyTaxSettings,
  fetchGstCertificate,
  removeGstCertificate,
  saveAgencyTaxDetails,
  uploadGstCertificate,
} from '@/lib/gst-certificate-api';
import { haptic } from '@/lib/haptics';
import { isWorkspaceAdmin } from '@/lib/menu';
import { queryClient } from '@/lib/query';
import { radius, spacing, useTheme } from '@/lib/theme';
import {
  gstCertificateDetailRows,
  hasGstCertificateDetails,
} from '@shared/lib/invoices/gst-certificate';

const TITLE = 'GST certificate';
const CERTIFICATE_KEY = ['account', 'gst-certificate'];
const SETTINGS_KEY = ['account', 'agency-tax-settings'];

function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : 'Something went wrong';
}

export default function GstCertificateScreen() {
  const { colors, fonts: f } = useTheme();
  const profile = useAuthStore((state) => state.profile);
  const canManage = isWorkspaceAdmin(profile);
  const [draft, setDraft] = useState<AgencyTaxForm | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const certificate = useQuery({
    queryKey: CERTIFICATE_KEY,
    queryFn: fetchGstCertificate,
    enabled: canManage,
  });
  const settings = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: fetchAgencyTaxSettings,
    enabled: canManage,
  });

  const form = draft ?? agencyTaxFormFrom(settings.data);

  const succeed = (text: string) => {
    haptic.success();
    setError(null);
    setNotice(text);
  };
  const fail = (err: unknown) => {
    haptic.warn();
    setNotice(null);
    setError(errorText(err));
  };

  const upload = useMutation({
    mutationFn: uploadGstCertificate,
    onSuccess: (result) => {
      queryClient.setQueryData(CERTIFICATE_KEY, result.certificate);
      succeed(result.read.message);
    },
    onError: fail,
  });

  const remove = useMutation({
    mutationFn: removeGstCertificate,
    onSuccess: (result) => {
      queryClient.setQueryData(CERTIFICATE_KEY, result);
      succeed('GST certificate removed. Your agency details are kept.');
    },
    onError: fail,
  });

  const save = useMutation({
    mutationFn: () => saveAgencyTaxDetails(agencyTaxPatch(form)),
    onSuccess: (result) => {
      queryClient.setQueryData(SETTINGS_KEY, result);
      setDraft(null);
      succeed('Agency details saved. New invoices print them.');
    },
    onError: fail,
  });

  async function pick() {
    const picked = await DocumentPicker.getDocumentAsync({
      type: ['application/pdf', 'image/*'],
      copyToCacheDirectory: true,
    });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    upload.mutate({
      uri: asset.uri,
      name: asset.name || 'gst-certificate',
      mimeType: asset.mimeType || 'application/octet-stream',
    });
  }

  async function view() {
    try {
      const fresh = await fetchGstCertificate();
      queryClient.setQueryData(CERTIFICATE_KEY, fresh);
      if (fresh.url) await WebBrowser.openBrowserAsync(fresh.url);
    } catch (err) {
      fail(err);
    }
  }

  function confirmRemove() {
    showAppDialog({
      title: 'Remove the GST certificate?',
      message:
        'The stored file is deleted. The agency details you have saved stay as they are.',
      actions: [
        { label: 'Cancel', variant: 'muted', onPress: () => {} },
        {
          label: 'Remove',
          variant: 'destructive',
          onPress: () => remove.mutate(),
        },
      ],
    });
  }

  if (!canManage) {
    return (
      <View style={{ flex: 1 }}>
        <Stack.Screen options={{ headerShown: true, title: TITLE }} />
        <View style={styles.container}>
          <Text style={[styles.body, { color: colors.textMuted }]}>
            Only owners and admins can manage the GST certificate and agency
            details.
          </Text>
        </View>
      </View>
    );
  }

  const file = certificate.data;
  const details = hasGstCertificateDetails(file?.details) ? file.details : null;
  const state = gstinStateName(form.gstin) ?? settings.data?.state_name;
  const set = (key: keyof AgencyTaxForm) => (value: string) =>
    setDraft({ ...form, [key]: value });

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: true, title: TITLE }} />
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[styles.body, { color: colors.textMuted }]}>
          Upload your GST registration certificate as a PDF or photo, up to 4
          MB. ConvoReal keeps it with your agency details and reads the firm
          name, address and GSTIN for you to check.
        </Text>

        {notice ? <Banner kind="success" text={notice} /> : null}
        {error ? <Banner kind="error" text={error} /> : null}

        <SectionLabel text="CERTIFICATE" />
        {certificate.isLoading || settings.isLoading ? (
          <View style={styles.centered}>
            <ConvoRealLoader />
          </View>
        ) : certificate.error || settings.error ? (
          <Banner
            kind="error"
            text={errorText(certificate.error ?? settings.error)}
          />
        ) : (
          <>
            {file?.url ? (
              <View
                style={[
                  styles.box,
                  styles.row,
                  {
                    borderColor: colors.border,
                    backgroundColor: colors.surface,
                  },
                ]}
              >
                <Pressable
                  onPress={view}
                  accessibilityRole="link"
                  accessibilityLabel="View the GST certificate"
                  style={{ flex: 1 }}
                >
                  <Text
                    numberOfLines={1}
                    style={{ color: colors.primary, fontFamily: f.semibold }}
                  >
                    {file.name || 'View certificate'}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={confirmRemove}
                  disabled={remove.isPending || upload.isPending}
                  accessibilityRole="button"
                  accessibilityLabel="Remove the GST certificate"
                  hitSlop={8}
                >
                  <Text
                    style={{ color: colors.danger, fontFamily: f.semibold }}
                  >
                    Remove
                  </Text>
                </Pressable>
              </View>
            ) : null}
            <PrimaryButton
              label={file?.url ? 'Replace certificate' : 'Upload certificate'}
              icon="cloud-upload-outline"
              onPress={pick}
              busy={upload.isPending}
              disabled={remove.isPending}
            />

            {details ? (
              <View
                style={[
                  styles.box,
                  {
                    borderColor: colors.border,
                    backgroundColor: colors.surface,
                    gap: spacing.sm,
                  },
                ]}
              >
                <Text style={{ color: colors.text, fontFamily: f.semibold }}>
                  Read from the certificate
                </Text>
                {gstCertificateDetailRows(details).map((row) => (
                  <View key={row.label}>
                    <Text style={{ fontSize: 11, color: colors.textFaint }}>
                      {row.label}
                    </Text>
                    <Text style={{ fontSize: 13, color: colors.text }}>
                      {row.value}
                    </Text>
                  </View>
                ))}
                <Pressable
                  onPress={() => {
                    setDraft(fillAgencyTaxForm(form, details));
                    succeed(
                      'Filled in from the certificate. Check the details, then save.'
                    );
                  }}
                  accessibilityRole="button"
                  hitSlop={8}
                >
                  <Text
                    style={{ color: colors.primary, fontFamily: f.semibold }}
                  >
                    Use these details
                  </Text>
                </Pressable>
              </View>
            ) : null}

            <SectionLabel text="AGENCY DETAILS ON INVOICES" />
            <TextField
              label="Firm name"
              value={form.legalName}
              onChangeText={set('legalName')}
            />
            <TextField
              label="Address (one line per row)"
              value={form.address}
              onChangeText={set('address')}
              multiline
            />
            <TextField
              label="GSTIN"
              value={form.gstin}
              onChangeText={set('gstin')}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <TextField
              label="PAN"
              value={form.pan}
              onChangeText={set('pan')}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            {state ? (
              <Text style={[styles.body, { color: colors.textMuted }]}>
                State: {state}
              </Text>
            ) : null}
            <Text style={[styles.body, { color: colors.textFaint }]}>
              Nothing changes on your invoices until you save. Bank details,
              numbering and the signature are set on the desktop web, in
              Settings.
            </Text>
            <PrimaryButton
              label="Save agency details"
              onPress={() => save.mutate()}
              busy={save.isPending}
              disabled={!isAgencyTaxFormChanged(form, settings.data)}
            />
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, gap: spacing.md },
  body: { fontSize: 13, lineHeight: 19 },
  box: { borderWidth: 1, borderRadius: radius.md, padding: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  centered: { alignItems: 'center', paddingVertical: spacing.xl },
});
