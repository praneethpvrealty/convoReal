-- ============================================================
-- The GST in what a credit top-up or a paid flow costs
--
-- A credit pack or a flow priced in rupees is now charged at its listed
-- price plus GST. These three columns say how the total is made up, as
-- it was when the order was saved, so a later change of price or rate
-- never changes an old sale.
--
-- A top-up has them on its own order, where amount stays what the
-- customer pays. A flow has them on the workspace's
-- account_marketplace_items row, beside the id of the order they
-- belong to; its total is in billing_payments once it is paid.
--
-- Orders made before this had no GST added. They stay NULL, and
-- nothing fills them in.
--
-- Additive: three nullable columns and a check on each table, which no
-- existing row can fail. Apply it before the app version that uses it,
-- because that version saves them before the buyer can pay. Idempotent.
-- ============================================================

ALTER TABLE public.razorpay_orders
  -- The listed price, in the currency's smallest unit.
  ADD COLUMN IF NOT EXISTS taxable_amount INTEGER,
  -- A percent, e.g. 18.
  ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS gst_amount INTEGER;

ALTER TABLE public.account_marketplace_items
  ADD COLUMN IF NOT EXISTS taxable_amount INTEGER,
  ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS gst_amount INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.razorpay_orders'::regclass
      AND conname = 'razorpay_orders_gst_adds_up'
  ) THEN
    ALTER TABLE public.razorpay_orders
      ADD CONSTRAINT razorpay_orders_gst_adds_up CHECK (
        num_nonnulls(taxable_amount, gst_rate, gst_amount) IN (0, 3)
        AND (
          taxable_amount IS NULL
          OR (
            gst_rate >= 0
            AND gst_amount >= 0
            AND taxable_amount + gst_amount = amount
          )
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.account_marketplace_items'::regclass
      AND conname = 'account_marketplace_items_gst_complete'
  ) THEN
    ALTER TABLE public.account_marketplace_items
      ADD CONSTRAINT account_marketplace_items_gst_complete CHECK (
        num_nonnulls(taxable_amount, gst_rate, gst_amount) IN (0, 3)
        AND (
          taxable_amount IS NULL
          OR (taxable_amount > 0 AND gst_rate >= 0 AND gst_amount >= 0)
        )
      );
  END IF;
END;
$$;
