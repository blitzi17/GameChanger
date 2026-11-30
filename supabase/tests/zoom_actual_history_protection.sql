
\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
    v_admin UUID;
    v_session UUID;
    v_meeting_id TEXT;
    v_error TEXT;
BEGIN
    IF current_database() <>
        'gc_actual_history_validation'
    THEN
        RAISE EXCEPTION 'Incorrect historical testing database.';
    END IF;

    SELECT p.id
    INTO v_admin
    FROM public.profiles p
    JOIN public.users u ON u.user_id = p.id
    WHERE p.role = 'admin'
      AND p.status = 'Active'
      AND u.role = 'HR_ADMIN'
      AND u.account_status = 'Active'
    LIMIT 1;

    SELECT s.session_id, s.zoom_meeting_id::TEXT
    INTO v_session, v_meeting_id
    FROM public.training_sessions s
    WHERE s.title = 'TEST LEGACY FREE'
      AND EXISTS (
          SELECT 1
          FROM public.attendance_logs l
          WHERE l.session_id = s.session_id
      );

    IF v_admin IS NULL OR v_session IS NULL THEN
        RAISE EXCEPTION 'Historical test fixture not found.';
    END IF;

    PERFORM set_config(
        'request.jwt.claim.sub',
        v_admin::TEXT,
        true
    );

    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', v_admin,
            'role', 'authenticated'
        )::TEXT,
        true
    );

    -- HIST-01: Historical attendance cannot be reimported.
    v_error := NULL;

    BEGIN
        PERFORM public.zoom_import_actual_attendance(
            v_admin,
            v_session,
            v_meeting_id,
            '{}'::JSONB,
            '[]'::JSONB
        );
    EXCEPTION
        WHEN OTHERS THEN
            v_error := SQLERRM;
    END;

    IF v_error IS DISTINCT FROM
        'Existing session evidence is protected.'
    THEN
        RAISE EXCEPTION 'HIST-01 failed: %', v_error;
    END IF;

    RAISE NOTICE 'HIST-01 PASSED: historical reimport blocked';

    -- HIST-02: Historical attendance is not recalculated.
    v_error := NULL;

    BEGIN
        PERFORM public.admin_sync_attendance(v_session);
    EXCEPTION
        WHEN OTHERS THEN
            v_error := SQLERRM;
    END;

    IF v_error IS DISTINCT FROM
        'Actual meeting completion evidence is required.'
    THEN
        RAISE EXCEPTION 'HIST-02 failed: %', v_error;
    END IF;

    RAISE NOTICE 'HIST-02 PASSED: historical sync blocked';

    -- HIST-03: New automatic certificates require evidence.
    v_error := NULL;

    BEGIN
        PERFORM public.admin_generate_certificates(v_session);
    EXCEPTION
        WHEN OTHERS THEN
            v_error := SQLERRM;
    END;

    IF v_error IS DISTINCT FROM
        'Actual meeting completion evidence is required.'
    THEN
        RAISE EXCEPTION 'HIST-03 failed: %', v_error;
    END IF;

    RAISE NOTICE 'HIST-03 PASSED: automatic generation blocked';

    -- HIST-04: Verify attendance remains identical.
    IF EXISTS (
        SELECT * FROM public.attendance_logs
        EXCEPT ALL
        SELECT * FROM actual_duration_test.attendance_before
    ) OR EXISTS (
        SELECT * FROM actual_duration_test.attendance_before
        EXCEPT ALL
        SELECT * FROM public.attendance_logs
    ) THEN
        RAISE EXCEPTION 'HIST-04 failed.';
    END IF;

    RAISE NOTICE 'HIST-04 PASSED: attendance unchanged';

    -- HIST-05: Verify existing certificates remain identical.
    IF EXISTS (
        SELECT * FROM public.issued_certificates
        EXCEPT ALL
        SELECT * FROM actual_duration_test.certificates_before
    ) OR EXISTS (
        SELECT * FROM actual_duration_test.certificates_before
        EXCEPT ALL
        SELECT * FROM public.issued_certificates
    ) THEN
        RAISE EXCEPTION 'HIST-05 failed.';
    END IF;

    RAISE NOTICE 'HIST-05 PASSED: certificates unchanged';

    RAISE NOTICE 'All five historical protection tests passed.';
END;
$$;

ROLLBACK;
