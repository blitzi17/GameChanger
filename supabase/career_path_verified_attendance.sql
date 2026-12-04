
-- ============================================================
-- Career Path Verified Attendance
--
-- Count distinct qualifying sessions using:
--   1. Valid Career Path assignment.
--   2. Verified session completion.
--   3. Eligible registration and payment.
--   4. Verified Zoom attendance of at least 80%.
--   5. Sandbox payment exclusion.
--
-- Existing Zoom and HitPay functions remain unchanged.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Validate required dependencies.
DO $career_dependencies$
BEGIN

    IF to_regclass(
        'public.zoom_meeting_completion_evidence'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Actual Zoom meeting evidence migration is required.';
    END IF;

    IF to_regclass(
        'public.zoom_verified_meetings'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Verified Zoom meeting migration is required.';
    END IF;

    IF to_regprocedure(
        'public.zoom_attendance_payment_eligible(uuid)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Zoom payment eligibility function is required.';
    END IF;

    IF to_regprocedure(
        'public.career_path_apply_progress(uuid,uuid,integer)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Career Path progression engine is required.';
    END IF;

    IF (
        SELECT COUNT(*)
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'attendance_logs'
          AND column_name IN (
              'zoom_identity_verified',
              'zoom_duration_seconds'
          )
    ) <> 2 THEN
        RAISE EXCEPTION
            'Verified Zoom attendance columns are required.';
    END IF;

    IF (
        SELECT COUNT(*)
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'payment_transactions'
          AND column_name IN (
              'registration_id',
              'user_id',
              'session_id',
              'is_sandbox',
              'transaction_status'
          )
    ) <> 5 THEN
        RAISE EXCEPTION
            'Required payment verification columns are missing.';
    END IF;

END;
$career_dependencies$;

-- 2. Retrieve distinct qualifying session IDs.
-- This function is the central qualification source.

CREATE OR REPLACE FUNCTION
public.career_path_qualifying_session_ids(
    p_user_id uuid,
    p_node_id uuid
)
RETURNS TABLE (
    session_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$

    SELECT DISTINCT s.session_id

    FROM public.training_sessions s

    JOIN public.career_nodes n
      ON n.node_id = s.node_id
     AND n.area_of_expertise =
         s.area_of_expertise

    JOIN public.session_registrations r
      ON r.session_id = s.session_id

    JOIN public.users u
      ON u.user_id = r.user_id

    JOIN public.zoom_meeting_completion_evidence e
      ON e.session_id = s.session_id
     AND e.zoom_meeting_id =
         s.zoom_meeting_id::text

    WHERE r.user_id = p_user_id
      AND s.node_id = p_node_id

      -- Require an active member account.
      AND u.role = 'MEMBER'
      AND u.account_status = 'Active'

      -- Require a completed session.
      AND s.session_status = 'Completed'
      AND s.scheduled_end <= now()

      -- Require actual meeting completion evidence.
      AND e.actual_end <= now()
      AND e.actual_duration_seconds > 0

      -- Require eligible attendance and registration.
      AND r.attendance_status = 'ATTENDED'

      AND r.payment_status IN (
          'FREE',
          'PAID',
          'WAIVED'
      )

      AND r.zoom_access_released IS TRUE

      -- Preserve existing Zoom payment eligibility rules.
      AND public.zoom_attendance_payment_eligible(
          r.registration_id
      ) IS TRUE

      -- Exclude successful sandbox payments from
      -- real Career Path mastery achievements.
      --
      -- Pending or failed sandbox attempts alone
      -- do not disqualify an otherwise eligible registration.

      AND NOT EXISTS (
          SELECT 1
          FROM public.payment_transactions pt

          WHERE pt.user_id = r.user_id
            AND pt.session_id = s.session_id

            AND pt.is_sandbox IS TRUE
            AND pt.transaction_status = 'PAID'

            AND (
                pt.registration_id = r.registration_id
                OR pt.registration_id IS NULL
            )
      )

      -- Exclude meetings requiring verification review.
      AND NOT EXISTS (
          SELECT 1
          FROM public.zoom_verified_meetings v

          WHERE v.session_id = s.session_id

            AND (
                v.lifecycle_status <> 'ACTIVE'

                OR v.zoom_meeting_id
                    IS DISTINCT FROM
                    s.zoom_meeting_id::text

                OR s.zoom_auto_created IS NOT TRUE
            )
      )

      -- Require verified attendance of at least 80%
      -- using the actual Zoom meeting duration.

      AND EXISTS (
          SELECT 1
          FROM public.attendance_logs l

          WHERE l.session_id = s.session_id
            AND l.user_id = r.user_id

            AND l.zoom_identity_verified IS TRUE
            AND l.zoom_duration_seconds IS NOT NULL
            AND l.meets_80_percent_threshold IS TRUE

            AND l.zoom_duration_seconds
                BETWEEN 0 AND e.actual_duration_seconds

            AND l.zoom_duration_seconds::numeric * 100
                >= e.actual_duration_seconds::numeric * 80

            AND NULLIF(
                btrim(l.zoom_user_email),
                ''
            ) IS NOT NULL
      );

$function$;

-- 3. Count qualifying sessions.
-- Reuse the central qualification function to prevent
-- inconsistent attendance and sandbox payment rules.

CREATE OR REPLACE FUNCTION
public.career_path_count_qualifying_sessions(
    p_user_id uuid,
    p_node_id uuid
)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$

    SELECT COUNT(*)::integer
    FROM public.career_path_qualifying_session_ids(
        p_user_id,
        p_node_id
    );

$function$;

-- 4. Refresh mastery progress using verified evidence.
-- Callers cannot provide arbitrary qualifying counts.

CREATE OR REPLACE FUNCTION
public.career_path_refresh_progress(
    p_user_id uuid,
    p_node_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_count integer;
BEGIN

    IF p_user_id IS NULL
       OR p_node_id IS NULL
    THEN
        RAISE EXCEPTION
            'Member ID and Career Path node ID are required.';
    END IF;

    -- Serialize progress updates for this member.
    PERFORM 1
    FROM public.users

    WHERE user_id = p_user_id
      AND role = 'MEMBER'
      AND account_status = 'Active'

    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Active member account required.';
    END IF;

    -- Validate the requested mastery node.
    IF NOT EXISTS (
        SELECT 1
        FROM public.career_nodes
        WHERE node_id = p_node_id
    ) THEN
        RAISE EXCEPTION
            'Career Path node not found.';
    END IF;

    -- Calculate progress from verified database evidence.
    v_count :=
        public.career_path_count_qualifying_sessions(
            p_user_id,
            p_node_id
        );

    -- Reuse the internal progression engine.
    RETURN public.career_path_apply_progress(
        p_user_id,
        p_node_id,
        v_count
    );

END;
$function$;

-- 5. Protect internal qualification functions.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_qualifying_session_ids(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_count_qualifying_sessions(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_apply_progress(uuid, uuid, integer)
FROM PUBLIC, anon, authenticated, service_role;

-- 6. Restrict progress refresh to trusted backend access.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_refresh_progress(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION
public.career_path_refresh_progress(uuid, uuid)
TO service_role;

COMMIT;
