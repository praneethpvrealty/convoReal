import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { billingDetailsRequired } from '@/lib/billing/billing-details-gate';
import { chargeFor } from '@/lib/billing/gst';
import { getOrDetectBillingGateway } from '@/lib/credits/currency';
import { getPackagePrice } from '@/lib/credits/grant';
import { createRazorpayOrder } from '@/lib/marketplace/razorpay';
import {
  createStripeCheckoutSession,
  getStripeClient,
} from '@/lib/credits/stripe';

function getBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(
    /\/+$/,
    ''
  );
}

// POST /api/billing/credits/buy
// Body: { packageKey: string }
// Creates a payment-provider order/session for a credit top-up
// package, in the account's detected currency/gateway. Available to
// any team member (agent+), not Manager-only — anyone hitting a
// zero-balance wall should be able to self-serve a purchase.
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');

    const limit = await checkRateLimit(
      `agent:buyCredits:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json().catch(() => ({}));
    const packageKey = String(body?.packageKey ?? '');
    if (!packageKey) {
      return NextResponse.json(
        { error: 'packageKey is required' },
        { status: 400 }
      );
    }

    const { currency, gateway } = await getOrDetectBillingGateway(
      ctx.accountId
    );
    const found = await getPackagePrice(packageKey, currency);
    if (!found) {
      return NextResponse.json(
        { error: `No price found for package "${packageKey}" in ${currency}` },
        { status: 404 }
      );
    }
    const { pkg, price } = found;
    const charge = chargeFor(price.amount_minor, currency);

    if (gateway === 'razorpay') {
      const missingDetails = await billingDetailsRequired(ctx);
      if (missingDetails) return missingDetails;

      const order = await createRazorpayOrder({
        amountCents: charge.total,
        currency,
        receipt: `credits_${ctx.accountId.slice(0, 8)}_${pkg.key}`,
        notes: {
          type: 'credit_topup',
          account_id: ctx.accountId,
          package_key: pkg.key,
        },
      });

      // The webhook reads what was bought from this row, so without it the
      // buyer must not reach the payment.
      const { error: saveError } = await supabaseAdmin()
        .from('razorpay_orders')
        .insert({
          account_id: ctx.accountId,
          order_id: order.id,
          amount: order.amount,
          taxable_amount: charge.price,
          gst_rate: charge.gstPercent,
          gst_amount: charge.gst,
          currency: order.currency,
          status: 'created',
          package_key: pkg.key,
        });
      if (saveError) {
        console.error('[billing/credits/buy] order not saved:', saveError);
        return NextResponse.json(
          { error: 'Your payment could not be started. Please try again.' },
          { status: 500 }
        );
      }

      return NextResponse.json({
        gateway: 'razorpay',
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        keyId: order.keyId,
        packageKey: pkg.key,
        packageName: pkg.name,
        credits: pkg.credits,
      });
    }

    // Stripe: hosted Checkout Session, redirect flow (no Stripe.js/Elements
    // needed client-side). Only the webhook adds the credits, so without its
    // secret the buyer must not reach the payment.
    if (!getStripeClient() || !process.env.STRIPE_WEBHOOK_SECRET) {
      console.error(
        `[billing/credits/buy] Stripe gateway resolved for account ${ctx.accountId} but STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET is not set`
      );
      return NextResponse.json(
        {
          error:
            'International payments are not yet available for your account. Please contact support.',
        },
        { status: 503 }
      );
    }

    const missingDetails = await billingDetailsRequired(ctx);
    if (missingDetails) return missingDetails;

    const baseUrl = getBaseUrl();
    const session = await createStripeCheckoutSession({
      amountMinor: charge.total,
      currency: currency.toLowerCase(),
      packageName: `${pkg.name} — ${pkg.credits.toLocaleString()} credits`,
      successUrl: `${baseUrl}/settings?tab=credits&topup=success`,
      cancelUrl: `${baseUrl}/settings?tab=credits&topup=canceled`,
      metadata: {
        type: 'credit_topup',
        account_id: ctx.accountId,
        package_key: pkg.key,
      },
    });

    return NextResponse.json({
      gateway: 'stripe',
      checkoutUrl: session.checkoutUrl,
      sessionId: session.sessionId,
      packageKey: pkg.key,
      packageName: pkg.name,
      credits: pkg.credits,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
