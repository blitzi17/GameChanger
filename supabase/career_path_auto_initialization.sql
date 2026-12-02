
-- ============================================================
-- Career Path Automatic Member Initialization
--
-- Automatically initializes Career Path records when:
--   1. A new active member account is created.
--   2. An existing member account becomes active.
--   3. An active account becomes a member.
--
-- Existing member progress is preserved.
-- Existing account management functions remain unchanged.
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
            'Career Path member initialization migration is required.';
    END IF;

    IF (
        SELECT COUNT(*)
        FROM public.career_nodes
    ) <> 18 THEN
        RAISE EXCEPTION
            'Career Path configuration is incomplete.';
    END IF;

END;
$career_dependencies$;

-- 2. Create the automatic initialization function.
CREATE OR REPLACE FUNCTION
public.career_path_auto_initialize_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN

    -- Only active member accounts receive progress records.
    IF NEW.role IS DISTINCT FROM 'MEMBER'
       OR NEW.account_status IS DISTINCT FROM 'Active'
    THEN
        RETURN NEW;
    END IF;

    -- Ignore updates that do not change role or account status.
    IF TG_OP = 'UPDATE' THEN

        IF NEW.role IS NOT DISTINCT FROM OLD.role
           AND NEW.account_status
               IS NOT DISTINCT FROM OLD.account_status
        THEN
            RETURN NEW;
        END IF;

    END IF;

    -- Initialize missing records using the existing engine.
    -- Existing achievements are never overwritten.
    PERFORM public.career_path_initialize_member(
        NEW.user_id
    );

    RETURN NEW;

END;
$function$;

-- 3. Restrict direct function execution.
REVOKE ALL PRIVILEGES
ON FUNCTION public.career_path_auto_initialize_member()
FROM PUBLIC, anon, authenticated, service_role;

-- 4. Install the automatic initialization trigger.
DROP TRIGGER IF EXISTS
    trg_career_path_auto_initialize_member
ON public.users;

CREATE TRIGGER trg_career_path_auto_initialize_member
AFTER INSERT OR UPDATE OF role, account_status
ON public.users
FOR EACH ROW
EXECUTE FUNCTION
    public.career_path_auto_initialize_member();

-- 5. Backfill any missing active member progress records.
-- This also covers accounts created between initialization
-- and installation of the automatic trigger.
DO $career_backfill$
DECLARE
    v_member record;
BEGIN

    FOR v_member IN
        SELECT u.user_id
        FROM public.users u
        WHERE u.role = 'MEMBER'
          AND u.account_status = 'Active'
          AND (
              SELECT COUNT(*)
              FROM public.member_skill_progress p
              JOIN public.career_nodes n
                ON n.node_id = p.node_id
              WHERE p.user_id = u.user_id
          ) <> 18
        ORDER BY u.user_id
    LOOP

        PERFORM public.career_path_initialize_member(
            v_member.user_id
        );

    END LOOP;

END;
$career_backfill$;

-- 6. Validate initialization coverage.
DO $career_validation$
BEGIN

    IF EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.role = 'MEMBER'
          AND u.account_status = 'Active'
          AND (
              SELECT COUNT(*)
              FROM public.member_skill_progress p
              JOIN public.career_nodes n
                ON n.node_id = p.node_id
              WHERE p.user_id = u.user_id
          ) <> 18
    ) THEN
        RAISE EXCEPTION
            'One or more active members have incomplete Career Path records.';
    END IF;

END;
$career_validation$;

COMMIT;
