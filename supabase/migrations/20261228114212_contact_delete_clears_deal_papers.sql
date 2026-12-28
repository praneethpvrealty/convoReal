-- ============================================================
-- 20261228114212_contact_delete_clears_deal_papers.sql
-- Lets a contact be deleted when old deal papers name them.
--
-- deal_documents.contact_id and invoices.contact_id are ON DELETE SET
-- NULL: the paper outlives the person's contact record. But both tables
-- are guarded, and the guards read that clearing as an edit. So a
-- contact named on a superseded document, or on any invoice past draft,
-- could not be deleted, and cancelling the invoice did not help.
--
-- Each guard now accepts that one change: the contact link cleared,
-- nothing else touched, and the contact really gone. That is only true
-- inside the delete of that contact. Unlinking a contact who still
-- exists, or pointing the paper at someone else, is refused as before.
-- An invoice prints the customer from its own snapshot (bill_to), so
-- its contents stay as issued.
--
-- Both stay SECURITY DEFINER, so the answer never depends on whether
-- the caller can see the contact through RLS.
--
-- Not additive: it replaces two live functions. The triggers stay
-- attached. Safe to run more than once.
-- ============================================================

CREATE OR REPLACE FUNCTION public.enforce_deal_document_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  rank_from INTEGER;
  rank_to INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM deals WHERE deals.id = OLD.deal_id)
       OR NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = OLD.account_id) THEN
      RETURN OLD;
    END IF;
    IF OLD.superseded_by IS NOT NULL
       OR OLD.status IN ('approved', 'executed') THEN
      RAISE EXCEPTION 'An approved, executed or superseded document is superseded, not deleted'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;

  -- The profile that uploaded it is gone: ON DELETE SET NULL, nothing else.
  IF OLD.uploaded_by IS NOT NULL AND NEW.uploaded_by IS NULL
     AND to_jsonb(NEW) - 'uploaded_by' = to_jsonb(OLD) - 'uploaded_by'
     AND NOT EXISTS (SELECT 1 FROM profiles p WHERE p.id = OLD.uploaded_by) THEN
    RETURN NEW;
  END IF;

  -- The contact it names was deleted: ON DELETE SET NULL, nothing else.
  IF OLD.contact_id IS NOT NULL AND NEW.contact_id IS NULL
     AND to_jsonb(NEW) - 'contact_id' = to_jsonb(OLD) - 'contact_id'
     AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = OLD.contact_id) THEN
    RETURN NEW;
  END IF;

  IF OLD.superseded_by IS NOT NULL THEN
    RAISE EXCEPTION 'A superseded document cannot change'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    rank_from := CASE OLD.status
      WHEN 'draft' THEN 1 WHEN 'reviewed' THEN 2
      WHEN 'approved' THEN 3 WHEN 'executed' THEN 4 ELSE 0 END;
    rank_to := CASE NEW.status
      WHEN 'draft' THEN 1 WHEN 'reviewed' THEN 2
      WHEN 'approved' THEN 3 WHEN 'executed' THEN 4 ELSE 0 END;
    IF rank_to <= rank_from THEN
      RAISE EXCEPTION 'Document status only moves forward'
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  IF NEW.superseded_by IS NOT NULL AND NEW.superseded_by = NEW.id THEN
    RAISE EXCEPTION 'A document cannot supersede itself'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NEW;
END;
$$;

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

REVOKE ALL ON FUNCTION public.enforce_deal_document_lifecycle() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_invoice_immutability() FROM PUBLIC, anon, authenticated;
