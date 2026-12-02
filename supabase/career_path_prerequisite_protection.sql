
-- ============================================================
-- Career Path Locked Mastery Tier Protection
--
-- Centralizes mastery prerequisite eligibility.
-- Protects registration and payment creation.
-- Serializes session assignment and registration changes.
--
-- Preserves existing unassigned sessions.
-- Preserves existing payment and attendance updates.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Centralized prerequisite eligibility function.
--
-- Read-only eligibility check.
-- Callers performing writes must lock the session first.

CREATE OR REPLACE FUNCTION
public.career_path_prerequisite_met(
    p_user_id uuid,
    p_session_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_session public.training_sessions%ROWTYPE;
    v_node public.career_nodes%ROWTYPE;
BEGIN

    IF p_user_id IS NULL
       OR p_session_id IS NULL
    THEN
        RETURN false;
    END IF;

    SELECT *
    INTO v_session
    FROM public.training_sessions

    WHERE session_id = p_session_id;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    -- Preserve existing unassigned sessions.

    IF v_session.node_id IS NULL THEN
        RETURN true;
    END IF;

    -- Validate the assigned mastery node.

    SELECT *
    INTO v_node
    FROM public.career_nodes

    WHERE node_id = v_session.node_id;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF v_node.area_of_expertise
        IS DISTINCT FROM v_session.area_of_expertise
    THEN
        RETURN false;
    END IF;

    -- Entry-level nodes have no prerequisite.

    IF v_node.mastery_tier::text = 'Entry' THEN

        RETURN v_node.prerequisite_node_id IS NULL;

    END IF;

    -- Intermediate and Mastery require a preceding tier.

    IF v_node.prerequisite_node_id IS NULL THEN
        RETURN false;
    END IF;

    -- Require verified completion of the correct
    -- preceding tier within the same expertise.

    RETURN EXISTS (
        SELECT 1

        FROM public.member_skill_progress p

        JOIN public.career_nodes n
          ON n.node_id = p.node_id

        WHERE p.user_id = p_user_id

          AND p.node_id =
              v_node.prerequisite_node_id

          AND n.area_of_expertise =
              v_node.area_of_expertise

          AND (
              (
                  v_node.mastery_tier::text = 'Mid'

                  AND n.mastery_tier::text = 'Entry'
              )

              OR (
                  v_node.mastery_tier::text = 'Master'

                  AND n.mastery_tier::text = 'Mid'
              )
          )

          AND p.status = 'COMPLETED'

          AND p.progress_percentage = 100

          AND p.completed_at IS NOT NULL
    );

END;
$function$;

-- 2. Enforce prerequisites during database writes.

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
BEGIN

    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'Member ID is required.';
    END IF;

    IF p_session_id IS NULL THEN
        RAISE EXCEPTION 'Session ID is required.';
    END IF;

    -- Serialize assignment changes with registration
    -- and payment creation.

    PERFORM 1
    FROM public.training_sessions

    WHERE session_id = p_session_id

    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Training session not found.';
    END IF;

    -- Reuse centralized prerequisite eligibility.

    IF NOT public.career_path_prerequisite_met(
        p_user_id,
        p_session_id
    ) THEN

        RAISE EXCEPTION
            'Complete the preceding mastery tier before registering or paying for this session.';

    END IF;

END;
$function$;

-- 3. Protect new registrations and identity changes.

CREATE OR REPLACE FUNCTION
public.career_path_guard_registration()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN

    -- Preserve existing registration status updates.

    IF TG_OP = 'UPDATE' THEN

        IF NEW.user_id IS NOT DISTINCT FROM OLD.user_id

           AND NEW.session_id
               IS NOT DISTINCT FROM OLD.session_id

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

-- 4. Protect new payments and identity changes.

CREATE OR REPLACE FUNCTION
public.career_path_guard_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN

    -- Preserve existing payment lifecycle updates,
    -- gateway evidence and reconciliation handling.

    IF TG_OP = 'UPDATE' THEN

        IF NEW.user_id IS NOT DISTINCT FROM OLD.user_id

           AND NEW.session_id
               IS NOT DISTINCT FROM OLD.session_id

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

-- 5. Restrict direct function execution.

REVOKE ALL PRIVILEGES
ON FUNCTION

public.career_path_prerequisite_met(uuid, uuid),

public.career_path_require_prerequisite(uuid, uuid),

public.career_path_guard_registration(),

public.career_path_guard_payment()

FROM PUBLIC, anon, authenticated, service_role;

-- 6. Install registration protection.

DROP TRIGGER IF EXISTS
trg_career_path_registration_guard
ON public.session_registrations;

CREATE TRIGGER trg_career_path_registration_guard
BEFORE INSERT OR UPDATE OF user_id, session_id
ON public.session_registrations
FOR EACH ROW
EXECUTE FUNCTION
public.career_path_guard_registration();

-- 7. Install payment protection.

DROP TRIGGER IF EXISTS
trg_career_path_payment_guard
ON public.payment_transactions;

CREATE TRIGGER trg_career_path_payment_guard
BEFORE INSERT OR UPDATE OF user_id, session_id
ON public.payment_transactions
FOR EACH ROW
EXECUTE FUNCTION
public.career_path_guard_payment();

COMMIT;
