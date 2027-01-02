import * as Linking from 'expo-linking';
import { BRANDING } from '@shared/config/branding';
import { memberLinkPath } from '@shared/lib/pulse/internal-view';
import { ApiError, apiFetch } from './api';
import { showAppDialog } from './app-dialog-store';
import { friendlyError } from './errors';
import { haptic } from './haptics';
import type { AppConfig } from './use-app-config';

export function chatLinkDomain(
  config: Pick<AppConfig, 'branding'> | undefined
): string {
  return config?.branding.base_domain ?? BRANDING.baseDomain;
}

async function memberLink(href: string, path: string): Promise<string> {
  try {
    const { data } = await apiFetch<{ data: { url: string } }>(
      `${path}&format=json`
    );
    return data.url;
  } catch (err) {
    if (err instanceof ApiError && err.code === 'NOT_OWN_LINK') return href;
    throw err;
  }
}

export async function openChatLink(href: string, baseDomain: string) {
  haptic.tap();
  try {
    const path = memberLinkPath(href, baseDomain);
    await Linking.openURL(path ? await memberLink(href, path) : href);
  } catch (err) {
    haptic.warn();
    showAppDialog({
      title: 'Could not open the link',
      message: friendlyError(err instanceof Error ? err.message : String(err)),
    });
  }
}
