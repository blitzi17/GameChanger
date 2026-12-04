
-- ============================================================
-- Career Path Session Assignment Protection
--
-- Protects expertise and mastery tier assignments.
--
-- Allows reassignment after conclusively unsuccessful
-- payment attempts without unresolved checkout obligations.
--
-- Preserves existing unassigned sessions.
-- Does not modify existing Zoom or HitPay functions.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Protect session assignments.

CREATE OR REPLACE FUNCTION
public.career_path_protect_session_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN

    -- 2. Protect existing session assignments.

    IF TG_OP = 'UPDATE' THEN

        -- Allow unrelated session updates.

        IF NEW.node_id IS NOT DISTINCT FROM OLD.node_id
           AND NEW.area_of_expertise
               IS NOT DISTINCT FROM OLD.area_of_expertise
        THEN
            RETURN NEW;
        END IF;

        -- Only draft and upcoming sessions may be reassigned.

        IF OLD.session_status NOT IN (
            'Draft',
            'Upcoming'
        ) THEN
            RAISE EXCEPTION
                'Career Path assignment cannot be changed for this session.';
        END IF;

        -- Prevent reassignment during completion,
        -- cancellation or transition to a live session.

        IF NEW.session_status NOT IN (
            'Draft',
            'Upcoming'
        ) THEN
            RAISE EXCEPTION
                'Career Path reassignment cannot accompany this status transition.';
        END IF;

        -- Draft sessions may have provisional schedules.
        -- Upcoming sessions must not have started.

        IF OLD.session_status = 'Upcoming'
           AND (
               OLD.scheduled_start IS NULL
               OR NOT isfinite(OLD.scheduled_start)
               OR OLD.scheduled_start <= clock_timestamp()
           )
        THEN
            RAISE EXCEPTION
                'Career Path assignment cannot change after the session starts.';
        END IF;

        IF NEW.session_status = 'Upcoming'
           AND (
               NEW.scheduled_start IS NULL
               OR NOT isfinite(NEW.scheduled_start)
               OR NEW.scheduled_start <= clock_timestamp()
           )
        THEN
            RAISE EXCEPTION
                'An upcoming session must have a valid future start time.';
        END IF;

        -- 3. Protect existing registrations.

        IF EXISTS (
            SELECT 1
            FROM public.session_registrations r
            WHERE r.session_id = OLD.session_id
        ) THEN
            RAISE EXCEPTION
                'Career Path assignment is protected by existing registrations.';
        END IF;

        -- 4. Protect payment obligations.
        --
        -- Reassignment is permitted only when every
        -- existing payment is conclusively unsuccessful.
        --
        -- A failed or cancelled local transaction alone
        -- does not establish gateway checkout closure.

        IF EXISTS (
            SELECT 1
            FROM public.payment_transactions t

            WHERE t.session_id = OLD.session_id

              AND (
                  t.transaction_status::text
                      NOT IN ('FAILED', 'CANCELLED')

                  OR t.registration_id IS NOT NULL

                  OR t.reconciliation_required
                      IS DISTINCT FROM false

                  OR t.reconciliation_reason IS NOT NULL

                  OR t.reconciliation_requested_at
                      IS NOT NULL

                  OR t.checkout_state
                      IS DISTINCT FROM 'NOT_STARTED'

                  OR t.checkout_claimed_at IS NOT NULL

                  OR t.gateway_request_id IS NOT NULL

                  OR t.gateway_checkout_url IS NOT NULL

                  OR t.gateway_verified_at IS NOT NULL

                  OR t.hitpay_reference_id IS NOT NULL

                  OR t.hmac_signature IS NOT NULL

                  OR t.gateway_payload IS NOT NULL

                  OR t.confirmed_at IS NOT NULL
              )
        ) THEN
            RAISE EXCEPTION
                'Career Path assignment is protected by existing or unresolved payment obligations.';
        END IF;

        -- 5. Prevent removal of published assignments.

        IF OLD.node_id IS NOT NULL
           AND NEW.node_id IS NULL
           AND OLD.session_status = 'Upcoming'
        THEN
            RAISE EXCEPTION
                'A published Career Path assignment cannot be removed.';
        END IF;

    END IF;

    -- 6. Preserve compatibility with unassigned sessions.
    --
    -- Mandatory assignment during publishing is enforced
    -- separately by the publishing protection trigger.

    IF NEW.node_id IS NULL THEN
        RETURN NEW;
    END IF;

    -- 7. Validate expertise and mastery tier consistency.

    IF NOT EXISTS (
        SELECT 1
        FROM public.career_nodes n

        WHERE n.node_id = NEW.node_id

          AND n.area_of_expertise =
              NEW.area_of_expertise
    ) THEN
        RAISE EXCEPTION
            'The selected mastery tier does not match the area of expertise.';
    END IF;

    RETURN NEW;

END;
$function$;

-- 8. Restrict direct function execution.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_protect_session_assignment()
FROM PUBLIC, anon, authenticated, service_role;

-- 9. Install the assignment protection trigger.

DROP TRIGGER IF EXISTS
trg_career_path_session_assignment
ON public.training_sessions;

CREATE TRIGGER trg_career_path_session_assignment
BEFORE INSERT OR UPDATE OF node_id, area_of_expertise
ON public.training_sessions
FOR EACH ROW
EXECUTE FUNCTION
public.career_path_protect_session_assignment();

COMMIT;
