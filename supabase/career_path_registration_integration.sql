
-- ============================================================
-- Career Path Registration Integration
--
-- Enforces active member eligibility, mastery prerequisites,
-- session availability and serialized capacity checks.
--
-- Preserves ordinary free and paid registration workflows.
-- Preserves verified HitPay payment requirements.
--
-- REVIEW CANDIDATE - NOT APPROVED FOR DEPLOYMENT
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Verify existing dependencies and baseline.

DO $registration_dependencies$
BEGIN

    IF to_regprocedure(
        'public.career_path_prerequisite_met(uuid,uuid)'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Career Path prerequisite validation is missing.';

    END IF;

    IF to_regprocedure(
        'public.hitpay_is_sandbox_session(uuid)'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Existing HitPay session protection is missing.';

    END IF;

    IF md5(
        pg_get_functiondef(
            'public.member_register_session(uuid)'::regprocedure
        )
    ) IS DISTINCT FROM
        'e9c437d01d7a9c39361ed28d42b2ae11'
    THEN

        RAISE EXCEPTION
            'Unexpected registration function baseline.';

    END IF;

    IF NOT EXISTS (
        SELECT 1

        FROM pg_trigger t

        WHERE t.tgrelid =
            'public.session_registrations'::regclass

          AND t.tgname =
            'trg_hitpay_registration_protection'

          AND t.tgenabled IN ('O', 'A')

          AND NOT t.tgisinternal
    ) THEN

        RAISE EXCEPTION
            'Existing HitPay registration protection is not enabled.';

    END IF;

END;
$registration_dependencies$;

-- 2. Extend the existing member registration RPC.

CREATE OR REPLACE FUNCTION
public.member_register_session(
    p_session uuid
)
RETURNS jsonb

LANGUAGE plpgsql

SECURITY DEFINER

SET search_path TO public, pg_temp

AS $function$
DECLARE

    v_uid uuid := auth.uid();

    s public.training_sessions%ROWTYPE;

    v_free boolean;

BEGIN

    -- Require an authenticated member.

    IF v_uid IS NULL THEN

        RAISE EXCEPTION
            'Not signed in';

    END IF;

    IF p_session IS NULL THEN

        RAISE EXCEPTION
            'A session must be selected.';

    END IF;

    -- Require an active MEMBER account.

    IF NOT EXISTS (
        SELECT 1

        FROM public.users u

        WHERE u.user_id = v_uid

          AND u.role = 'MEMBER'

          AND u.account_status = 'Active'
    ) THEN

        RAISE EXCEPTION
            'An active member account is required.';

    END IF;

    -- Serialize registration against session changes
    -- and other registration/payment operations.

    SELECT *
    INTO s

    FROM public.training_sessions

    WHERE session_id = p_session

    FOR UPDATE;

    -- Validate current session availability.

    IF NOT FOUND THEN

        RAISE EXCEPTION
            'This session is not open for registration.';

    END IF;

    IF s.session_status NOT IN ('Upcoming', 'Live')

       OR s.scheduled_end IS NULL

       OR NOT isfinite(s.scheduled_end)

       OR s.scheduled_end <= clock_timestamp()

    THEN

        RAISE EXCEPTION
            'This session is not open for registration.';

    END IF;

    -- Preserve existing registration response.
    -- Do not create duplicate registrations.

    IF EXISTS (
        SELECT 1

        FROM public.session_registrations r

        WHERE r.session_id = p_session

          AND r.user_id = v_uid
    ) THEN

        RETURN jsonb_build_object(
            'status', 'already registered'
        );

    END IF;

    -- Enforce Career Path prerequisites.
    --
    -- Legacy unassigned sessions remain eligible
    -- under their existing registration rules.

    IF NOT public.career_path_prerequisite_met(
        v_uid,
        p_session
    ) THEN

        RAISE EXCEPTION
            'Complete the prerequisite mastery tier before registering for this session.';

    END IF;

    -- Protected HitPay sessions must use the existing
    -- verified payment and registration workflow.

    IF public.hitpay_is_sandbox_session(
        p_session
    ) THEN

        RAISE EXCEPTION
            'Complete verified HitPay payment before registration.';

    END IF;

    -- Preserve the existing ordinary-session
    -- capacity calculation.

    IF (
        SELECT count(*)

        FROM public.session_registrations r

        WHERE r.session_id = p_session
    ) >= s.capacity THEN

        RAISE EXCEPTION
            'This session is full.';

    END IF;

    -- Preserve existing free and ordinary paid
    -- registration behavior.

    v_free := coalesce(
        s.admission_fee,
        0
    ) = 0;

    INSERT INTO public.session_registrations (
        session_id,
        user_id,
        payment_status,
        zoom_access_released
    )
    VALUES (
        p_session,

        v_uid,

        (
            CASE
                WHEN v_free THEN 'FREE'
                ELSE 'UNPAID'
            END
        )::public.registration_payment_status_enum,

        v_free
    );

    -- Preserve the existing frontend response contract.

    RETURN jsonb_build_object(

        'status', 'registered',

        'free', v_free,

        'fee', s.admission_fee

    );

END;
$function$;

-- 3. Verify RPC ownership and effective permissions.
-- Existing permissions are preserved.

DO $registration_security$
BEGIN

    IF NOT EXISTS (
        SELECT 1

        FROM pg_proc p

        WHERE p.oid =
            'public.member_register_session(uuid)'::regprocedure

          AND p.prosecdef IS TRUE

          AND pg_get_userbyid(p.proowner) = 'postgres'
    ) THEN

        RAISE EXCEPTION
            'Unexpected registration RPC ownership or security.';

    END IF;

    IF has_function_privilege(
        'anon',
        'public.member_register_session(uuid)',
        'EXECUTE'
    ) THEN

        RAISE EXCEPTION
            'Unexpected anonymous registration access.';

    END IF;

    IF NOT has_function_privilege(
        'authenticated',
        'public.member_register_session(uuid)',
        'EXECUTE'
    ) THEN

        RAISE EXCEPTION
            'Authenticated registration access is missing.';

    END IF;

    IF NOT has_function_privilege(
        'service_role',
        'public.member_register_session(uuid)',
        'EXECUTE'
    ) THEN

        RAISE EXCEPTION
            'Trusted backend registration access is missing.';

    END IF;

END;
$registration_security$;

COMMIT;
