-- ============================================================
-- QUERY #127
-- Career Path Verified Session Details
-- Purpose: Retrieve qualifying session counts and credit
-- indicators for the authenticated member.
-- Type: MODIFYING (when executed against a database)
--
-- Does not modify stored mastery progress.
-- Does not rewrite existing Zoom or payment functions.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Create an internal verified session retrieval function.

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

-- 2. Reuse the same qualification source for Query #122.
-- This prevents the counter and session indicators
-- from using different qualification rules.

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

    SELECT count(*)::integer
    FROM public.career_path_qualifying_session_ids(
        p_user_id,
        p_node_id
    );

$function$;

-- 3. Create the member-facing session details RPC.

CREATE OR REPLACE FUNCTION
public.member_career_path_session_details(
    p_node_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_node public.career_nodes%ROWTYPE;
    v_qualifying_ids uuid[];
    v_count integer;
    v_prerequisite_met boolean;
    v_sessions jsonb;
BEGIN

    -- Require an authenticated active member.

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.user_id = v_user_id
          AND u.role = 'MEMBER'
          AND u.account_status = 'Active'
    ) THEN
        RAISE EXCEPTION 'Active member account required.';
    END IF;

    SELECT *
    INTO v_node
    FROM public.career_nodes
    WHERE node_id = p_node_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Career Path node not found.';
    END IF;

    -- Retrieve verified qualifying sessions.

    SELECT COALESCE(
        array_agg(q.session_id),
        ARRAY[]::uuid[]
    )
    INTO v_qualifying_ids
    FROM public.career_path_qualifying_session_ids(
        v_user_id,
        p_node_id
    ) q;

    v_count := cardinality(v_qualifying_ids);

    -- Check the preceding mastery tier.

    v_prerequisite_met :=
        v_node.prerequisite_node_id IS NULL
        OR EXISTS (
            SELECT 1
            FROM public.member_skill_progress p
            WHERE p.user_id = v_user_id
              AND p.node_id =
                  v_node.prerequisite_node_id
              AND p.status = 'COMPLETED'
              AND p.progress_percentage = 100
              AND p.completed_at IS NOT NULL
        );

    -- Retrieve visible session details.

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(

                'session_id', s.session_id,

                'title', s.title,

                'scheduled_start', s.scheduled_start,

                'scheduled_end', s.scheduled_end,

                'session_status', s.session_status,

                'admission_fee', s.admission_fee,

                'is_registered',
                    r.registration_id IS NOT NULL,

                'payment_status',
                    r.payment_status,

                'attendance_status',
                    r.attendance_status,

                'qualifies_for_mastery',
                    s.session_id = ANY(v_qualifying_ids),

                'prerequisite_met',
                    v_prerequisite_met,

                'can_request_registration',
                    (
                        v_prerequisite_met
                        AND r.registration_id IS NULL
                        AND s.session_status IN (
                            'Upcoming',
                            'Live'
                        )
                        AND s.scheduled_end > now()
                    )

            )
            ORDER BY
                s.scheduled_start,
                s.session_id
        ),
        '[]'::jsonb
    )
    INTO v_sessions

    FROM public.training_sessions s

    LEFT JOIN public.session_registrations r
      ON r.session_id = s.session_id
     AND r.user_id = v_user_id

    WHERE s.node_id = p_node_id

      AND s.area_of_expertise =
          v_node.area_of_expertise

      AND (
          (
              s.session_status IN (
                  'Upcoming',
                  'Live'
              )
              AND s.scheduled_end > now()
          )
          OR (
              s.session_status = 'Completed'
              AND r.registration_id IS NOT NULL
          )
      );

    -- Return verified counts without modifying progress.

    RETURN jsonb_build_object(

        'node_id',
            p_node_id,

        'required_completion_count',
            v_node.required_completion_count,

        'qualifying_session_count',
            v_count,

        'remaining_qualifying_sessions',
            GREATEST(
                0,
                v_node.required_completion_count - v_count
            ),

        'prerequisite_met',
            v_prerequisite_met,

        'sessions',
            v_sessions

    );

END;
$function$;

-- 4. Protect internal functions.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_qualifying_session_ids(uuid, uuid),
public.career_path_count_qualifying_sessions(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

-- 5. Allow authenticated members to retrieve
-- only their own session details.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.member_career_path_session_details(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION
public.member_career_path_session_details(uuid)
TO authenticated;

COMMIT;
