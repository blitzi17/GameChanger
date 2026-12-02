
-- ============================================================
-- Career Path Session Progress Synchronization
--
-- Refresh member mastery progress after verified attendance.
--
-- Reuses the centralized qualification engine.
-- Excludes sandbox-paid attendance from mastery progress.
-- Prevents duplicate session contributions.
-- Preserves existing member achievements.
--
-- Automatic invocation will be connected to the existing
-- admin attendance completion workflow during integration.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Validate required dependencies.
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
    v_node public.career_nodes%ROWTYPE;
    v_member record;

    v_processed integer := 0;
    v_skipped integer := 0;

    v_inactive integer := 0;
    v_not_qualified integer := 0;
    v_prerequisite_locked integer := 0;

    v_result jsonb;
    v_results jsonb := '[]'::jsonb;
BEGIN

    -- 3. Validate the session identifier.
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

    -- 4. Preserve existing unassigned sessions.
    IF v_session.node_id IS NULL THEN

        RETURN jsonb_build_object(
            'session_id', p_session_id,
            'status', 'UNASSIGNED_SESSION',
            'processed_members', 0,
            'skipped_members', 0,
            'results', '[]'::jsonb
        );

    END IF;

    -- 5. Validate the Career Path assignment.
    SELECT *
    INTO v_node
    FROM public.career_nodes
    WHERE node_id = v_session.node_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Assigned Career Path node not found.';
    END IF;

    IF v_node.area_of_expertise
        IS DISTINCT FROM v_session.area_of_expertise
    THEN
        RAISE EXCEPTION
            'Session expertise does not match its Career Path node.';
    END IF;

    -- 6. Require a completed training session.
    IF v_session.session_status
           IS DISTINCT FROM 'Completed'
       OR v_session.scheduled_end IS NULL
       OR v_session.scheduled_end > now()
    THEN
        RAISE EXCEPTION
            'Session is not ready for Career Path synchronization.';
    END IF;

    -- 7. Require actual Zoom completion evidence.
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

    -- 8. Process members with recorded attended status.
    -- Deterministic ordering reduces concurrency conflicts.

    FOR v_member IN

        SELECT DISTINCT r.user_id

        FROM public.session_registrations r

        WHERE r.session_id = p_session_id
          AND r.attendance_status = 'ATTENDED'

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

            v_inactive := v_inactive + 1;
            v_skipped := v_skipped + 1;

            CONTINUE;

        END IF;

        -- 9. Require this specific session to qualify.
        --
        -- The centralized qualification function handles:
        --   Verified Zoom identity and duration
        --   Minimum 80% attendance
        --   Eligible payment and registration
        --   Sandbox payment exclusion
        --   Distinct session contributions

        IF NOT EXISTS (
            SELECT 1
            FROM public.career_path_qualifying_session_ids(
                v_member.user_id,
                v_session.node_id
            ) q

            WHERE q.session_id = p_session_id
        ) THEN

            v_not_qualified := v_not_qualified + 1;
            v_skipped := v_skipped + 1;

            CONTINUE;

        END IF;

        -- 10. Protect mastery prerequisites.
        IF v_node.prerequisite_node_id IS NOT NULL

           AND NOT EXISTS (
               SELECT 1
               FROM public.member_skill_progress p

               JOIN public.career_nodes n
                 ON n.node_id = p.node_id

               WHERE p.user_id = v_member.user_id

                 AND p.node_id =
                     v_node.prerequisite_node_id

                 AND n.area_of_expertise =
                     v_node.area_of_expertise

                 AND p.status = 'COMPLETED'
                 AND p.progress_percentage = 100
                 AND p.completed_at IS NOT NULL
           )

        THEN

            v_prerequisite_locked :=
                v_prerequisite_locked + 1;

            v_skipped := v_skipped + 1;

            CONTINUE;

        END IF;

        -- 11. Refresh progress from verified evidence.
        -- Never increment progress using an arbitrary count.

        v_result :=
            public.career_path_refresh_progress(
                v_member.user_id,
                v_session.node_id
            );

        v_results :=
            v_results || jsonb_build_array(v_result);

        v_processed := v_processed + 1;

    END LOOP;

    -- 12. Return the synchronization summary.
    RETURN jsonb_build_object(

        'session_id',
            p_session_id,

        'node_id',
            v_session.node_id,

        'status',
            'SYNCHRONIZED',

        'processed_members',
            v_processed,

        'skipped_members',
            v_skipped,

        'skipped_inactive_members',
            v_inactive,

        'skipped_nonqualifying_members',
            v_not_qualified,

        'skipped_locked_prerequisites',
            v_prerequisite_locked,

        'results',
            v_results

    );

END;
$function$;

-- 13. Restrict synchronization to trusted backend access.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_sync_session_progress(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION
public.career_path_sync_session_progress(uuid)
TO service_role;

COMMIT;
