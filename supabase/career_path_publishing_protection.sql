-- ============================================================
-- QUERY #136
-- Career Path Session Publishing Protection
-- Purpose: Require valid mastery tier assignments before
-- publishing new sessions or existing drafts.
-- Type: MODIFYING (when executed against a database)
--
-- REVIEW CANDIDATE - NOT APPROVED FOR DEPLOYMENT
-- Existing unassigned published sessions remain compatible.
-- Existing HitPay, Zoom, and audit triggers are preserved.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Verify required Career Path dependencies.

DO $dependencies$
BEGIN

    IF to_regclass('public.career_nodes') IS NULL THEN
        RAISE EXCEPTION
            'Career Path nodes table is missing.';
    END IF;

    IF to_regprocedure(
        'public.career_path_protect_session_assignment()'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Apply Career Path Query #123 first.';
    END IF;

END;
$dependencies$;

-- 2. Create publishing protection function.

CREATE OR REPLACE FUNCTION
public.career_path_protect_session_publishing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE

    v_requires_assignment boolean := false;

BEGIN

    -- Require assignment for newly created sessions
    -- entering a published or active status.

    IF TG_OP = 'INSERT' THEN

        v_requires_assignment :=
            NEW.session_status::text IN (
                'Upcoming',
                'Live',
                'Completed'
            );

    ELSIF TG_OP = 'UPDATE' THEN

        -- Require assignment when publishing a draft
        -- or republishing a cancelled session.

        IF OLD.session_status::text IN (
            'Draft',
            'Cancelled'
        )
        AND NEW.session_status::text IN (
            'Upcoming',
            'Live',
            'Completed'
        ) THEN

            v_requires_assignment := true;

        END IF;

        -- Prevent removing an existing assignment
        -- from a published or active session.

        IF OLD.node_id IS NOT NULL
        AND NEW.node_id IS NULL
        AND NEW.session_status::text IN (
            'Upcoming',
            'Live',
            'Completed'
        ) THEN

            RAISE EXCEPTION
                'A published session cannot have its Career Path assignment removed.';

        END IF;

    END IF;

    -- Preserve existing unassigned sessions unless
    -- they enter a publishing transition.

    IF NOT v_requires_assignment THEN
        RETURN NEW;
    END IF;

    -- 3. Require a mastery tier assignment.

    IF NEW.node_id IS NULL THEN

        RAISE EXCEPTION
            'Select a Career Path mastery tier before publishing this session.';

    END IF;

    -- 4. Validate the selected mastery node.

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

-- 5. Restrict direct function execution.

REVOKE ALL PRIVILEGES
ON FUNCTION
    public.career_path_protect_session_publishing()
FROM PUBLIC, anon, authenticated, service_role;

-- 6. Install publishing protection independently
-- of existing session protection triggers.

CREATE TRIGGER trg_career_path_session_publishing
BEFORE INSERT OR UPDATE OF
    session_status,
    node_id,
    area_of_expertise
ON public.training_sessions
FOR EACH ROW
EXECUTE FUNCTION
    public.career_path_protect_session_publishing();

COMMIT;
