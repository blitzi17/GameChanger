-- ============================================================
-- QUERY #122
-- Career Path Verified Attendance Counter
-- Purpose: Count distinct qualifying sessions using verified
-- Zoom attendance and payment eligibility.
-- Type: MODIFYING (when executed against a database)
--
-- Requires the latest Zoom attendance migrations.
-- Does not modify existing Zoom or payment functions.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Confirm required Zoom dependencies.

DO $career_dependencies$
BEGIN

    IF to_regclass(
        'public.zoom_meeting_completion_evidence'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Actual Zoom meeting evidence migration is required.';
    END IF;

    IF to_regprocedure(
        'public.zoom_attendance_payment_eligible(uuid)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Zoom payment eligibility function is required.';
    END IF;

    IF (
        SELECT count(*)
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

END;
$career_dependencies$;

-- 2. Count distinct qualifying sessions.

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

    SELECT count(DISTINCT s.session_id)::integer

    FROM public.training_sessions s

    JOIN public.career_nodes n
      ON n.node_id = s.node_id
     AND n.area_of_expertise = s.area_of_expertise

    JOIN public.session_registrations r
      ON r.session_id = s.session_id

    JOIN public.users u
      ON u.user_id = r.user_id

    JOIN public.zoom_meeting_completion_evidence e
      ON e.session_id = s.session_id
     AND e.zoom_meeting_id = s.zoom_meeting_id::text

    WHERE r.user_id = p_user_id

      AND s.node_id = p_node_id

      AND u.role = 'MEMBER'

      AND u.account_status = 'Active'

      AND s.session_status = 'Completed'

      AND s.scheduled_end <= now()

      AND e.actual_end <= now()

      AND e.actual_duration_seconds > 0

      AND r.attendance_status = 'ATTENDED'

      AND r.payment_status IN (
          'FREE',
          'PAID',
          'WAIVED'
      )

      AND r.zoom_access_released IS TRUE

      AND public.zoom_attendance_payment_eligible(
          r.registration_id
      )

      -- Exclude meetings requiring review.

      AND NOT EXISTS (
          SELECT 1
          FROM public.zoom_verified_meetings v
          WHERE v.session_id = s.session_id
            AND (
                v.lifecycle_status <> 'ACTIVE'
                OR v.zoom_meeting_id
                   IS DISTINCT FROM s.zoom_meeting_id::text
                OR s.zoom_auto_created IS NOT TRUE
            )
      )

      -- Require verified qualifying attendance.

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

            AND nullif(
                btrim(l.zoom_user_email), ''
            ) IS NOT NULL
      );

$function$;

-- 3. Refresh progress using the verified count.
-- The caller cannot supply an arbitrary session count.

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

    -- Calculate the qualifying count from database evidence.

    v_count :=
        public.career_path_count_qualifying_sessions(
            p_user_id,
            p_node_id
        );

    -- Reuse the progression engine from Query #121.

    RETURN public.career_path_apply_progress(
        p_user_id,
        p_node_id,
        v_count
    );

END;
$function$;

-- 4. Restrict internal functions.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_count_qualifying_sessions(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_apply_progress(uuid, uuid, integer)
FROM PUBLIC, anon, authenticated, service_role;

-- 5. Allow only trusted backend progress refresh.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_refresh_progress(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION
public.career_path_refresh_progress(uuid, uuid)
TO service_role;

COMMIT;
