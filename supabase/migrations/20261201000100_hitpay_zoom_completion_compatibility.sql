-- ============================================================
-- QUERY #131
-- HitPay Verified Session Completion Compatibility
-- Purpose: Allow verified Zoom session completion while
-- preserving pending HitPay payments and existing protections.
-- Type: MODIFYING (when executed against a database)
--
-- Requires Zoom verification migrations.
-- REVIEW CANDIDATE - NOT APPROVED FOR PRODUCTION.
-- ============================================================

BEGIN;

-- Integration baseline verification.
DO $integration_guard$
BEGIN
    IF md5(pg_get_functiondef(
        'public.hitpay_protect_session_changes()'::regprocedure
    )) IS DISTINCT FROM
        '1aa357c2ba5ff47d9b98f41e35a510e6'
    THEN
        RAISE EXCEPTION
            'Unexpected HitPay session protection baseline.';
    END IF;
END;
$integration_guard$;


SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Confirm required dependencies.

DO $dependencies$
BEGIN

    IF to_regclass(
        'public.zoom_meeting_completion_evidence'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Zoom completion evidence infrastructure is required.';
    END IF;

    IF to_regclass(
        'public.zoom_verified_meetings'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Zoom verified meeting infrastructure is required.';
    END IF;

    IF to_regprocedure(
        'public.hitpay_protect_session_changes()'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Existing HitPay session protection is required.';
    END IF;

END;
$dependencies$;

-- 2. Preserve existing protection with a limited exception.

CREATE OR REPLACE FUNCTION
public.hitpay_protect_session_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN

    -- Leave sessions without pending HitPay payments unchanged.

    IF NOT EXISTS (
        SELECT 1
        FROM public.payment_transactions t
        WHERE t.session_id = OLD.session_id
          AND t.payment_provider = 'HITPAY'
          AND t.is_sandbox = true
          AND t.transaction_status = 'PENDING_PAYMENT'
    ) THEN
        RETURN NEW;
    END IF;

    -- Preserve admission fee protection.

    IF NEW.admission_fee
        IS DISTINCT FROM OLD.admission_fee
    THEN
        RAISE EXCEPTION
            'Admission fee cannot be changed while HitPay payments are pending.';
    END IF;

    -- Preserve capacity protection.

    IF NEW.capacity < OLD.capacity THEN
        RAISE EXCEPTION
            'Session capacity cannot be reduced while HitPay payments are pending.';
    END IF;

    -- Preserve schedule protection.

    IF NEW.scheduled_start
        IS DISTINCT FROM OLD.scheduled_start
    OR NEW.scheduled_end
        IS DISTINCT FROM OLD.scheduled_end
    THEN
        RAISE EXCEPTION
            'Session schedule cannot be changed while HitPay payments are pending.';
    END IF;

    -- Preserve restricted status transitions.

    IF NEW.session_status
        IS DISTINCT FROM OLD.session_status
    THEN

        IF NEW.session_status::text
            IN ('Cancelled', 'Draft')
        THEN
            RAISE EXCEPTION
                'Resolve pending HitPay payments before changing the session status.';
        END IF;

        -- Limited exception for verified session completion.

        IF NEW.session_status::text = 'Completed' THEN

            -- Require an appropriate previous status.

            IF OLD.session_status::text
                NOT IN ('Upcoming', 'Live')
            THEN
                RAISE EXCEPTION
                    'Invalid verified session completion transition.';
            END IF;

            -- Require the scheduled session to have ended.

            IF OLD.scheduled_end IS NULL
               OR NOT isfinite(OLD.scheduled_end)
               OR OLD.scheduled_end > now()
            THEN
                RAISE EXCEPTION
                    'Session cannot be completed before its scheduled end.';
            END IF;

            -- Allow only status and timestamp changes.
            -- Prevent combining completion with other edits.

            IF (
                to_jsonb(NEW)
                - 'session_status'
                - 'updated_at'
            ) IS DISTINCT FROM (
                to_jsonb(OLD)
                - 'session_status'
                - 'updated_at'
            ) THEN
                RAISE EXCEPTION
                    'Verified completion cannot include other session changes.';
            END IF;

            -- Require valid actual meeting completion evidence.

            IF NOT EXISTS (
                SELECT 1
                FROM public.zoom_meeting_completion_evidence e
                WHERE e.session_id = OLD.session_id
                  AND e.zoom_meeting_id =
                      OLD.zoom_meeting_id::text
                  AND nullif(
                      btrim(e.zoom_meeting_uuid), ''
                  ) IS NOT NULL
                  AND isfinite(e.actual_start)
                  AND isfinite(e.actual_end)
                  AND e.actual_end > e.actual_start
                  AND e.actual_end <= now()
                  AND e.actual_duration_seconds > 0
                  AND e.actual_duration_seconds =
                      extract(
                          epoch FROM
                          e.actual_end - e.actual_start
                      )
            ) THEN
                RAISE EXCEPTION
                    'Verified Zoom completion evidence is required.';
            END IF;

            -- Preserve Zoom meeting lifecycle restrictions.

            IF EXISTS (
                SELECT 1
                FROM public.zoom_verified_meetings v
                WHERE v.session_id = OLD.session_id
                  AND (
                      v.lifecycle_status
                          IS DISTINCT FROM 'ACTIVE'
                      OR v.zoom_meeting_id
                          IS DISTINCT FROM
                          OLD.zoom_meeting_id::text
                      OR OLD.zoom_auto_created IS NOT TRUE
                  )
            ) THEN
                RAISE EXCEPTION
                    'Zoom meeting requires review before completion.';
            END IF;

        END IF;

    END IF;

    -- No payment records are modified or cancelled.

    RETURN NEW;

END;
$function$;

-- 3. Preserve deployed function permissions.

REVOKE ALL ON FUNCTION
public.hitpay_protect_session_changes()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
public.hitpay_protect_session_changes()
TO service_role;

-- Existing trigger remains attached.
-- No trigger replacement is necessary.

COMMIT;
