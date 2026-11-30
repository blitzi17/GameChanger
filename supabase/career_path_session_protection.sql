-- ============================================================
-- QUERY #123
-- Career Path Session Assignment Protection
-- Purpose: Protect expertise and mastery tier assignments.
-- Type: MODIFYING (when executed against a database)
--
-- Existing unassigned sessions remain unchanged.
-- Existing Zoom and payment functions are not rewritten.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION
public.career_path_protect_session_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN

    -- 1. Protect existing session assignments.

    IF TG_OP = 'UPDATE' THEN

        IF NEW.node_id IS NOT DISTINCT FROM OLD.node_id
           AND NEW.area_of_expertise
               IS NOT DISTINCT FROM OLD.area_of_expertise
        THEN
            RETURN NEW;
        END IF;

        -- Completed, ongoing, and cancelled sessions
        -- cannot be reassigned through ordinary updates.

        IF OLD.session_status NOT IN (
            'Draft',
            'Upcoming'
        ) THEN
            RAISE EXCEPTION
                'Career Path assignment cannot be changed for this session.';
        END IF;

        IF OLD.scheduled_start <= now() THEN
            RAISE EXCEPTION
                'Career Path assignment cannot change after the session starts.';
        END IF;

        -- Protect sessions with existing registrations.

        IF EXISTS (
            SELECT 1
            FROM public.session_registrations
            WHERE session_id = OLD.session_id
        ) THEN
            RAISE EXCEPTION
                'Career Path assignment is protected by existing registrations.';
        END IF;

        -- Protect sessions with existing payment transactions.

        IF EXISTS (
            SELECT 1
            FROM public.payment_transactions
            WHERE session_id = OLD.session_id
        ) THEN
            RAISE EXCEPTION
                'Career Path assignment is protected by existing payments.';
        END IF;

    END IF;

    -- 2. Preserve compatibility with unassigned sessions.

    IF NEW.node_id IS NULL THEN
        RETURN NEW;
    END IF;

    -- 3. Ensure the mastery node belongs to the
    -- selected area of expertise.

    IF NOT EXISTS (
        SELECT 1
        FROM public.career_nodes n
        WHERE n.node_id = NEW.node_id
          AND n.area_of_expertise = NEW.area_of_expertise
    ) THEN
        RAISE EXCEPTION
            'The selected mastery tier does not match the area of expertise.';
    END IF;

    RETURN NEW;

END;
$function$;

-- 4. Restrict direct function execution.

REVOKE ALL PRIVILEGES
ON FUNCTION public.career_path_protect_session_assignment()
FROM PUBLIC, anon, authenticated, service_role;

-- 5. Install the Career Path assignment protection trigger.

CREATE TRIGGER trg_career_path_session_assignment
BEFORE INSERT OR UPDATE OF node_id, area_of_expertise
ON public.training_sessions
FOR EACH ROW
EXECUTE FUNCTION
public.career_path_protect_session_assignment();

COMMIT;
