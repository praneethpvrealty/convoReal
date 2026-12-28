-- ============================================================
-- 20261227122254_marketplace_paid_flows.sql
-- A paid Marketplace flow is turned on only after it is bought, and a
-- purchase is never forgotten.
--
-- Publishing an item copies the whole flow into every workspace as a
-- draft. The Marketplace route asks for payment, but the copy is an
-- ordinary row in flows, so any agent could turn it on from the Flows
-- page, or with their own login, without paying.
--
--   1. Entitlements first. provision_marketplace_item_for_account() set a
--      re-created copy back to 'provisioned' even when the workspace had
--      paid, so it was asked to pay again. It now keeps the purchase, or
--      the 'enabled' of a workspace that used the item while it was free.
--      Rows that already lost either are restored, because step 2 would
--      otherwise take away a flow those workspaces can turn on today: a
--      free copy turned on from the Flows page was never recorded, so one
--      that is on, or has ever run, counts as used.
--   2. A trigger on flows refuses to turn on an unpaid copy of a priced
--      item. PostgREST answers PT402 as HTTP 402. A copy of a free item
--      is recorded as 'enabled' when it is turned on, as the Marketplace
--      route already does, so pricing the item later never locks out a
--      workspace that started using it while it was free.
--
-- A flow that is already on is left alone: the trigger runs only when a
-- flow goes from another status to 'active'.
--
-- Not additive: it replaces a live function, rewrites rows and adds a
-- check to flows. Apply after the PR is merged.
-- ============================================================

CREATE OR REPLACE FUNCTION public.provision_marketplace_item_for_account(
  p_marketplace_item_id UUID,
  p_account_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item marketplace_items%ROWTYPE;
  v_owner_user_id UUID;
  v_flow_id UUID;
  v_existing UUID;
BEGIN
  -- Idempotency: skip if this account already has this item with a live
  -- flow copy. If the user deleted their copy, re-provision it.
  SELECT id, flow_id INTO v_existing, v_flow_id
  FROM account_marketplace_items
  WHERE account_id = p_account_id AND marketplace_item_id = p_marketplace_item_id
  LIMIT 1;
  IF v_existing IS NOT NULL AND v_flow_id IS NOT NULL THEN
    RETURN v_existing;
  END IF;

  SELECT * INTO v_item FROM marketplace_items WHERE id = p_marketplace_item_id;
  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Marketplace item not found: %', p_marketplace_item_id;
  END IF;
  IF NOT v_item.published THEN
    RAISE EXCEPTION 'Cannot provision unpublished item: %', p_marketplace_item_id;
  END IF;

  SELECT owner_user_id INTO v_owner_user_id
  FROM accounts
  WHERE id = p_account_id;
  IF v_owner_user_id IS NULL THEN
    RAISE EXCEPTION 'Account not found: %', p_account_id;
  END IF;

  -- Create the disabled flow copy.
  INSERT INTO flows (
    user_id, account_id, name, description, status,
    trigger_type, trigger_config, entry_node_id, fallback_policy
  ) VALUES (
    v_owner_user_id, p_account_id, v_item.name, v_item.description, 'draft',
    v_item.trigger_type, v_item.trigger_config, v_item.entry_node_id, v_item.fallback_policy
  )
  RETURNING id INTO v_flow_id;

  -- Copy snapshot nodes.
  INSERT INTO flow_nodes (flow_id, node_key, node_type, config, position_x, position_y)
  SELECT v_flow_id, node_key, node_type, config, position_x, position_y
  FROM marketplace_item_nodes
  WHERE marketplace_item_id = p_marketplace_item_id;

  -- Record or restore provisioning.
  IF v_existing IS NULL THEN
    INSERT INTO account_marketplace_items (
      account_id, marketplace_item_id, status, flow_id
    ) VALUES (
      p_account_id, p_marketplace_item_id, 'provisioned', v_flow_id
    )
    RETURNING id INTO v_existing;
  ELSE
    UPDATE account_marketplace_items
    SET flow_id = v_flow_id,
        status = CASE
          WHEN purchased_at IS NOT NULL THEN 'purchased'
          ELSE status
        END
    WHERE id = v_existing;
  END IF;

  RETURN v_existing;
END;
$$;

UPDATE public.account_marketplace_items
SET status = 'purchased'
WHERE status = 'provisioned' AND purchased_at IS NOT NULL;

UPDATE public.account_marketplace_items a
SET status = 'enabled'
FROM public.flows f, public.marketplace_items m
WHERE f.id = a.flow_id
  AND m.id = a.marketplace_item_id
  AND a.status = 'provisioned'
  AND m.price_cents = 0
  AND (f.status = 'active' OR f.execution_count > 0);

CREATE OR REPLACE FUNCTION public.guard_marketplace_flow_activation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_copy_id UUID;
  v_price INT;
BEGIN
  SELECT a.id, m.price_cents INTO v_copy_id, v_price
  FROM account_marketplace_items a
  JOIN marketplace_items m ON m.id = a.marketplace_item_id
  WHERE a.flow_id = NEW.id AND a.status = 'provisioned'
  LIMIT 1;

  IF v_copy_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF v_price > 0 THEN
    RAISE EXCEPTION 'This is a paid Marketplace flow. Buy it under Marketplace on the Flows page to turn it on.'
      USING ERRCODE = 'PT402';
  END IF;

  UPDATE account_marketplace_items SET status = 'enabled' WHERE id = v_copy_id;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_marketplace_flow_activation()
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER trg_guard_marketplace_flow_activation
  BEFORE UPDATE OF status ON public.flows
  FOR EACH ROW
  WHEN (NEW.status = 'active' AND OLD.status IS DISTINCT FROM 'active')
  EXECUTE FUNCTION public.guard_marketplace_flow_activation();
