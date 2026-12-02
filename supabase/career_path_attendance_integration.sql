
-- ============================================================
-- Career Path Attendance Integration
--
-- Use Case: UC-SEM-05 - Record Session Completion
--
-- Automatically synchronizes Career Path mastery progress
-- after existing verified attendance processing.
--
-- Preserves:
--   Existing HR Admin authorization
--   Zoom meeting verification
--   Payment eligibility
--   Attendance processing
--   Certificate protection
--   Session completion
--   Existing RPC response fields
--
-- REVIEW CANDIDATE - NOT APPROVED FOR DEPLOYMENT
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ============================================================
-- 1. Verify dependencies and approved attendance baseline.
-- ============================================================

DO $attendance_dependencies$
BEGIN

    IF to_regprocedure(
        'public.career_path_sync_session_progress(uuid)'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Career Path session synchronization is missing.';

    END IF;

    IF to_regprocedure(
        'public.career_path_refresh_progress(uuid,uuid)'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Career Path progress refresh is missing.';

    END IF;

    IF to_regprocedure(
        'public.career_path_qualifying_session_ids(uuid,uuid)'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Career Path qualification engine is missing.';

    END IF;

    IF to_regprocedure(
        'public.admin_sync_attendance(uuid)'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Existing attendance synchronization RPC is missing.';

    END IF;

    IF md5(
        pg_get_functiondef(
            'public.admin_sync_attendance(uuid)'::regprocedure
        )
    ) IS DISTINCT FROM
        '0978f194c35d6613bad93c07478a2cbc'
    THEN

        RAISE EXCEPTION
            'Unexpected attendance synchronization baseline.';

    END IF;

    IF NOT EXISTS (
        SELECT 1

        FROM pg_proc p

        WHERE p.oid =
            'public.career_path_sync_session_progress(uuid)'::regprocedure

          AND p.prosecdef IS TRUE

          AND pg_get_userbyid(p.proowner) = 'postgres'

          AND p.prorettype = 'jsonb'::regtype
    ) THEN

        RAISE EXCEPTION
            'Unexpected Career Path synchronization function security or return type.';

    END IF;

END;
$attendance_dependencies$;

-- ============================================================
-- 2. Integrate automatic Career Path synchronization.
--
-- Insert the synchronization call after session completion
-- and before the existing attendance response.
--
-- Do not change the early no-logs response.
-- Do not change existing certificate processing.
-- ============================================================

DO $attendance_integration$
DECLARE

    v_definition text;

    v_original text;

    v_replacement text;

BEGIN

    SELECT pg_get_functiondef(
        'public.admin_sync_attendance(uuid)'::regprocedure
    )
    INTO v_definition;

    -- Reject an unexpected duplicate integration.

    IF strpos(
        v_definition,
        'public.career_path_sync_session_progress'
    ) > 0 THEN

        RAISE EXCEPTION
            'Career Path attendance integration already exists.';

    END IF;

    -- Match the existing final attendance response.
    -- This anchor must not match the early no-logs response.

    v_original := $anchor$
    RETURN jsonb_build_object(
        'no_logs', false,
$anchor$;

    v_original := trim(
        both chr(10) from v_original
    );

    -- Insert automatic synchronization immediately before
    -- the final attendance response.

    v_replacement := $replacement$
    -- Automatically synchronize Career Path progress
    -- after verified attendance and session completion.
    --
    -- Legacy unassigned sessions return without updating
    -- Career Path progress.
    --
    -- Sandbox-paid attendance is excluded by the centralized
    -- Career Path qualification engine.
    --
    -- Repeated synchronization recalculates verified progress
    -- instead of incrementing duplicate session contributions.

    PERFORM public.career_path_sync_session_progress(
        p_session
    );

    RETURN jsonb_build_object(
        'no_logs', false,
$replacement$;

    v_replacement := trim(
        both chr(10) from v_replacement
    );

    -- Require exactly one matching integration anchor.

    IF (
        length(v_definition)
        - length(
            replace(
                v_definition,
                v_original,
                ''
            )
        )
    ) <> length(v_original) THEN

        RAISE EXCEPTION
            'Unexpected attendance response structure.';

    END IF;

    -- Preserve the complete existing attendance function
    -- except for the automatic synchronization invocation.

    v_definition := replace(
        v_definition,
        v_original,
        v_replacement
    );

    EXECUTE v_definition;

END;
$attendance_integration$;

-- ============================================================
-- 3. Verify the installed integration structure.
-- ============================================================

DO $attendance_verification$
DECLARE

    v_definition text;

    v_completion_position integer;

    v_sync_position integer;

    v_response_position integer;

    v_no_logs_position integer;

    v_sync_call text :=
        'public.career_path_sync_session_progress(';

BEGIN

    SELECT pg_get_functiondef(
        'public.admin_sync_attendance(uuid)'::regprocedure
    )
    INTO v_definition;

    -- Require exactly one synchronization invocation.

    IF (
        length(v_definition)
        - length(
            replace(
                v_definition,
                v_sync_call,
                ''
            )
        )
    ) <> length(v_sync_call) THEN

        RAISE EXCEPTION
            'Unexpected Career Path synchronization invocation count.';

    END IF;

    -- Confirm that synchronization occurs after completion.

    v_completion_position := strpos(
        v_definition,
        'SET session_status = ''Completed'''
    );

    v_sync_position := strpos(
        v_definition,
        v_sync_call
    );

    v_response_position := strpos(
        v_definition,
        '''no_logs'', false'
    );

    v_no_logs_position := strpos(
        v_definition,
        '''no_logs'', true'
    );

    IF v_completion_position = 0

       OR v_sync_position = 0

       OR v_response_position = 0

       OR v_no_logs_position = 0

       OR v_no_logs_position >= v_completion_position

       OR v_completion_position >= v_sync_position

       OR v_sync_position >= v_response_position

    THEN

        RAISE EXCEPTION
            'Unexpected attendance integration execution order.';

    END IF;

END;
$attendance_verification$;

-- ============================================================
-- 4. Preserve existing attendance RPC security.
-- ============================================================

DO $attendance_security$
BEGIN

    IF NOT EXISTS (
        SELECT 1

        FROM pg_proc p

        WHERE p.oid =
            'public.admin_sync_attendance(uuid)'::regprocedure

          AND p.prosecdef IS TRUE

          AND pg_get_userbyid(p.proowner) = 'postgres'
    ) THEN

        RAISE EXCEPTION
            'Unexpected attendance RPC ownership or security.';

    END IF;

    IF has_function_privilege(
        'anon',
        'public.admin_sync_attendance(uuid)',
        'EXECUTE'
    ) THEN

        RAISE EXCEPTION
            'Unexpected anonymous attendance access.';

    END IF;

    IF NOT has_function_privilege(
        'authenticated',
        'public.admin_sync_attendance(uuid)',
        'EXECUTE'
    ) THEN

        RAISE EXCEPTION
            'Authenticated attendance RPC access is missing.';

    END IF;

    IF has_function_privilege(
        'service_role',
        'public.admin_sync_attendance(uuid)',
        'EXECUTE'
    ) THEN

        RAISE EXCEPTION
            'Unexpected service role attendance RPC access.';

    END IF;

    -- Preserve restricted Career Path synchronization access.

    IF has_function_privilege(
        'anon',
        'public.career_path_sync_session_progress(uuid)',
        'EXECUTE'
    ) THEN

        RAISE EXCEPTION
            'Unexpected anonymous Career Path synchronization access.';

    END IF;

    IF has_function_privilege(
        'authenticated',
        'public.career_path_sync_session_progress(uuid)',
        'EXECUTE'
    ) THEN

        RAISE EXCEPTION
            'Unexpected authenticated Career Path synchronization access.';

    END IF;

    IF NOT has_function_privilege(
        'service_role',
        'public.career_path_sync_session_progress(uuid)',
        'EXECUTE'
    ) THEN

        RAISE EXCEPTION
            'Trusted Career Path synchronization access is missing.';

    END IF;

END;
$attendance_security$;

COMMIT;
