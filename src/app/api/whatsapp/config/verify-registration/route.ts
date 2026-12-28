import { NextResponse } from 'next/server';
import { getCurrentAccount, UnauthorizedError } from '@/lib/auth/account';
import { decrypt } from '@/lib/whatsapp/encryption';
import { getSubscribedApps, verifyPhoneNumber } from '@/lib/whatsapp/meta-api';
import {
  assessRegistration,
  fetchPhoneRegistrationState,
} from '@/lib/whatsapp/registration-state';
import {
  FOREIGN_APP_ERROR,
  UNKNOWN_APP_ERROR,
  identifyTokenApp,
} from '@/lib/whatsapp/token-app';

/**
 * GET /api/whatsapp/config/verify-registration
 *
 * Diagnostic endpoint — confirms the user's saved phone number is
 * actually reachable on Meta's side. Solves the failure mode that
 * surfaced the multi-number bug originally: "UI says Connected but
 * Meta isn't delivering events."
 *
 * Three checks run independently so the UI can show which step
 * passes and which fails:
 *
 *   1. phone_info  — GET /{phone_number_id} succeeds
 *   2. waba_subscription — the token comes from our app, and that
 *                    app appears in GET /{waba_id}/subscribed_apps
 *   3. registered_at — local timestamp set by POST /config when
 *                    /register last succeeded; NULL means the
 *                    number was saved but never actually subscribed
 *
 * Returns 200 in every case so the UI can render diagnostic detail
 * rather than a generic error toast. The combined `live` flag is
 * what the UI badges on.
 */
