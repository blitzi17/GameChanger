-- ============================================================
-- QUERY #124
-- Career Path Locked Mastery Tier Protection
-- Purpose: Enforce mastery prerequisites before registration
-- and payment creation.
-- Type: MODIFYING (when executed against a database)
--
-- Existing registration and payment functions are preserved.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Validate mastery prerequisites.

CREATE OR REPLACE FUNCTION
public.career_path_require_prerequisite(
    p_user_id uuid,
    p_session_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_node_id uuid;
    v_prerequisite_id uuid;
BEGIN

    -- Lock the session to serialize assignment changes
    -- with registration and payment creation.

    SELECT s.node_id
    INTO v_node_id
    FROM public.training_sessions s
    WHERE s.session_id = p_session_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Training session not found.';
    END IF;

    -- Preserve existing unassigned sessions.

    IF v_node_id IS NULL THEN
        RETURN;
    END IF;

    SELECT n.prerequisite_node_id
    INTO v_prerequisite_id
    FROM public.career_nodes n
    WHERE n.node_id = v_node_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Career Path node not found.';
    END IF;

    -- Entry-level nodes have no prerequisite.

    IF v_prerequisite_id IS NULL THEN
        RETURN;
    END IF;

    -- Require completion of the preceding mastery tier.

    IF NOT EXISTS (
        SELECT 1
        FROM public.member_skill_progress p
        WHERE p.user_id = p_user_id
          AND p.node_id = v_prerequisite_id
          AND p.status = 'COMPLETED'
          AND p.progress_percentage = 100
          AND p.completed_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION
            'Complete the preceding mastery tier before registering for this session.';
    END IF;

END;
$function$;

-- 2. Protect new registrations and identity changes.

CREATE OR REPLACE FUNCTION
public.career_path_guard_registration()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN

    IF TG_OP = 'UPDATE' THEN
        IF NEW.user_id IS NOT DISTINCT FROM OLD.user_id
           AND NEW.session_id IS NOT DISTINCT FROM OLD.session_id
        THEN
            RETURN NEW;
        END IF;
    END IF;

    PERFORM public.career_path_require_prerequisite(
        NEW.user_id,
        NEW.session_id
    );

    RETURN NEW;

END;
$function$;

-- 3. Protect new payment transactions.

CREATE OR REPLACE FUNCTION
public.career_path_guard_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN

    IF TG_OP = 'UPDATE' THEN
        IF NEW.user_id IS NOT DISTINCT FROM OLD.user_id
           AND NEW.session_id IS NOT DISTINCT FROM OLD.session_id
        THEN
            RETURN NEW;
        END IF;
    END IF;

    PERFORM public.career_path_require_prerequisite(
        NEW.user_id,
        NEW.session_id
    );

    RETURN NEW;

END;
$function$;

-- 4. Restrict direct function execution.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_require_prerequisite(uuid, uuid),
public.career_path_guard_registration(),
public.career_path_guard_payment()
FROM PUBLIC, anon, authenticated, service_role;

-- 5. Install registration protection.

CREATE TRIGGER trg_career_path_registration_guard
BEFORE INSERT OR UPDATE OF user_id, session_id
ON public.session_registrations
FOR EACH ROW
EXECUTE FUNCTION
public.career_path_guard_registration();

-- 6. Install payment protection.

CREATE TRIGGER trg_career_path_payment_guard
BEFORE INSERT OR UPDATE OF user_id, session_id
ON public.payment_transactions
FOR EACH ROW
EXECUTE FUNCTION
public.career_path_guard_payment();

COMMIT;
