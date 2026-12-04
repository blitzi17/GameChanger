
-- ============================================================
-- Career Path Progression Engine
--
-- Entry        = 10 qualifying sessions
-- Intermediate = 15 qualifying sessions
-- Mastery      = 20 qualifying sessions
--
-- Progress is capped at 100%.
-- Additional qualifying sessions are recognized separately.
-- Previously earned progress is preserved.
--
-- Internal function only.
-- Qualifying counts must come from verified attendance.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Validate required dependencies.
DO $career_dependencies$
BEGIN

    IF to_regprocedure(
        'public.career_path_initialize_member(uuid)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Career Path member initialization is required.';
    END IF;

END;
$career_dependencies$;

-- 2. Create the progression engine.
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

    v_mastery_count integer;
    v_additional_count integer;
    v_remaining_count integer;

    v_unlocked integer := 0;
BEGIN

    -- 3. Validate internal input.
    IF p_user_id IS NULL
       OR p_node_id IS NULL
       OR p_qualifying_count IS NULL
       OR p_qualifying_count < 0
    THEN
        RAISE EXCEPTION 'Invalid Career Path input.';
    END IF;

    -- 4. Serialize progression updates for the member.
    PERFORM 1
    FROM public.users
    WHERE user_id = p_user_id
      AND role = 'MEMBER'
      AND account_status = 'Active'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active member account required.';
    END IF;

    -- 5. Retrieve the mastery node.
    SELECT *
    INTO v_node
    FROM public.career_nodes
    WHERE node_id = p_node_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Career Path node not found.';
    END IF;

    -- Validate the configured mastery threshold.
    IF v_node.required_completion_count IS DISTINCT FROM (
        CASE v_node.mastery_tier::text
            WHEN 'Entry' THEN 10
            WHEN 'Mid' THEN 15
            WHEN 'Master' THEN 20
            ELSE NULL
        END
    )
    OR v_node.required_completion_count IS NULL
    THEN
        RAISE EXCEPTION
            'Invalid Career Path mastery threshold.';
    END IF;

    -- 6. Initialize missing member progress records.
    PERFORM public.career_path_initialize_member(
        p_user_id
    );

    -- 7. Enforce the prerequisite.
    IF v_node.prerequisite_node_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1
           FROM public.member_skill_progress p
           JOIN public.career_nodes n
             ON n.node_id = p.node_id
           WHERE p.user_id = p_user_id
             AND p.node_id = v_node.prerequisite_node_id
             AND n.area_of_expertise =
                 v_node.area_of_expertise
             AND p.status = 'COMPLETED'
             AND p.progress_percentage = 100
             AND p.completed_at IS NOT NULL
       )
    THEN
        RAISE EXCEPTION
            'Complete the prerequisite mastery tier first.';
    END IF;

    -- 8. Retrieve and lock the current progress record.
    SELECT *
    INTO v_progress
    FROM public.member_skill_progress
    WHERE user_id = p_user_id
      AND node_id = p_node_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Progress record not found.';
    END IF;

    -- 9. Calculate qualifying session totals.
    v_mastery_count := LEAST(
        p_qualifying_count,
        v_node.required_completion_count
    );

    v_additional_count := GREATEST(
        0,
        p_qualifying_count -
        v_node.required_completion_count
    );

    v_remaining_count := GREATEST(
        0,
        v_node.required_completion_count -
        p_qualifying_count
    );

    -- 10. Calculate mastery progress.
    v_percentage := LEAST(
        100::numeric,
        ROUND(
            v_mastery_count::numeric * 100
            / v_node.required_completion_count,
            2
        )
    );

    -- Preserve previously earned mastery progress.
    -- Attendance corrections require a separate reviewed policy.
    v_percentage := LEAST(
        100::numeric,
        GREATEST(
            v_percentage,
            v_progress.progress_percentage
        )
    );

    v_status := CASE
        WHEN v_percentage = 100
            THEN 'COMPLETED'
        ELSE 'IN_PROGRESS'
    END::public.node_status_enum;

    -- 11. Update the current mastery tier.
    -- Avoid unnecessary writes during repeated synchronization.
    UPDATE public.member_skill_progress
    SET
        progress_percentage = v_percentage,

        status = v_status,

        unlocked_at = COALESCE(
            unlocked_at,
            now()
        ),

        completed_at = CASE
            WHEN v_status = 'COMPLETED'
                THEN COALESCE(completed_at, now())
            ELSE NULL
        END,

        updated_at = now()

    WHERE user_id = p_user_id
      AND node_id = p_node_id

      AND (
          progress_percentage IS DISTINCT FROM v_percentage
          OR status IS DISTINCT FROM v_status
          OR unlocked_at IS NULL
          OR (
              v_status = 'COMPLETED'
              AND completed_at IS NULL
          )
          OR (
              v_status <> 'COMPLETED'
              AND completed_at IS NOT NULL
          )
      );

    -- 12. Unlock the next tier within the same expertise.
    IF v_status = 'COMPLETED' THEN

        UPDATE public.member_skill_progress p
        SET
            status = 'IN_PROGRESS',

            unlocked_at = COALESCE(
                p.unlocked_at,
                now()
            ),

            updated_at = now()

        FROM public.career_nodes n

        WHERE p.user_id = p_user_id
          AND p.node_id = n.node_id
          AND n.prerequisite_node_id = p_node_id
          AND n.area_of_expertise =
              v_node.area_of_expertise
          AND p.status = 'LOCKED';

        GET DIAGNOSTICS v_unlocked = ROW_COUNT;

    END IF;

    -- 13. Return the progression summary.
    RETURN jsonb_build_object(

        'user_id',
            p_user_id,

        'node_id',
            p_node_id,

        'qualifying_sessions',
            p_qualifying_count,

        'required_sessions',
            v_node.required_completion_count,

        'mastery_sessions',
            v_mastery_count,

        'additional_accomplishments',
            v_additional_count,

        'remaining_sessions',
            v_remaining_count,

        'progress_percentage',
            v_percentage,

        'status',
            v_status,

        'newly_unlocked_nodes',
            v_unlocked

    );

END;
$function$;

-- 14. Prevent direct execution of the progression engine.
-- Only authorized internal database functions may invoke it.
REVOKE ALL PRIVILEGES
ON FUNCTION public.career_path_apply_progress(
    uuid, uuid, integer
)
FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
