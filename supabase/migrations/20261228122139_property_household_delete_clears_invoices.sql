-- ============================================================
-- 20261228122139_property_household_delete_clears_invoices.sql
-- Lets a property or a household be deleted when an issued invoice
-- names it.
--
-- invoices.property_id and invoices.party_id are ON DELETE SET NULL,
-- but the guard on issued invoices read that clearing as an edit. So a
-- property billed on any invoice past draft could not be deleted, nor a
-- two-person household unlinked, and cancelling the invoice did not
-- help. 20261228114212 fixed the same thing for the contact.
--
-- The guard now accepts those two changes on the same terms: that one
-- link cleared, nothing else touched, and the property or household
-- really gone. Unlinking one that still exists is refused as before.
-- The invoice prints from its own snapshot and stays on its deal.
--
-- deal_id is left out on purpose. The deal is the only place the app
-- lists its invoices, so an issued invoice still blocks its deletion.
--
-- Not additive: it replaces a live function. The trigger stays
-- attached. Safe to run more than once.
-- ============================================================

CREATE OR REPLACE FUNCTION public.enforce_invoice_immutability()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- The profile that raised it is gone: ON DELETE SET NULL, nothing else.
  IF OLD.created_by IS NOT NULL AND NEW.created_by IS NULL
     AND to_jsonb(NEW) - 'created_by' = to_jsonb(OLD) - 'created_by'
     AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = OLD.created_by) THEN
    RETURN NEW;
  END IF;

  -- The contact it names was deleted: ON DELETE SET NULL, nothing else.
  IF OLD.contact_id IS NOT NULL AND NEW.contact_id IS NULL
     AND to_jsonb(NEW) - 'contact_id' = to_jsonb(OLD) - 'contact_id'
     AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = OLD.contact_id) THEN
    RETURN NEW;
  END IF;

  -- The property it names was deleted: ON DELETE SET NULL, nothing else.
  IF OLD.property_id IS NOT NULL AND NEW.property_id IS NULL
     AND to_jsonb(NEW) - 'property_id' = to_jsonb(OLD) - 'property_id'
     AND NOT EXISTS (SELECT 1 FROM properties p WHERE p.id = OLD.property_id) THEN
    RETURN NEW;
  END IF;

  -- The household it names was removed: ON DELETE SET NULL, nothing else.
  IF OLD.party_id IS NOT NULL AND NEW.party_id IS NULL
     AND to_jsonb(NEW) - 'party_id' = to_jsonb(OLD) - 'party_id'
     AND NOT EXISTS (SELECT 1 FROM contact_parties h WHERE h.id = OLD.party_id) THEN
    RETURN NEW;
  END IF;

  -- A draft is still being written; nothing is frozen yet.
  IF OLD.status = 'draft' THEN
    IF NEW.status NOT IN ('draft', 'issued', 'cancelled') THEN
      RAISE EXCEPTION
        'A draft invoice can only be issued or cancelled, not marked %', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- Past draft, the number is spent and the customer may hold a copy.
  IF NEW.status = 'draft' THEN
    RAISE EXCEPTION 'An issued invoice cannot return to draft'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'A cancelled invoice cannot be reopened'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'paid' AND NEW.status NOT IN ('paid', 'cancelled') THEN
    RAISE EXCEPTION 'A paid invoice can only be cancelled'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Everything the printed document asserts. Not frozen, and therefore
  -- absent here: status and its timestamps, cancel_reason, pdf_path,
  -- and the signature trio (signature, signed_at, document_hash), which
  -- a DSC or eSign provider fills in after issue.
  IF (
    NEW.account_id,     NEW.deal_id,          NEW.property_id,
    NEW.contact_id,     NEW.party_id,         NEW.invoice_number,
    NEW.financial_year, NEW.sequence_number,  NEW.invoice_date,
    NEW.side,           NEW.share_percent,    NEW.issuer,
    NEW.bill_to,        NEW.line_items,       NEW.place_of_supply,
    NEW.place_of_supply_code,                 NEW.gst_mode,
    NEW.gst_rate,       NEW.taxable_total,    NEW.cgst,
    NEW.sgst,           NEW.igst,             NEW.grand_total,
    NEW.amount_in_words, NEW.currency,        NEW.notes,
    NEW.created_by,     NEW.created_at,       NEW.issued_at
  ) IS DISTINCT FROM (
    OLD.account_id,     OLD.deal_id,          OLD.property_id,
    OLD.contact_id,     OLD.party_id,         OLD.invoice_number,
    OLD.financial_year, OLD.sequence_number,  OLD.invoice_date,
    OLD.side,           OLD.share_percent,    OLD.issuer,
    OLD.bill_to,        OLD.line_items,       OLD.place_of_supply,
    OLD.place_of_supply_code,                 OLD.gst_mode,
    OLD.gst_rate,       OLD.taxable_total,    OLD.cgst,
    OLD.sgst,           OLD.igst,             OLD.grand_total,
    OLD.amount_in_words, OLD.currency,        OLD.notes,
    OLD.created_by,     OLD.created_at,       OLD.issued_at
  ) THEN
    RAISE EXCEPTION
      'Invoice % is % and its contents can no longer change. Cancel it and raise a new one.',
      COALESCE(OLD.invoice_number, OLD.id::text), OLD.status
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_invoice_immutability() FROM PUBLIC, anon, authenticated;
