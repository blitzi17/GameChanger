-- ============================================================
-- QUERY #128
-- Career Path Session Progress Synchronization
-- Purpose: Refresh mastery progress after verified attendance.
-- Type: MODIFYING (when executed against a database)
--
-- Reuses the verified attendance and progression engines.
-- Does not rewrite existing Zoom or payment functions.
-- Automatic invocation requires coordinated integration.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Confirm required Career Path dependencies.

DO $career_dependencies$
BEGIN

    IF to_regprocedure(
        'public.career_path_refresh_progress(uuid,uuid)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Career Path verified progress refresh is required.';
    END IF;

    IF to_regprocedure(
        'public.career_path_qualifying_session_ids(uuid,uuid)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Career Path verified session retrieval is required.';
    END IF;

END;
$career_dependencies$;

-- 2. Create the session synchronization function.

CREATE OR REPLACE FUNCTION
public.career_path_sync_session_progress(
    p_session_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_session public.training_sessions%ROWTYPE;
    v_member record;
    v_processed integer := 0;
    v_skipped integer := 0;
    v_result jsonb;
    v_results jsonb := '[]'::jsonb;
BEGIN

    IF p_session_id IS NULL THEN
        RAISE EXCEPTION 'Session ID is required.';
    END IF;

    -- Serialize synchronization with session changes.

    SELECT *
    INTO v_session
    FROM public.training_sessions
    WHERE session_id = p_session_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Training session not found.';
    END IF;

    -- Preserve sessions without Career Path assignments.

    IF v_session.node_id IS NULL THEN
        RETURN jsonb_build_object(
            'session_id', p_session_id,
            'status', 'UNASSIGNED_SESSION',
            'processed_members', 0
        );
    END IF;

    -- Require completed sessions.

    IF v_session.session_status <> 'Completed'
       OR v_session.scheduled_end IS NULL
       OR v_session.scheduled_end > now()
    THEN
        RAISE EXCEPTION
            'Session is not ready for Career Path synchronization.';
    END IF;

    -- Require actual Zoom completion evidence.

    IF NOT EXISTS (
        SELECT 1
        FROM public.zoom_meeting_completion_evidence e
        WHERE e.session_id = p_session_id
          AND e.zoom_meeting_id =
              v_session.zoom_meeting_id::text
          AND e.actual_end <= now()
          AND e.actual_duration_seconds > 0
    ) THEN
        RAISE EXCEPTION
            'Verified meeting completion evidence is required.';
    END IF;

    -- 3. Process registered active members.

    FOR v_member IN

        SELECT DISTINCT r.user_id

        FROM public.session_registrations r

        JOIN public.users u
          ON u.user_id = r.user_id

        WHERE r.session_id = p_session_id
          AND r.attendance_status = 'ATTENDED'
          AND u.role = 'MEMBER'
          AND u.account_status = 'Active'

        ORDER BY r.user_id

    LOOP

        -- Serialize progress updates for this member.

        PERFORM 1
        FROM public.users
        WHERE user_id = v_member.user_id
          AND role = 'MEMBER'
          AND account_status = 'Active'
        FOR UPDATE;

        IF NOT FOUND THEN
            v_skipped := v_skipped + 1;
            CONTINUE;
        END IF;

        -- Require this specific session to qualify.

        IF NOT EXISTS (
            SELECT 1
            FROM public.career_path_qualifying_session_ids(
                v_member.user_id,
                v_session.node_id
            ) q
            WHERE q.session_id = p_session_id
        ) THEN
            v_skipped := v_skipped + 1;
            CONTINUE;
        END IF;

        -- Protect mastery prerequisites.

        IF EXISTS (
            SELECT 1
            FROM public.career_nodes n
            WHERE n.node_id = v_session.node_id
              AND n.prerequisite_node_id IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1
                  FROM public.member_skill_progress p
                  WHERE p.user_id = v_member.user_id
                    AND p.node_id =
                        n.prerequisite_node_id
                    AND p.status = 'COMPLETED'
                    AND p.progress_percentage = 100
                    AND p.completed_at IS NOT NULL
              )
        ) THEN
            v_skipped := v_skipped + 1;
            CONTINUE;
        END IF;

        -- Refresh using the complete verified session count.
        -- Never increment progress using an arbitrary value.

        v_result :=
            public.career_path_refresh_progress(
                v_member.user_id,
                v_session.node_id
            );

        v_results :=
            v_results || jsonb_build_array(v_result);

        v_processed := v_processed + 1;

    END LOOP;

    -- 4. Return the synchronization summary.

    RETURN jsonb_build_object(
        'session_id', p_session_id,
        'node_id', v_session.node_id,
        'status', 'SYNCHRONIZED',
        'processed_members', v_processed,
        'skipped_members', v_skipped,
        'results', v_results
    );

END;
$function$;

-- 5. Restrict synchronization to the trusted backend.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_sync_session_progress(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION
public.career_path_sync_session_progress(uuid)
TO service_role;

COMMIT;
