import { NextResponse } from 'next/server';
import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { encrypt } from '@/lib/whatsapp/encryption';
import {
  isGraphId,
  registerPhoneNumber,
  subscribeWabaToApp,
  verifyPhoneNumber,
  type MetaPhoneInfo,
} from '@/lib/whatsapp/meta-api';
import {
  isPhoneNumberClaimedElsewhere,
  snapshotFromLiveConfig,
  upsertNumberProfile,
} from '@/lib/whatsapp/number-profiles';
import {
  embeddedSignupCredentials,
  exchangeSignupCode,
  generateTwoStepPin,
  isEmbeddedSignupEnabled,
  twoStepPinFor,
  type SignupToken,
} from '@/lib/whatsapp/embedded-signup';

const RATE_LIMIT = { limit: 10, windowMs: 10 * 60_000 };
const MAX_CODE_LENGTH = 2048;
const MAX_EXTRA_WABAS = 20;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Unknown Meta API error';
}

export async function POST(request: Request) {
  if (!isEmbeddedSignupEnabled()) {
    return NextResponse.json(
      { error: 'Connecting through Meta is not enabled yet.' },
      { status: 404 }
    );
  }

  let ctx;
  try {
    ctx = await requireWriteRole('owner');
  } catch (err) {
    return toErrorResponse(err);
  }

  try {
    const limit = await checkRateLimit(
      `esu-complete:${ctx.accountId}`,
      RATE_LIMIT
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const code = body?.code;
    const phoneNumberId = body?.phone_number_id;
    const wabaId = body?.waba_id;
    const businessId = body?.business_id ?? null;
    const extraWabas = body?.waba_ids ?? [];

    if (typeof code !== 'string' || !code || code.length > MAX_CODE_LENGTH) {
      return NextResponse.json(
        { error: 'The sign-up code from Meta is missing.' },
        { status: 400 }
      );
    }
    if (!isGraphId(phoneNumberId)) {
      return NextResponse.json(
        { error: 'Phone Number ID must contain digits only.' },
        { status: 400 }
      );
    }
    if (!isGraphId(wabaId)) {
      return NextResponse.json(
        { error: 'WhatsApp Business Account ID must contain digits only.' },
        { status: 400 }
      );
    }
    if (businessId !== null && !isGraphId(businessId)) {
      return NextResponse.json(
        { error: 'Business ID must contain digits only.' },
        { status: 400 }
      );
    }
    if (
      !Array.isArray(extraWabas) ||
      extraWabas.length > MAX_EXTRA_WABAS ||
      !extraWabas.every(isGraphId)
    ) {
      return NextResponse.json(
        { error: 'waba_ids must be a list of account ids.' },
        { status: 400 }
      );
    }

    const credentials = embeddedSignupCredentials();
    if (!credentials) {
      console.error(
        '[whatsapp/embedded-signup] app id or app secret is not configured'
      );
      return NextResponse.json(
        { error: 'Connecting through Meta is not configured on this server.' },
        { status: 500 }
      );
    }

    if (
      await isPhoneNumberClaimedElsewhere(
        supabaseAdmin(),
        phoneNumberId,
        ctx.accountId
      )
    ) {
      return NextResponse.json(
        {
          error:
            'This WhatsApp phone number is already linked to another account on this instance. Each phone number can only be connected to one ConvoReal user.',
        },
        { status: 409 }
      );
    }

    let token: SignupToken;
    try {
      token = await exchangeSignupCode({ code, credentials });
    } catch (err) {
      console.error(
        '[whatsapp/embedded-signup] code exchange failed:',
        errorMessage(err)
      );
      return NextResponse.json(
        {
          error:
            'Meta did not accept the sign-up. The session may have expired. Start the connection again.',
        },
        { status: 400 }
      );
    }

    let phoneInfo: MetaPhoneInfo;
    try {
      phoneInfo = await verifyPhoneNumber({
        phoneNumberId,
        accessToken: token.accessToken,
      });
    } catch (err) {
      return NextResponse.json(
        { error: `Meta API error: ${errorMessage(err)}` },
        { status: 400 }
      );
    }

    const { data: existing, error: existingError } = await ctx.supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (existingError) throw existingError;

    const now = new Date().toISOString();
    const sameNumber = existing?.phone_number_id === phoneNumberId;

    const { data: savedNumber, error: savedNumberError } = await ctx.supabase
      .from('whatsapp_number_profiles')
      .select('two_step_pin')
      .eq('account_id', ctx.accountId)
      .eq('phone_number_id', phoneNumberId)
      .maybeSingle();
    if (savedNumberError) throw savedNumberError;
    const keptEncryptedPin =
      [existing?.two_step_pin, savedNumber?.two_step_pin].find(
        (candidate) => twoStepPinFor(candidate, phoneNumberId) !== null
      ) ?? null;
    const pin =
      twoStepPinFor(keptEncryptedPin, phoneNumberId) ?? generateTwoStepPin();
    const encryptedPin: string =
      keptEncryptedPin ?? encrypt(`${phoneNumberId}:${pin}`);

    const encryptedToken = encrypt(token.accessToken);
    const catalogId = sameNumber ? (existing?.catalog_id ?? null) : null;
    const autoSyncCatalog = sameNumber
      ? (existing?.auto_sync_catalog ?? false)
      : false;
    const numberChanged =
      existing?.phone_number_id &&
      existing.display_phone_number &&
      (existing.integration_type || 'official_api') === 'official_api' &&
      !sameNumber;
    const signupFields = {
      onboarded_via: 'embedded_signup',
      business_id: businessId,
      additional_waba_ids: extraWabas.length ? extraWabas : null,
      token_expires_at: token.expiresAt,
    };

    const savedRow = {
      integration_type: 'official_api',
      ...signupFields,
      phone_number_id: phoneNumberId,
      display_phone_number: phoneInfo.display_phone_number || null,
      waba_id: wabaId,
      access_token: encryptedToken,
      two_step_pin: encryptedPin,
      verify_token: null,
      catalog_id: catalogId,
      auto_sync_catalog: autoSyncCatalog,
      updated_at: now,
      ...(sameNumber
        ? {}
        : {
            status: 'disconnected',
            connected_at: null,
            registered_at: null,
            subscribed_apps_at: null,
            last_registration_error: null,
            flows_key_registered_at: null,
          }),
      ...(numberChanged
        ? {
            previous_display_phone_number: existing.display_phone_number,
            number_changed_at: now,
          }
        : {}),
    };

    const outgoing =
      existing && !sameNumber ? snapshotFromLiveConfig(existing) : null;
    if (outgoing) {
      await upsertNumberProfile(ctx.supabase, {
        accountId: ctx.accountId,
        userId: ctx.userId,
        snapshot: outgoing,
      });
    }

    const savedNumberFields = {
      phone_number_id: phoneNumberId,
      display_phone_number: phoneInfo.display_phone_number || null,
      verified_name: phoneInfo.verified_name || null,
      waba_id: wabaId,
      access_token: encryptedToken,
      verify_token: null,
      catalog_id: catalogId,
      auto_sync_catalog: autoSyncCatalog,
      ...signupFields,
      two_step_pin: encryptedPin,
    };
    await upsertNumberProfile(ctx.supabase, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      snapshot: {
        ...savedNumberFields,
        registered_at: sameNumber ? (existing?.registered_at ?? null) : null,
        subscribed_apps_at: sameNumber
          ? (existing?.subscribed_apps_at ?? null)
          : null,
        last_registration_error: null,
      },
      live: true,
    });

    if (existing) {
      const { data: saved, error: updateError } = await ctx.supabase
        .from('whatsapp_config')
        .update(savedRow)
        .eq('account_id', ctx.accountId)
        .select('id');
      if (updateError) throw updateError;
      if (!saved?.length) {
        return NextResponse.json(
          { error: 'No WhatsApp configuration to update.' },
          { status: 404 }
        );
      }
    } else {
      const { error: insertError } = await ctx.supabase
        .from('whatsapp_config')
        .insert({
          account_id: ctx.accountId,
          user_id: ctx.userId,
          ...savedRow,
        });
      if (insertError) throw insertError;
    }

    let subscribedAppsAt: string | null = null;
    let subscriptionError: string | null = null;
    try {
      await subscribeWabaToApp({ wabaId, accessToken: token.accessToken });
      subscribedAppsAt = now;
    } catch (err) {
      subscriptionError = errorMessage(err);
      console.error(
        '[whatsapp/embedded-signup] subscribed_apps failed:',
        subscriptionError
      );
    }

    let registeredAt: string | null = null;
    let registrationError: string | null = null;
    try {
      await registerPhoneNumber({
        phoneNumberId,
        accessToken: token.accessToken,
        pin,
      });
      registeredAt = now;
    } catch (err) {
      registrationError = errorMessage(err);
      console.error(
        '[whatsapp/embedded-signup] /register failed:',
        registrationError
      );
    }

    const liveError =
      registrationError ??
      (subscriptionError
        ? `Meta did not subscribe this account to incoming messages: ${subscriptionError}`
        : null);

    const { data: finished, error: outcomeError } = await ctx.supabase
      .from('whatsapp_config')
      .update({
        status: liveError ? 'disconnected' : 'connected',
        connected_at: liveError ? null : now,
        registered_at: registeredAt,
        subscribed_apps_at: subscribedAppsAt,
        last_registration_error: liveError,
      })
      .eq('account_id', ctx.accountId)
      .select('id');
    if (outcomeError) throw outcomeError;
    if (!finished?.length) {
      return NextResponse.json(
        { error: 'No WhatsApp configuration to update.' },
        { status: 404 }
      );
    }

    try {
      await upsertNumberProfile(ctx.supabase, {
        accountId: ctx.accountId,
        userId: ctx.userId,
        snapshot: {
          ...savedNumberFields,
          registered_at: registeredAt,
          subscribed_apps_at: subscribedAppsAt,
          last_registration_error: liveError,
        },
        activatedAt: liveError ? undefined : now,
        live: true,
      });
    } catch (profileError) {
      console.error(
        '[whatsapp/embedded-signup] recording the outcome on the saved number failed:',
        profileError
      );
    }

    if (liveError) {
      return NextResponse.json({
        success: false,
        saved: true,
        registered: false,
        registration_error: liveError,
        phone_info: phoneInfo,
      });
    }

    return NextResponse.json({
      success: true,
      saved: true,
      registered: true,
      phone_info: phoneInfo,
    });
  } catch (error) {
    console.error('[whatsapp/embedded-signup] complete failed:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