export async function GET() {
  // whatsapp_config is one-row-per-account post-017. Resolve the
  // caller's account_id so a teammate who joined an existing account
  // sees the same registration state as the admin who set it up.
  //
  // This is a read-only status probe the settings badge polls, so a
  // caller without a usable account gets the soft `live: false` shape
  // rather than an error the UI would have to special-case. Only a
  // missing session is a hard 401.
  let supabase: Awaited<ReturnType<typeof getCurrentAccount>>['supabase'];
  let accountId: string;
  try {
    ({ supabase, accountId } = await getCurrentAccount());
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    return NextResponse.json({
      live: false,
      checks: { config_exists: false },
      message: error instanceof Error ? error.message : 'Account unavailable.',
    });
  }

  const { data: config } = await supabase
    .from('whatsapp_config')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle();

  if (!config) {
    return NextResponse.json({
      live: false,
      checks: { config_exists: false },
      message: 'No WhatsApp configuration saved yet.',
    });
  }

  let accessToken: string;
  try {
    accessToken = decrypt(config.access_token);
  } catch {
    return NextResponse.json({
      live: false,
      checks: {
        config_exists: true,
        token_decryptable: false,
      },
      message:
        "Stored access token can't be decrypted — likely ENCRYPTION_KEY changed. Re-enter the token to repair.",
    });
  }

  const checks: {
    config_exists: boolean;
    token_decryptable: boolean;
    phone_metadata_ok: boolean;
    registered_on_meta: boolean | null;
    display_name_approved: boolean | null;
    token_from_convoreal_app: boolean | null;
    waba_subscribed_to_app: boolean | null;
    locally_marked_registered: boolean;
  } = {
    config_exists: true,
    token_decryptable: true,
    phone_metadata_ok: false,
    registered_on_meta: null,
    display_name_approved: null,
    token_from_convoreal_app: null,
    waba_subscribed_to_app: null,
    locally_marked_registered: config.registered_at != null,
  };
  const errors: string[] = [];
  let registeredAt: string | null = config.registered_at ?? null;
  let lastRegistrationError: string | null =
    config.last_registration_error ?? null;

  // 1. Phone metadata
  try {
    await verifyPhoneNumber({
      phoneNumberId: config.phone_number_id,
      accessToken,
    });
    checks.phone_metadata_ok = true;
  } catch (err) {
    errors.push(
      `Phone metadata check failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  // 1b. Meta's own registration state. platform_type is CLOUD_API only
  //     once /register has succeeded; before that the number has no
  //     WhatsApp account at all, whatever the local row says.
  const assessment = assessRegistration(
    await fetchPhoneRegistrationState({
      phoneNumberId: config.phone_number_id,
      accessToken,
    })
  );
  if (assessment) {
    checks.registered_on_meta = assessment.registered;
    checks.display_name_approved = assessment.nameApproved;
    if (!assessment.registered) {
      errors.push(
        assessment.reason ?? 'Meta reports this number is not registered.'
      );
      registeredAt = null;
      lastRegistrationError = assessment.reason;
    } else if (assessment.nameApproved === false) {
      errors.push(
        'The display name is not approved. Messaging may be limited until a name is approved in WhatsApp Manager.'
      );
    }
    if (assessment.registered) {
      lastRegistrationError = null;
      if (registeredAt == null) registeredAt = new Date().toISOString();
    }
    const drifted =
      (registeredAt == null) !== (config.registered_at == null) ||
      lastRegistrationError !== (config.last_registration_error ?? null) ||
      (assessment.registered ? 'connected' : 'disconnected') !== config.status;
    if (drifted) {
      const stamp = new Date().toISOString();
      const patch = {
        registered_at: registeredAt,
        last_registration_error: lastRegistrationError,
        updated_at: stamp,
      };
      const { data: fixedConfig } = await supabase
        .from('whatsapp_config')
        .update({
          ...patch,
          status: assessment.registered ? 'connected' : 'disconnected',
          connected_at: assessment.registered
            ? (config.connected_at ?? stamp)
            : null,
        })
        .eq('account_id', accountId)
        .select('id');
      if (!fixedConfig?.length) {
        errors.push(
          'Could not update the stored registration state — an admin needs to run this check.'
        );
      } else {
        checks.locally_marked_registered = registeredAt != null;
        await supabase
          .from('whatsapp_number_profiles')
          .update(patch)
          .eq('account_id', accountId)
          .eq('phone_number_id', config.phone_number_id)
          .select('id');
      }
    }
  }

  // 2. WABA subscription — only meaningful if we have a waba_id
  const tokenApp = await identifyTokenApp(accessToken);
  if (tokenApp.owner === 'foreign') {
    checks.token_from_convoreal_app = false;
    errors.push(FOREIGN_APP_ERROR);
  } else if (tokenApp.owner === 'unknown') {
    errors.push(UNKNOWN_APP_ERROR);
  } else {
    checks.token_from_convoreal_app = true;
  }

  if (config.waba_id && tokenApp.owner === 'ours') {
    try {
      const subs = await getSubscribedApps({
        wabaId: config.waba_id,
        accessToken,
      });
      // The list can hold any app the owner has ever connected, so only
      // our own app id counts: another app's events never reach us.
      checks.waba_subscribed_to_app = subs.some(
        (sub) => sub.whatsapp_business_api_data?.id === tokenApp.appId
      );
      if (!checks.waba_subscribed_to_app) {
        errors.push(
          'ConvoReal is not subscribed to this WhatsApp Business Account, so replies will not arrive. Connect the number again to subscribe it.'
        );
      }
    } catch (err) {
      errors.push(
        `WABA subscription check failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  } else if (!config.waba_id) {
    errors.push(
      "No WABA ID on file — webhooks can't be wired without it. Add it in the form and re-save."
    );
  }

  const live =
    checks.phone_metadata_ok &&
    (checks.token_from_convoreal_app ?? false) &&
    (checks.waba_subscribed_to_app ?? false) &&
    checks.locally_marked_registered &&
    checks.registered_on_meta !== false;

  return NextResponse.json({
    live,
    checks,
    errors,
    last_registration_error: lastRegistrationError,
    registered_at: registeredAt,
    subscribed_apps_at: config.subscribed_apps_at ?? null,
  });
}
