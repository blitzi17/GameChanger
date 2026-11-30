
\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
    v_admin UUID;
    v_session UUID;
    v_registration UUID;
    v_member UUID;
    v_meeting_id TEXT;
    v_email TEXT;

    v_start TIMESTAMPTZ;
    v_end TIMESTAMPTZ;
    v_scheduled INTEGER;
    v_attended INTEGER;
    v_rows JSONB;

    v_count INTEGER;
    v_pct NUMERIC;
BEGIN
    -- Safety guard.
    IF current_database() <>
        'gc_actual_history_validation'
    THEN
        RAISE EXCEPTION 'Incorrect historical test database.';
    END IF;

    IF to_regclass(
        'public.zoom_meeting_completion_evidence'
    ) IS NOT NULL THEN
        RAISE EXCEPTION 'Migration already applied.';
    END IF;

    IF EXISTS (SELECT 1 FROM public.attendance_logs)
       OR EXISTS (SELECT 1 FROM public.issued_certificates)
    THEN
        RAISE EXCEPTION 'Historical fixture already exists.';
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

    SELECT
        s.session_id,
        r.registration_id,
        r.user_id,
        s.zoom_meeting_id::TEXT,
        u.email,
        s.duration_minutes * 60
    INTO
        v_session,
        v_registration,
        v_member,
        v_meeting_id,
        v_email,
        v_scheduled
    FROM public.training_sessions s
    JOIN public.session_registrations r
        ON r.session_id = s.session_id
    JOIN public.users u
        ON u.user_id = r.user_id
    WHERE s.title = 'TEST LEGACY FREE'
      AND r.attendance_status = 'REGISTERED'
      AND r.payment_status = 'FREE'
      AND r.zoom_access_released IS TRUE
      AND u.account_status = 'Active'
      AND public.zoom_attendance_payment_eligible(
          r.registration_id
      )
    LIMIT 1;

    IF v_admin IS NULL
       OR v_session IS NULL
       OR v_scheduled IS NULL
       OR v_scheduled <= 0
    THEN
        RAISE EXCEPTION 'Required fixture not found.';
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

    v_end := date_trunc(
        'second', now() - interval '3 days'
    );

    v_start := v_end -
        make_interval(secs => v_scheduled);

    v_attended := v_scheduled * 9 / 10;

    UPDATE public.training_sessions
    SET scheduled_start = v_start,
        scheduled_end = v_end,
        session_status = 'Upcoming'
    WHERE session_id = v_session;

    v_rows := jsonb_build_array(
        jsonb_build_object(
            'email', v_email,
            'name', 'Historical Test Member',
            'join', v_start,
            'leave', v_start +
                make_interval(secs => v_attended),
            'seconds', v_attended,
            'minutes', v_attended / 60
        )
    );

    -- Use the OLD attendance importer.
    v_count := public.zoom_import_verified_attendance(
        v_admin,
        v_session,
        v_meeting_id,
        v_rows
    );

    IF v_count IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'Historical attendance import failed.';
    END IF;

    PERFORM public.admin_sync_attendance(v_session);

    PERFORM public.admin_generate_certificates(v_session);

    SELECT attendance_percentage
    INTO v_pct
    FROM public.attendance_logs
    WHERE session_id = v_session
      AND user_id = v_member;

    IF v_pct IS DISTINCT FROM ROUND(
        v_attended::NUMERIC * 100 / v_scheduled,
        2
    ) THEN
        RAISE EXCEPTION 'Historical percentage incorrect.';
    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.issued_certificates
    WHERE registration_id = v_registration;

    IF v_count <> 1 THEN
        RAISE EXCEPTION 'Historical certificate not created.';
    END IF;

    RAISE NOTICE
        'Historical attendance created: % percent',
        v_pct;

    RAISE NOTICE
        'Historical certificate created successfully.';
END;
$$;

-- Store exact historical snapshots for comparison.
CREATE SCHEMA actual_duration_test;

CREATE TABLE actual_duration_test.attendance_before AS
SELECT * FROM public.attendance_logs;

CREATE TABLE actual_duration_test.certificates_before AS
SELECT * FROM public.issued_certificates;

CREATE TABLE actual_duration_test.registrations_before AS
SELECT * FROM public.session_registrations;

CREATE TABLE actual_duration_test.sessions_before AS
SELECT * FROM public.training_sessions;

COMMIT;
