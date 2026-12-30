-- ============================================================
-- Credit top-up orders: server writes only, and past ones marked paid
--
-- The Razorpay webhook now reads which workspace and package a payment
-- is for from razorpay_orders. Every writer in the app uses the service
-- role, so the client roles keep SELECT and lose the write privileges,
-- as they did for subscriptions in 20261227045243.
--
-- The webhook also never marked the orders it credited as paid, so
-- Admin → Billing left them out of revenue, and Verify Payments still
-- listed them. An order counts as paid here only when the ledger has
-- its credits, in the same workspace.
--
-- Apply after the app version that writes these orders with the service
-- role is live: the one before it writes them as the signed-in member.
-- Idempotent.
-- ============================================================

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
  ON public.razorpay_orders FROM anon, authenticated;

UPDATE public.razorpay_orders o
SET status = 'paid', payment_id = t.gateway_payment_id
FROM public.credit_transactions t
WHERE t.gateway_order_id = o.order_id
  AND t.account_id = o.account_id
  AND t.payment_gateway = 'razorpay'
  AND t.type = 'purchase'
  AND o.status <> 'paid';
