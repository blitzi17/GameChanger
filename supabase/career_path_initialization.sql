-- ============================================================
-- QUERY #120
-- Member Career Path Initialization
-- Purpose: Initialize missing member progress records
-- without overwriting existing achievements.
-- Type: MODIFYING (when executed against a database)
--
-- Entry nodes start unlocked.
-- Intermediate and Advanced nodes require prerequisites.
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

    IF NOT EXISTS (
        SELECT 1
        FROM public.users
        WHERE user_id = p_user_id
          AND role = 'MEMBER'
          AND account_status = 'Active'
    ) THEN
        RAISE EXCEPTION 'Active member account required.';
    END IF;

    -- 2. Initialize missing progress records.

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
            WHEN n.prerequisite_node_id IS NULL
                THEN 'IN_PROGRESS'
            WHEN EXISTS (
                SELECT 1
                FROM public.member_skill_progress p
                WHERE p.user_id = p_user_id
                  AND p.node_id = n.prerequisite_node_id
                  AND p.status = 'COMPLETED'
                  AND p.progress_percentage = 100
                  AND p.completed_at IS NOT NULL
            )
                THEN 'IN_PROGRESS'
            ELSE 'LOCKED'
        END::public.node_status_enum,

        0,

        CASE
            WHEN n.prerequisite_node_id IS NULL
                THEN now()
            WHEN EXISTS (
                SELECT 1
                FROM public.member_skill_progress p
                WHERE p.user_id = p_user_id
                  AND p.node_id = n.prerequisite_node_id
                  AND p.status = 'COMPLETED'
                  AND p.progress_percentage = 100
                  AND p.completed_at IS NOT NULL
            )
                THEN now()
            ELSE NULL
        END,

        NULL

    FROM public.career_nodes n

    ON CONFLICT (user_id, node_id)
    DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;

    RETURN v_inserted;

END;
$function$;

-- 3. Restrict initialization to trusted backend access.

REVOKE ALL PRIVILEGES
ON FUNCTION public.career_path_initialize_member(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
ON FUNCTION public.career_path_initialize_member(uuid)
TO service_role;

-- 4. Initialize existing active members.

DO $initialize_members$
DECLARE
    v_member record;
BEGIN

    FOR v_member IN
        SELECT user_id
        FROM public.users
        WHERE role = 'MEMBER'
          AND account_status = 'Active'
    LOOP

        PERFORM public.career_path_initialize_member(
            v_member.user_id
        );

    END LOOP;

END;
$initialize_members$;

COMMIT;
