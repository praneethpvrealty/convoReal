import { useMutation, useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { showAppDialog } from '@/components/app-dialog';
import { ConvoRealLoader } from '@/components/loader';
import { Banner, PrimaryButton, SectionLabel, Tag } from '@/components/ui';
import { apiBase, apiFetch, ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import { formatConnectedWhen, type ConnectedApp } from '@/lib/connected-apps';
import { haptic } from '@/lib/haptics';
import { queryClient } from '@/lib/query';
import { radius, spacing, useTheme } from '@/lib/theme';

const QUERY_KEY = ['account', 'connected-apps'];

async function fetchApps(): Promise<ConnectedApp[]> {
  const body = await apiFetch<{ data: ConnectedApp[] }>(
    '/api/account/connected-apps'
  );
  return body.data ?? [];
}

function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : 'Something went wrong';
}

export default function ConnectedAppsScreen() {
  const { colors, fonts: f } = useTheme();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connectorUrl = `${apiBase()}/api/mcp`;

  const profile = useAuthStore((state) => state.profile);
  const canManage = profile?.org_role
    ? profile.org_role === 'org_manager' || profile.org_role === 'org_leader'
    : profile?.account_role === 'owner' || profile?.account_role === 'admin';

  const apps = useQuery({
    queryKey: QUERY_KEY,
    queryFn: fetchApps,
    enabled: canManage,
  });

  const disconnect = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/account/connected-apps/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      haptic.success();
      setError(null);
      setNotice('Disconnected. The app loses access on its next request.');
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (err) => {
      haptic.warn();
      setNotice(null);
      setError(errorText(err));
    },
  });

  async function copyUrl() {
    await Clipboard.setStringAsync(connectorUrl);
    haptic.success();
    setError(null);
    setNotice('Connector URL copied');
  }

  function confirmDisconnect(app: ConnectedApp) {
    showAppDialog({
      title: `Disconnect “${app.name}”?`,
      message:
        'The app loses access to this workspace on its next request. To use it again, connect it again from the app.',
      actions: [
        { label: 'Cancel', variant: 'muted', onPress: () => {} },
        {
          label: 'Disconnect',
          variant: 'destructive',
          onPress: () => disconnect.mutate(app.id),
        },
      ],
    });
  }

  if (!canManage) {
    return (
      <View style={{ flex: 1 }}>
        <Stack.Screen
          options={{ headerShown: true, title: 'Connected apps' }}
        />
        <View style={styles.container}>
          <Text style={[styles.body, { color: colors.textMuted }]}>
            Only owners and admins can manage connected apps.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: true, title: 'Connected apps' }} />
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={[styles.body, { color: colors.textMuted }]}>
          Connect Claude or another AI app without a key: add a custom connector
          in the app, paste this URL, and sign in to ConvoReal when it asks.
        </Text>

        {notice ? <Banner kind="success" text={notice} /> : null}
        {error ? <Banner kind="error" text={error} /> : null}

        <SectionLabel text="CONNECTOR URL" />
        <Pressable
          onPress={copyUrl}
          accessibilityRole="button"
          accessibilityLabel="Copy connector URL"
          style={[
            styles.box,
            { borderColor: colors.border, backgroundColor: colors.surface },
          ]}
        >
          <Text
            selectable
            style={{ fontSize: 12, color: colors.text, fontFamily: f.medium }}
          >
            {connectorUrl}
          </Text>
        </Pressable>
        <PrimaryButton label="Copy URL" icon="copy-outline" onPress={copyUrl} />

        <SectionLabel text="CONNECTED" />
        {apps.isLoading ? (
          <View style={styles.centered}>
            <ConvoRealLoader />
          </View>
        ) : apps.error ? (
          <Banner kind="error" text={errorText(apps.error)} />
        ) : (apps.data ?? []).length === 0 ? (
          <Text style={[styles.body, { color: colors.textMuted }]}>
            No apps connected yet
          </Text>
        ) : (
          (apps.data ?? []).map((app) => (
            <View
              key={app.id}
              style={[
                styles.box,
                styles.row,
                { borderColor: colors.border, backgroundColor: colors.surface },
              ]}
            >
              <View style={{ flex: 1, gap: spacing.xs }}>
                <View style={styles.nameRow}>
                  <Text
                    numberOfLines={1}
                    style={{
                      flexShrink: 1,
                      fontSize: 14,
                      color: colors.text,
                      fontFamily: f.semibold,
                    }}
                  >
                    {app.name}
                  </Text>
                  {app.scopes.includes('write') ? <Tag label="write" /> : null}
                </View>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>
                  Connected {formatConnectedWhen(app.created_at)} · Last used{' '}
                  {formatConnectedWhen(app.last_used_at)}
                </Text>
              </View>
              <Pressable
                onPress={() => confirmDisconnect(app)}
                disabled={disconnect.isPending}
                accessibilityRole="button"
                accessibilityLabel={`Disconnect ${app.name}`}
                hitSlop={8}
              >
                <Text style={{ color: colors.danger, fontFamily: f.semibold }}>
                  Disconnect
                </Text>
              </Pressable>
            </View>
          ))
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
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  centered: { alignItems: 'center', paddingVertical: spacing.xl },
});
