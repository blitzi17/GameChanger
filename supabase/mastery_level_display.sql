
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Derive mastery from the member's assigned expertise.
-- Historical users.mastery_level values remain unchanged.

CREATE OR REPLACE FUNCTION public.gc_derived_mastery_level(
    p_user uuid
)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$

    SELECT CASE
        WHEN u.role::text <> 'MEMBER'
            THEN NULL

        WHEN u.department_or_expertise IS NULL
            THEN NULL

        WHEN EXISTS (
            SELECT 1
            FROM public.career_nodes n
            JOIN public.member_skill_progress m
                ON m.node_id = n.node_id
            WHERE m.user_id = u.user_id
              AND n.area_of_expertise::text =
                  u.department_or_expertise::text
              AND n.mastery_tier::text = 'Mid'
              AND m.status::text = 'COMPLETED'
              AND m.progress_percentage = 100
              AND m.completed_at IS NOT NULL
              AND EXISTS (
                  SELECT 1
                  FROM public.career_nodes e
                  JOIN public.member_skill_progress ep
                      ON ep.node_id = e.node_id
                  WHERE ep.user_id = u.user_id
                    AND e.area_of_expertise = n.area_of_expertise
                    AND e.mastery_tier::text = 'Entry'
                    AND ep.status::text = 'COMPLETED'
                    AND ep.progress_percentage = 100
                    AND ep.completed_at IS NOT NULL
              )
        ) THEN 'Master'

        WHEN EXISTS (
            SELECT 1
            FROM public.career_nodes n
            JOIN public.member_skill_progress m
                ON m.node_id = n.node_id
            WHERE m.user_id = u.user_id
              AND n.area_of_expertise::text =
                  u.department_or_expertise::text
              AND n.mastery_tier::text = 'Entry'
              AND m.status::text = 'COMPLETED'
              AND m.progress_percentage = 100
              AND m.completed_at IS NOT NULL
        ) THEN 'Mid'

        WHEN EXISTS (
            SELECT 1
            FROM public.career_nodes n
            JOIN public.member_skill_progress m
                ON m.node_id = n.node_id
            WHERE m.user_id = u.user_id
              AND n.area_of_expertise::text =
                  u.department_or_expertise::text
              AND n.mastery_tier::text = 'Entry'
              AND m.status::text IN (
                  'IN_PROGRESS', 'COMPLETED'
              )
        ) THEN 'Entry'

        ELSE NULL
    END
    FROM public.users u
    WHERE u.user_id = p_user;

$function$;

-- Internal helper only. Prevent direct API access.

REVOKE ALL ON FUNCTION
    public.gc_derived_mastery_level(uuid)
FROM PUBLIC, anon, authenticated, service_role;

-- Preserve existing RPC definitions and replace
-- only the historical mastery value.

DO $migration$
DECLARE
    v_definition text;
    v_updated text;
BEGIN

    v_definition := pg_get_functiondef(
        'public.member_dashboard_raw()'::regprocedure
    );

    v_updated := replace(
        v_definition,
        'coalesce(u.mastery_level::text, ''Entry'')',
        'public.gc_derived_mastery_level(u.user_id)'
    );

    IF v_updated = v_definition THEN
        RAISE EXCEPTION
            'Unexpected member_dashboard_raw definition.';
    END IF;

    EXECUTE v_updated;

    v_definition := pg_get_functiondef(
        'public.admin_members()'::regprocedure
    );

    v_updated := replace(
        v_definition,
        'coalesce(u.mastery_level::text, ''Entry'')',
        'public.gc_derived_mastery_level(u.user_id)'
    );

    IF v_updated = v_definition THEN
        RAISE EXCEPTION
            'Unexpected admin_members definition.';
    END IF;

    EXECUTE v_updated;

END;
$migration$;

COMMIT;
