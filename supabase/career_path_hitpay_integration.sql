
-- ============================================================
-- Career Path HitPay Integration
--
-- Enforces strict mastery prerequisites during:
--   1. Payment eligibility validation
--   2. Checkout creation claims
--   3. Verified payment finalization
--
-- Preserves existing checkout persistence, payment evidence,
-- reconciliation, sandbox authorization and gateway workflows.
--
-- REVIEW CANDIDATE - NOT APPROVED FOR DEPLOYMENT
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ============================================================
-- 1. Verify dependencies and approved function baselines.
-- ============================================================

DO $hitpay_dependencies$
DECLARE
    v_function record;
BEGIN

    IF to_regprocedure(
        'public.career_path_prerequisite_met(uuid,uuid)'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Career Path prerequisite validation is missing.';

    END IF;

    FOR v_function IN

        SELECT *
        FROM (
            VALUES

            (
                'public.hitpay_check_eligibility(uuid)',
                '7c3a29548591287b1c2b77e95175b349'
            ),

            (
                'public.hitpay_claim_checkout(uuid,uuid)',
                '31c278e44fc10d98f5008d2830ee763b'
            ),

            (
                'public.hitpay_create_pending(uuid)',
                '077df1aeaa257f9d4b0a822c1b305dd6'
            ),

            (
                'public.hitpay_finalize_payment(text,text,text,numeric,text,public.payment_channel_enum,text,jsonb)',
                '2c894dd906b7908c54018d84336b83db'
            ),

            (
                'public.hitpay_lock_checkout_session(uuid,uuid)',
                '259488023c23315cfc6071214c2561f2'
            ),

            (
                'public.hitpay_save_checkout(uuid,uuid,text,text)',
                '81fadba066f993ee47cd306d1a1fc33a'
            )

        ) AS baseline(
            function_signature,
            expected_checksum
        )

    LOOP

        IF to_regprocedure(
            v_function.function_signature
        ) IS NULL THEN

            RAISE EXCEPTION
                'Required HitPay function is missing: %',
                v_function.function_signature;

        END IF;

        IF md5(
            pg_get_functiondef(
                v_function.function_signature::regprocedure
            )
        ) IS DISTINCT FROM
            v_function.expected_checksum
        THEN

            RAISE EXCEPTION
                'Unexpected HitPay baseline: %',
                v_function.function_signature;

        END IF;

    END LOOP;

END;
$hitpay_dependencies$;

-- ============================================================
-- 2. Integrate strict payment eligibility.
--
-- Preserve authentication, active member validation,
-- admission fee, duplicate registration, capacity
-- and existing response fields.
-- ============================================================

DO $hitpay_eligibility$
DECLARE

    v_definition text;

    v_start integer;

    v_end integer;

    v_original text;

    v_replacement text;

BEGIN

    SELECT pg_get_functiondef(
        'public.hitpay_check_eligibility(uuid)'::regprocedure
    )
    INTO v_definition;

    -- Replace only the existing prerequisite section.

    v_start := strpos(
        v_definition,
        '-- 5. Check Career Path prerequisite.'
    );

    v_end := strpos(
        v_definition,
        '-- 6. Prevent duplicate paid registration.'
    );

    IF v_start = 0
       OR v_end = 0
       OR v_end <= v_start
    THEN

        RAISE EXCEPTION
            'Unexpected HitPay eligibility prerequisite structure.';

    END IF;

    v_replacement := $replacement$
-- 5. Check strict Career Path prerequisites.
    IF public.career_path_prerequisite_met(
        v_user_id,
        p_session_id
    ) IS DISTINCT FROM true THEN

        RAISE EXCEPTION
            'Complete the required prerequisite first.';

    END IF;

    $replacement$;

    v_definition := overlay(
        v_definition
        placing v_replacement
        from v_start
        for (v_end - v_start)
    );

    -- Remove the obsolete prerequisite variable.

    v_original := '    v_prerequisite uuid;';

    IF (
        length(v_definition)
        - length(replace(v_definition, v_original, ''))
    ) <> length(v_original) THEN

        RAISE EXCEPTION
            'Unexpected eligibility declaration structure.';

    END IF;

    v_definition := replace(
        v_definition,
        v_original,
        ''
    );

    -- Strengthen the existing session availability check.

    v_original :=
        'OR v_session.scheduled_end <= now() THEN';

    v_replacement := $replacement$
OR v_session.scheduled_end IS NULL
       OR NOT isfinite(v_session.scheduled_end)
       OR v_session.scheduled_end <= clock_timestamp() THEN
$replacement$;

    v_replacement := trim(
        both chr(10) from v_replacement
    );

    IF (
        length(v_definition)
        - length(replace(v_definition, v_original, ''))
    ) <> length(v_original) THEN

        RAISE EXCEPTION
            'Unexpected eligibility availability structure.';

    END IF;

    v_definition := replace(
        v_definition,
        v_original,
        v_replacement
    );

    EXECUTE v_definition;

END;
$hitpay_eligibility$;

-- ============================================================
-- 3. Protect new checkout creation claims.
--
-- The existing session lock is preserved.
--
-- Do not modify hitpay_lock_checkout_session(), because
-- hitpay_save_checkout() also uses that function.
-- ============================================================

DO $hitpay_checkout_claim$
DECLARE

    v_definition text;

    v_original text;

    v_replacement text;

BEGIN

    SELECT pg_get_functiondef(
        'public.hitpay_claim_checkout(uuid,uuid)'::regprocedure
    )
    INTO v_definition;

    v_original := 'AND EXISTS (';

    v_replacement := $replacement$
AND public.career_path_prerequisite_met(
          t.user_id,
          t.session_id
      ) IS TRUE

      AND EXISTS (
          SELECT 1
          FROM public.users u
          WHERE u.user_id = t.user_id
            AND u.role = 'MEMBER'
            AND u.account_status = 'Active'
      )

      AND EXISTS (
$replacement$;

    v_replacement := trim(
        both chr(10) from v_replacement
    );

    IF (
        length(v_definition)
        - length(replace(v_definition, v_original, ''))
    ) <> length(v_original) THEN

        RAISE EXCEPTION
            'Unexpected checkout claim validation structure.';

    END IF;

    v_definition := replace(
        v_definition,
        v_original,
        v_replacement
    );

    EXECUTE v_definition;

END;
$hitpay_checkout_claim$;

-- ============================================================
-- 4. Integrate verified payment finalization.
--
-- An ineligible successful payment must enter the existing
-- reconciliation workflow instead of losing gateway evidence.
--
-- Preserve existing payment verification, registration,
-- idempotency, capacity and receipt handling.
-- ============================================================

DO $hitpay_finalization$
DECLARE

    v_definition text;

    v_start integer;

    v_end integer;

    v_original text;

    v_replacement text;

BEGIN

    SELECT pg_get_functiondef(
        'public.hitpay_finalize_payment(text,text,text,numeric,text,public.payment_channel_enum,text,jsonb)'::regprocedure
    )
    INTO v_definition;

    -- Replace only the prerequisite validation section.

    v_start := strpos(
        v_definition,
        '-- 11. Recheck Career Path prerequisites.'
    );

    v_end := strpos(
        v_definition,
        '-- 12. Check existing registration.'
    );

    IF v_start = 0
       OR v_end = 0
       OR v_end <= v_start
    THEN

        RAISE EXCEPTION
            'Unexpected payment finalization prerequisite structure.';

    END IF;

    v_replacement := $replacement$
-- 11. Recheck strict Career Path prerequisites.
    IF v_review_reason IS NULL

       AND public.career_path_prerequisite_met(
           v_payment.user_id,
           v_payment.session_id
       ) IS DISTINCT FROM true

    THEN

        v_review_reason :=
            'Career Path prerequisite is no longer satisfied.';

    END IF;

    $replacement$;

    v_definition := overlay(
        v_definition
        placing v_replacement
        from v_start
        for (v_end - v_start)
    );

    -- Remove the obsolete prerequisite variable.

    v_original := '    v_prerequisite uuid;';

    IF (
        length(v_definition)
        - length(replace(v_definition, v_original, ''))
    ) <> length(v_original) THEN

        RAISE EXCEPTION
            'Unexpected finalization declaration structure.';

    END IF;

    v_definition := replace(
        v_definition,
        v_original,
        ''
    );

    -- Strengthen session availability validation while
    -- preserving the existing reconciliation branch.

    v_original :=
        'OR v_session.scheduled_end <= now()';

    v_replacement := $replacement$
OR NOT isfinite(v_session.scheduled_end)
       OR v_session.scheduled_end <= clock_timestamp()
$replacement$;

    v_replacement := trim(
        both chr(10) from v_replacement
    );

    IF (
        length(v_definition)
        - length(replace(v_definition, v_original, ''))
    ) <> length(v_original) THEN

        RAISE EXCEPTION
            'Unexpected finalization availability structure.';

    END IF;

    v_definition := replace(
        v_definition,
        v_original,
        v_replacement
    );

    EXECUTE v_definition;

END;
$hitpay_finalization$;

-- ============================================================
-- 5. Verify that protected HitPay functions remain unchanged.
-- ============================================================

DO $hitpay_preservation$
DECLARE

    v_function record;

BEGIN

    FOR v_function IN

        SELECT *
        FROM (
            VALUES

            (
                'public.hitpay_create_pending(uuid)',
                '077df1aeaa257f9d4b0a822c1b305dd6'
            ),

            (
                'public.hitpay_lock_checkout_session(uuid,uuid)',
                '259488023c23315cfc6071214c2561f2'
            ),

            (
                'public.hitpay_save_checkout(uuid,uuid,text,text)',
                '81fadba066f993ee47cd306d1a1fc33a'
            )

        ) AS baseline(
            function_signature,
            expected_checksum
        )

    LOOP

        IF md5(
            pg_get_functiondef(
                v_function.function_signature::regprocedure
            )
        ) IS DISTINCT FROM
            v_function.expected_checksum
        THEN

            RAISE EXCEPTION
                'Protected HitPay function changed: %',
                v_function.function_signature;

        END IF;

    END LOOP;

END;
$hitpay_preservation$;

-- ============================================================
-- 6. Verify ownership and effective RPC permissions.
--
-- Member-facing RPCs remain accessible to authenticated users.
-- Trusted payment finalization and checkout functions remain
-- restricted to the trusted backend.
-- ============================================================

DO $hitpay_security$
DECLARE

    v_function record;

BEGIN

    FOR v_function IN

        SELECT *
        FROM (
            VALUES

            (
                'public.hitpay_check_eligibility(uuid)',
                true,
                true
            ),

            (
                'public.hitpay_create_pending(uuid)',
                true,
                true
            ),

            (
                'public.hitpay_claim_checkout(uuid,uuid)',
                false,
                true
            ),

            (
                'public.hitpay_finalize_payment(text,text,text,numeric,text,public.payment_channel_enum,text,jsonb)',
                false,
                true
            ),

            (
                'public.hitpay_lock_checkout_session(uuid,uuid)',
                false,
                false
            ),

            (
                'public.hitpay_save_checkout(uuid,uuid,text,text)',
                false,
                true
            )

        ) AS permissions(
            function_signature,
            authenticated_allowed,
            service_role_allowed
        )

    LOOP

        IF NOT EXISTS (
            SELECT 1

            FROM pg_proc p

            WHERE p.oid =
                v_function.function_signature::regprocedure

              AND p.prosecdef IS TRUE

              AND pg_get_userbyid(p.proowner) = 'postgres'
        ) THEN

            RAISE EXCEPTION
                'Unexpected HitPay RPC security: %',
                v_function.function_signature;

        END IF;

        IF has_function_privilege(
            'anon',
            v_function.function_signature,
            'EXECUTE'
        ) THEN

            RAISE EXCEPTION
                'Unexpected anonymous HitPay access: %',
                v_function.function_signature;

        END IF;

        IF has_function_privilege(
            'authenticated',
            v_function.function_signature,
            'EXECUTE'
        ) IS DISTINCT FROM
            v_function.authenticated_allowed
        THEN

            RAISE EXCEPTION
                'Unexpected authenticated HitPay access: %',
                v_function.function_signature;

        END IF;

        IF has_function_privilege(
            'service_role',
            v_function.function_signature,
            'EXECUTE'
        ) IS DISTINCT FROM
            v_function.service_role_allowed
        THEN

            RAISE EXCEPTION
                'Unexpected service role HitPay access: %',
                v_function.function_signature;

        END IF;

    END LOOP;

END;
$hitpay_security$;

COMMIT;
