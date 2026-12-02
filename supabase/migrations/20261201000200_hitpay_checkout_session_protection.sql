-- ============================================================
-- QUERY #141
-- HitPay Checkout Session Eligibility Protection
-- Purpose: Prevent checkout claiming and saving after
-- a session becomes unavailable or expires.
-- Type: MODIFYING
--
-- REVIEW CANDIDATE - LOCAL TESTING ONLY
-- NOT APPROVED FOR SHARED DATABASE DEPLOYMENT
-- ============================================================

BEGIN;

-- Integration baseline verification.
DO $integration_guard$
BEGIN
    IF md5(pg_get_functiondef(
        'public.hitpay_claim_checkout(uuid,uuid)'::regprocedure
    )) IS DISTINCT FROM
        'f31bd92e6ccc99ca33d70749129e3ce1'
    THEN
        RAISE EXCEPTION
            'Unexpected HitPay checkout claim baseline.';
    END IF;

    IF md5(pg_get_functiondef(
        'public.hitpay_save_checkout(uuid,uuid,text,text)'::regprocedure
    )) IS DISTINCT FROM
        '60e150853880e35d6adb2b39db2ffacf'
    THEN
        RAISE EXCEPTION
            'Unexpected HitPay checkout save baseline.';
    END IF;

    IF md5(pg_get_functiondef(
        'public.hitpay_preserve_gateway_evidence(uuid,uuid,text)'::regprocedure
    )) IS DISTINCT FROM
        '0b2d7726a4c5024b80f55626c6992780'
    THEN
        RAISE EXCEPTION
            'Unexpected gateway evidence recovery baseline.';
    END IF;
END;
$integration_guard$;


SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Verify required dependencies.

DO $dependencies$
BEGIN

    IF to_regprocedure(
        'public.hitpay_claim_checkout(uuid,uuid)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Existing checkout claim function is missing.';
    END IF;

    IF to_regprocedure(
        'public.hitpay_save_checkout(uuid,uuid,text,text)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Existing checkout save function is missing.';
    END IF;

    IF to_regprocedure(
        'public.hitpay_preserve_gateway_evidence(uuid,uuid,text)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Gateway evidence recovery function is missing.';
    END IF;

END;
$dependencies$;

-- 2. Internal session availability and locking helper.
-- Lock the session before modifying the payment transaction.

CREATE OR REPLACE FUNCTION
public.hitpay_lock_checkout_session(
    p_transaction_id uuid,
    p_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE

    v_session_id uuid;
    v_session public.training_sessions%ROWTYPE;

BEGIN

    SELECT t.session_id
    INTO v_session_id
    FROM public.payment_transactions t
    WHERE t.transaction_id = p_transaction_id
      AND t.user_id = p_user_id
      AND t.payment_provider = 'HITPAY'
      AND t.is_sandbox = true
      AND t.transaction_status = 'PENDING_PAYMENT';

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    SELECT s.*
    INTO v_session
    FROM public.training_sessions s
    WHERE s.session_id = v_session_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF v_session.session_status::text NOT IN (
        'Upcoming',
        'Live'
    ) THEN
        RETURN false;
    END IF;

    IF v_session.scheduled_end IS NULL
       OR NOT isfinite(v_session.scheduled_end)
       OR v_session.scheduled_end <= clock_timestamp()
    THEN
        RETURN false;
    END IF;

    IF public.hitpay_is_sandbox_allowed(
        p_user_id,
        v_session_id
    ) IS NOT TRUE THEN
        RETURN false;
    END IF;

    RETURN true;

END;
$function$;

REVOKE ALL PRIVILEGES
ON FUNCTION public.hitpay_lock_checkout_session(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

-- 3. Protect checkout claiming.

CREATE OR REPLACE FUNCTION public.hitpay_claim_checkout(
    p_transaction_id uuid,
    p_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE

    v_updated integer;

BEGIN

    IF NOT public.hitpay_lock_checkout_session(
        p_transaction_id,
        p_user_id
    ) THEN
        RETURN false;
    END IF;

    UPDATE public.payment_transactions t
    SET
        checkout_state = 'CREATING',
        checkout_claimed_at = now()
    WHERE t.transaction_id = p_transaction_id
      AND t.user_id = p_user_id
      AND t.payment_provider = 'HITPAY'
      AND t.is_sandbox = true
      AND t.transaction_status = 'PENDING_PAYMENT'
      AND t.checkout_state = 'NOT_STARTED'
      AND t.gateway_request_id IS NULL
      AND t.gateway_verified_at IS NULL
      AND t.reconciliation_required = false
      AND public.hitpay_is_sandbox_allowed(
          t.user_id,
          t.session_id
      )
      AND EXISTS (
          SELECT 1
          FROM public.training_sessions s
          WHERE s.session_id = t.session_id
            AND s.session_status::text IN (
                'Upcoming',
                'Live'
            )
            AND isfinite(s.scheduled_end)
            AND s.scheduled_end > clock_timestamp()
      );

    GET DIAGNOSTICS v_updated = ROW_COUNT;

    RETURN v_updated = 1;

END;
$function$;

-- 4. Protect checkout saving.
-- A rejected save leaves the transaction in its existing
-- state so the Edge Function can preserve gateway evidence.

CREATE OR REPLACE FUNCTION public.hitpay_save_checkout(
    p_transaction_id uuid,
    p_user_id uuid,
    p_gateway_request_id text,
    p_checkout_url text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE

    v_updated integer;

BEGIN

    IF NULLIF(TRIM(p_gateway_request_id), '') IS NULL
       OR p_checkout_url IS NULL
       OR p_checkout_url NOT LIKE 'https://%'
    THEN

        RAISE EXCEPTION
            'Invalid checkout information.';

    END IF;

    IF NOT public.hitpay_lock_checkout_session(
        p_transaction_id,
        p_user_id
    ) THEN
        RETURN false;
    END IF;

    UPDATE public.payment_transactions t
    SET
        gateway_request_id = p_gateway_request_id,
        gateway_checkout_url = p_checkout_url,
        checkout_state = 'CREATED'
    WHERE t.transaction_id = p_transaction_id
      AND t.user_id = p_user_id
      AND t.payment_provider = 'HITPAY'
      AND t.is_sandbox = true
      AND t.transaction_status = 'PENDING_PAYMENT'
      AND t.checkout_state = 'CREATING'
      AND t.gateway_request_id IS NULL
      AND t.gateway_verified_at IS NULL
      AND t.hitpay_reference_id IS NULL
      AND t.reconciliation_required = false
      AND EXISTS (
          SELECT 1
          FROM public.training_sessions s
          WHERE s.session_id = t.session_id
            AND s.session_status::text IN (
                'Upcoming',
                'Live'
            )
            AND isfinite(s.scheduled_end)
            AND s.scheduled_end > clock_timestamp()
      );

    GET DIAGNOSTICS v_updated = ROW_COUNT;

    RETURN v_updated = 1;

END;
$function$;

-- 5. Preserve service-role-only execution.

REVOKE ALL PRIVILEGES
ON FUNCTION public.hitpay_claim_checkout(uuid, uuid)
FROM PUBLIC, anon, authenticated;

REVOKE ALL PRIVILEGES
ON FUNCTION public.hitpay_save_checkout(uuid, uuid, text, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
ON FUNCTION public.hitpay_claim_checkout(uuid, uuid)
TO service_role;

GRANT EXECUTE
ON FUNCTION public.hitpay_save_checkout(uuid, uuid, text, text)
TO service_role;

-- Gateway evidence recovery, reconciliation,
-- payment finalization, and Zoom functions remain unchanged.

COMMIT;
