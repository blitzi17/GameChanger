
-- ============================================================
-- Career Path Member Initialization
--
-- Entry starts unlocked at 0%.
-- Intermediate and Mastery require completed prerequisites.
-- Existing member progress is preserved.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.career_path_initialize_member(
    p_user_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_inserted integer;
BEGIN

    -- 1. Validate member identity.
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'Member ID is required.';
    END IF;

    -- 2. Serialize initialization and progression
    -- for the same member.
    PERFORM 1
    FROM public.users
    WHERE user_id = p_user_id
      AND role = 'MEMBER'
      AND account_status = 'Active'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active member account required.';
    END IF;

    -- 3. Confirm the Career Path configuration exists.
    IF (
        SELECT COUNT(*)
        FROM public.career_nodes
    ) <> 18 THEN
        RAISE EXCEPTION
            'Career Path configuration is incomplete.';
    END IF;

    -- 4. Initialize missing progress records.
    INSERT INTO public.member_skill_progress (
        user_id,
        node_id,
        status,
        progress_percentage,
        unlocked_at,
        completed_at
    )
    SELECT
        p_user_id,
        n.node_id,

        CASE
            WHEN eligibility.is_unlocked
                THEN 'IN_PROGRESS'
            ELSE 'LOCKED'
        END::public.node_status_enum,

        0,

        CASE
            WHEN eligibility.is_unlocked
                THEN now()
            ELSE NULL
        END,

        NULL

    FROM public.career_nodes n

    CROSS JOIN LATERAL (
        SELECT (
            n.prerequisite_node_id IS NULL

            OR EXISTS (
                SELECT 1
                FROM public.member_skill_progress p
                WHERE p.user_id = p_user_id
                  AND p.node_id = n.prerequisite_node_id
                  AND p.status = 'COMPLETED'
                  AND p.progress_percentage = 100
                  AND p.completed_at IS NOT NULL
            )
        ) AS is_unlocked
    ) eligibility

    ORDER BY
        n.area_of_expertise,
        CASE n.mastery_tier::text
            WHEN 'Entry' THEN 1
            WHEN 'Mid' THEN 2
            WHEN 'Master' THEN 3
            ELSE 4
        END

    ON CONFLICT (user_id, node_id)
    DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;

    -- 5. Verify that the member has all 18 progress records.
    IF (
        SELECT COUNT(*)
        FROM public.member_skill_progress p
        JOIN public.career_nodes n
          ON n.node_id = p.node_id
        WHERE p.user_id = p_user_id
    ) <> 18 THEN
        RAISE EXCEPTION
            'Member Career Path initialization is incomplete.';
    END IF;

    RETURN v_inserted;

END;
$function$;

-- 6. Restrict direct function execution.
REVOKE ALL PRIVILEGES
ON FUNCTION public.career_path_initialize_member(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION public.career_path_initialize_member(uuid)
TO service_role;

-- 7. Initialize existing active members.
DO $initialize_members$
DECLARE
    v_member record;
BEGIN

    FOR v_member IN
        SELECT user_id
        FROM public.users
        WHERE role = 'MEMBER'
          AND account_status = 'Active'
        ORDER BY user_id
    LOOP

        PERFORM public.career_path_initialize_member(
            v_member.user_id
        );

    END LOOP;

END;
$initialize_members$;

COMMIT;
