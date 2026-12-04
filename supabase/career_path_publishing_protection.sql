
-- ============================================================
-- Career Path Session Publishing Protection
--
-- Requires valid expertise and mastery tier assignments
-- before publishing new sessions or existing drafts.
--
-- Allows incomplete drafts.
-- Preserves existing unassigned published sessions.
-- Preserves existing HitPay, Zoom and audit triggers.
--
-- REVIEW CANDIDATE - NOT APPROVED FOR DEPLOYMENT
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
            'Career Path session assignment protection is required.';
    END IF;

    IF to_regprocedure(
        'public.career_path_prerequisite_met(uuid,uuid)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Career Path prerequisite protection is required.';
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

    -- 3. Require assignment for newly created sessions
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
           )

        THEN

            RAISE EXCEPTION
                'A published session cannot have its Career Path assignment removed.';

        END IF;

    END IF;

    -- 4. Require assignment during publishing.

    IF v_requires_assignment
       AND NEW.node_id IS NULL
    THEN

        RAISE EXCEPTION
            'Select a Career Path mastery tier before publishing this session.';

    END IF;

    -- 5. Preserve incomplete drafts and existing
    -- unassigned published sessions.
    --
    -- Legacy sessions may continue through their
    -- existing Zoom and attendance workflows.

    IF NEW.node_id IS NULL THEN
        RETURN NEW;
    END IF;

    -- 6. Validate all assigned sessions.
    --
    -- The selected mastery node must belong to
    -- the selected area of expertise.

    IF NOT EXISTS (
        SELECT 1

        FROM public.career_nodes n

        WHERE n.node_id = NEW.node_id

          AND n.area_of_expertise =
              NEW.area_of_expertise
    ) THEN

        RAISE EXCEPTION
            'The selected mastery tier does not match the area of expertise.';

    END IF;

    RETURN NEW;

END;
$function$;

-- 7. Restrict direct function execution.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_protect_session_publishing()
FROM PUBLIC, anon, authenticated, service_role;

-- 8. Install publishing protection independently
-- of existing session protection triggers.

DROP TRIGGER IF EXISTS
trg_career_path_session_publishing
ON public.training_sessions;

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
