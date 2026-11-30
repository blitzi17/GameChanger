-- ============================================================
-- QUERY #125
-- Career Path Automatic Member Initialization
-- Purpose: Initialize Career Path records for active members.
-- Type: MODIFYING (when executed against a database)
--
-- Reuses the initialization function from Query #120.
-- Preserves existing member progress.
-- Does not rewrite account management functions.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Confirm the initialization function exists.

DO $career_dependencies$
BEGIN

    IF to_regprocedure(
        'public.career_path_initialize_member(uuid)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Career Path member initialization migration is required.';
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

    -- Only active members receive Career Path records.

    IF NEW.role IS DISTINCT FROM 'MEMBER'
       OR NEW.account_status IS DISTINCT FROM 'Active'
    THEN
        RETURN NEW;
    END IF;

    -- Ignore updates that do not change membership
    -- role or account status.

    IF TG_OP = 'UPDATE' THEN

        IF NEW.role IS NOT DISTINCT FROM OLD.role
           AND NEW.account_status
               IS NOT DISTINCT FROM OLD.account_status
        THEN
            RETURN NEW;
        END IF;

    END IF;

    -- Reuse the existing initialization engine.
    -- Existing progress records are preserved.

    PERFORM public.career_path_initialize_member(
        NEW.user_id
    );

    RETURN NEW;

END;
$function$;

-- 3. Restrict direct function execution.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_auto_initialize_member()
FROM PUBLIC, anon, authenticated, service_role;

-- 4. Install the automatic initialization trigger.

CREATE TRIGGER trg_career_path_auto_initialize_member
AFTER INSERT OR UPDATE OF role, account_status
ON public.users
FOR EACH ROW
EXECUTE FUNCTION
public.career_path_auto_initialize_member();

COMMIT;
