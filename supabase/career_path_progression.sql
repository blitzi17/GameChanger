-- ============================================================
-- QUERY #121
-- Career Path Progression Engine
-- Purpose: Calculate mastery progress and unlock the next tier.
-- Type: MODIFYING (when executed against a database)
--
-- Trusted backend only.
-- Attendance verification must occur before calling this function.
-- Does not modify existing Zoom or payment functions.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.career_path_apply_progress(
    p_user_id uuid,
    p_node_id uuid,
    p_qualifying_count integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_node public.career_nodes%ROWTYPE;
    v_progress public.member_skill_progress%ROWTYPE;
    v_percentage numeric;
    v_status public.node_status_enum;
    v_unlocked integer := 0;
BEGIN

    -- 1. Validate trusted backend input.

    IF p_user_id IS NULL
       OR p_node_id IS NULL
       OR p_qualifying_count IS NULL
       OR p_qualifying_count < 0
    THEN
        RAISE EXCEPTION 'Invalid Career Path input.';
    END IF;

    -- 2. Serialize progression updates for this member.

    PERFORM 1
    FROM public.users
    WHERE user_id = p_user_id
      AND role = 'MEMBER'
      AND account_status = 'Active'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active member account required.';
    END IF;

    -- 3. Retrieve the mastery node.

    SELECT *
    INTO v_node
    FROM public.career_nodes
    WHERE node_id = p_node_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Career Path node not found.';
    END IF;

    -- 4. Initialize missing progress records.

    PERFORM public.career_path_initialize_member(
        p_user_id
    );

    -- 5. Enforce the prerequisite.

    IF v_node.prerequisite_node_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1
           FROM public.member_skill_progress
           WHERE user_id = p_user_id
             AND node_id = v_node.prerequisite_node_id
             AND status = 'COMPLETED'
             AND progress_percentage = 100
             AND completed_at IS NOT NULL
       )
    THEN
        RAISE EXCEPTION
            'Complete the prerequisite mastery tier first.';
    END IF;

    -- 6. Retrieve and lock the existing progress record.

    SELECT *
    INTO v_progress
    FROM public.member_skill_progress
    WHERE user_id = p_user_id
      AND node_id = p_node_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Progress record not found.';
    END IF;

    -- 7. Calculate progress using the exact session ratio.
    -- Additional sessions cannot increase progress above 100%.

    v_percentage := LEAST(
        100::numeric,
        ROUND(
            p_qualifying_count::numeric * 100
            / v_node.required_completion_count,
            2
        )
    );

    -- 8. Preserve previously earned progress.
    -- Attendance corrections require a separate reviewed policy.

    v_percentage := GREATEST(
        v_percentage,
        v_progress.progress_percentage
    );

    v_status := CASE
        WHEN v_percentage = 100
            THEN 'COMPLETED'
        ELSE 'IN_PROGRESS'
    END::public.node_status_enum;

    -- 9. Update the current mastery tier.

    UPDATE public.member_skill_progress
    SET
        progress_percentage = v_percentage,
        status = v_status,
        unlocked_at = COALESCE(unlocked_at, now()),
        completed_at = CASE
            WHEN v_status = 'COMPLETED'
                THEN COALESCE(completed_at, now())
            ELSE NULL
        END
    WHERE user_id = p_user_id
      AND node_id = p_node_id;

    -- 10. Unlock the next tier when completion reaches 100%.

    IF v_status = 'COMPLETED' THEN

        UPDATE public.member_skill_progress p
        SET
            status = 'IN_PROGRESS',
            unlocked_at = COALESCE(p.unlocked_at, now())
        FROM public.career_nodes n
        WHERE p.user_id = p_user_id
          AND p.node_id = n.node_id
          AND n.prerequisite_node_id = p_node_id
          AND n.area_of_expertise = v_node.area_of_expertise
          AND p.status = 'LOCKED';

        GET DIAGNOSTICS v_unlocked = ROW_COUNT;

    END IF;

    -- 11. Return the updated progression result.

    RETURN jsonb_build_object(
        'user_id', p_user_id,
        'node_id', p_node_id,
        'qualifying_sessions', p_qualifying_count,
        'required_sessions',
            v_node.required_completion_count,
        'progress_percentage', v_percentage,
        'status', v_status,
        'newly_unlocked_nodes', v_unlocked
    );

END;
$function$;

-- 12. Restrict execution to the trusted backend.

REVOKE ALL PRIVILEGES
ON FUNCTION public.career_path_apply_progress(
    uuid, uuid, integer
)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
ON FUNCTION public.career_path_apply_progress(
    uuid, uuid, integer
)
TO service_role;

COMMIT;
