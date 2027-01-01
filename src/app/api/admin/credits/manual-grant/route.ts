import { NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  settleTopupOrder,
  toRazorpayPayment,
} from '@/lib/billing/received-payments';
import { creditPurchase } from '@/lib/credits/grant';

interface RazorpayPayment {
  id: string;
  status: string;
  amount: number;
  currency: string;
}

interface RazorpayPaymentsResponse {
  items?: RazorpayPayment[];
}

// POST /api/admin/credits/manual-grant
// Body: { orderId: string }
// Super-admin fallback for a captured Razorpay top-up that the webhook
// failed to process. The order (account, package, currency) is resolved
// server-side from razorpay_orders and the payment is verified as
// captured against Razorpay before any credit is granted — nothing from
// the request body is trusted beyond the order id. Running it again for an
// order already credited adds no credits, and saves its payment if that failed.
export async function POST(request: Request) {
  let auth: { userId: string };
  try {
    auth = await requirePlatformAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }
  try {
    const body = await request.json().catch(() => ({}));
    const orderId = String(body?.orderId ?? '');
    if (!orderId) {
      return NextResponse.json(
        { error: 'orderId is required' },
        { status: 400 }
      );
    }

    const admin = supabaseAdmin();
    const { data: order, error: orderErr } = await admin
      .from('razorpay_orders')
      .select('id, account_id, package_key, currency')
      .eq('order_id', orderId)
      .maybeSingle();

    if (orderErr || !order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      return NextResponse.json(
        { error: 'Razorpay not configured' },
        { status: 500 }
      );
    }

    const rzAuth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const rzRes = await fetch(
      `https://api.razorpay.com/v1/orders/${orderId}/payments`,
      {
        headers: { Authorization: `Basic ${rzAuth}` },
      }
    );

    if (!rzRes.ok) {
      const errBody = await rzRes.json().catch(() => ({}));
      console.error(
        '[admin/credits/manual-grant] Razorpay API error:',
        errBody
      );
      return NextResponse.json(
        { error: 'Failed to fetch payment status from Razorpay' },
        { status: 502 }
      );
    }

    const rzData = (await rzRes.json()) as RazorpayPaymentsResponse;
    const capturedPayment = (rzData.items ?? []).find(
      (p) => p.status === 'captured'
    );

    if (!capturedPayment) {
      return NextResponse.json(
        { success: false, message: 'No captured payment found for this order' },
        { status: 402 }
      );
    }

    console.log(
      `[admin/credits/manual-grant] Granting credits for order ${orderId} by super-admin ${auth.userId}`
    );

    const result = await creditPurchase({
      accountId: order.account_id,
      packageKey: order.package_key,
      gateway: 'razorpay',
      gatewayOrderId: orderId,
      gatewayPaymentId: capturedPayment.id,
      currency: order.currency,
    });

    let paymentSaved = false;
    let nextStep =
      'The payment is already saved with different details, so the order stays open: correct that record, then run this again. No credits are added twice.';
    try {
      paymentSaved = await settleTopupOrder(
        admin,
        { accountId: order.account_id, orderId },
        toRazorpayPayment(capturedPayment)
      );
    } catch (err) {
      nextStep =
        'The payment was not saved: run this again for the same order to save it. No credits are added twice.';
      console.error('[admin/credits/manual-grant] payment not saved:', err);
    }

    const message = result.credited
      ? `Successfully granted ${result.credits} credits`
      : 'Credits were not granted (may have already been processed)';
    return NextResponse.json({
      success: result.credited,
      message: paymentSaved ? message : `${message}. ${nextStep}`,
      credits: result.credited ? result.credits : 0,
      paymentSaved,
    });
  } catch (err) {
    console.error('[admin/credits/manual-grant] Error:', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
