
\set ON_ERROR_STOP on

BEGIN;

-- Safety guard: never execute against a cloud database.
DO $$
BEGIN
    IF current_database() <> 'gc_clean_validation' THEN
        RAISE EXCEPTION 'Incorrect testing database.';
    END IF;
END;
$$;

DO $$
DECLARE
    v_admin UUID;
    v_session UUID;
    v_member UUID;
    v_registration UUID;
    v_email TEXT;
    v_meeting_id TEXT;

    v_start TIMESTAMPTZ;
    v_end TIMESTAMPTZ;

    v_evidence JSONB;
    v_rows JSONB;

    v_actual INTEGER;
    v_scheduled INTEGER;
    v_attended INTEGER;
    v_expected_pct NUMERIC;
    v_expected_qualified BOOLEAN;

    v_pct NUMERIC;
    v_qualified BOOLEAN;
    v_status TEXT;
    v_imported INTEGER;
    v_certificates INTEGER;

    i INTEGER;
BEGIN
    -- Find an active administrator.
    SELECT p.id
    INTO v_admin
    FROM public.profiles p
    JOIN public.users u ON u.user_id = p.id
    WHERE p.role = 'admin'
      AND p.status = 'Active'
      AND u.role = 'HR_ADMIN'
      AND u.account_status = 'Active'
    LIMIT 1;

    IF v_admin IS NULL THEN
        RAISE EXCEPTION 'Test administrator not found.';
    END IF;

    -- Use the existing eligible legacy meeting fixture.
    SELECT
        s.session_id,
        s.zoom_meeting_id::TEXT,
        s.duration_minutes * 60,
        r.registration_id,
        r.user_id,
        u.email
    INTO
        v_session,
        v_meeting_id,
        v_scheduled,
        v_registration,
        v_member,
        v_email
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
      AND NOT EXISTS (
          SELECT 1
          FROM public.zoom_verified_meetings m
          WHERE m.session_id = s.session_id
      )
    LIMIT 1;

    IF v_session IS NULL
       OR v_scheduled IS NULL
       OR v_scheduled <= 0
    THEN
        RAISE EXCEPTION 'Eligible test fixture not found.';
    END IF;

    -- Simulate an administrator's authenticated identity.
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

    -- Move the local test session into the past.
    -- Changes will be rolled back.
    UPDATE public.training_sessions
    SET scheduled_start =
            now() - interval '1 day'
                  - make_interval(secs => v_scheduled),
        scheduled_end = now() - interval '1 day',
        session_status = 'Upcoming'
    WHERE session_id = v_session;

    -- Test five independent scenarios.
    FOR i IN 1..5 LOOP
        BEGIN
            CASE i
                WHEN 1 THEN
                    -- Actual meeting exceeds schedule.
                    v_actual := v_scheduled + 600;
                    v_attended := v_actual * 9 / 10;

                WHEN 2 THEN
                    -- Actual meeting is shorter.
                    v_actual := v_scheduled / 2;
                    v_attended := v_actual * 9 / 10;

                WHEN 3 THEN
                    -- Exactly 80 percent.
                    v_actual := 3600;
                    v_attended := 2880;

                WHEN 4 THEN
                    -- One second below 80 percent.
                    v_actual := 3600;
                    v_attended := 2879;

                WHEN 5 THEN
                    -- Full attendance.
                    v_actual := 1034;
                    v_attended := 1034;
            END CASE;

            v_expected_pct := ROUND(
                v_attended::NUMERIC * 100 / v_actual,
                2
            );

            v_expected_qualified :=
                v_attended::NUMERIC * 100
                    >= v_actual::NUMERIC * 80;

            v_end := date_trunc(
                'second',
                now() - interval '1 day'
            );

            v_start := v_end -
                make_interval(secs => v_actual);

            v_evidence := jsonb_build_object(
                'zoom_meeting_id', v_meeting_id,
                'zoom_meeting_uuid',
                    'actual-duration-test-' || i,
                'actual_start', v_start,
                'actual_end', v_end,
                'actual_duration_seconds', v_actual
            );

            v_rows := jsonb_build_array(
                jsonb_build_object(
                    'email', v_email,
                    'name', 'Regression Test Member',
                    'join', v_start,
                    'leave', v_start +
                        make_interval(secs => v_attended),
                    'seconds', v_attended,
                    'minutes', v_attended / 60
                )
            );

            -- Import actual meeting evidence and attendance.
            v_imported :=
                public.zoom_import_actual_attendance(
                    v_admin,
                    v_session,
                    v_meeting_id,
                    v_evidence,
                    v_rows
                );

            IF v_imported <> 1 THEN
                RAISE EXCEPTION 'Unexpected import count.';
            END IF;

            -- Verify calculated attendance.
            SELECT
                attendance_percentage,
                meets_80_percent_threshold
            INTO
                v_pct,
                v_qualified
            FROM public.attendance_logs
            WHERE session_id = v_session
              AND user_id = v_member
              AND zoom_identity_verified IS TRUE;

            IF v_pct IS DISTINCT FROM v_expected_pct
               OR v_qualified IS DISTINCT FROM
                  v_expected_qualified
            THEN
                RAISE EXCEPTION
                    'Attendance calculation failed. Test %',
                    i;
            END IF;

            -- Synchronize attendance.
            PERFORM public.admin_sync_attendance(
                v_session
            );

            SELECT attendance_status::TEXT
            INTO v_status
            FROM public.session_registrations
            WHERE registration_id = v_registration;

            IF v_status IS DISTINCT FROM (
                CASE
                    WHEN v_expected_qualified
                    THEN 'ATTENDED'
                    ELSE 'INCOMPLETE'
                END
            ) THEN
                RAISE EXCEPTION
                    'Incorrect attendance status. Test %',
                    i;
            END IF;

            -- Verify automatic certificate eligibility.
            PERFORM public.admin_generate_certificates(
                v_session
            );

            SELECT count(*)
            INTO v_certificates
            FROM public.issued_certificates
            WHERE registration_id = v_registration;

            IF v_certificates <> (
                CASE
                    WHEN v_expected_qualified THEN 1
                    ELSE 0
                END
            ) THEN
                RAISE EXCEPTION
                    'Incorrect certificate eligibility. Test %',
                    i;
            END IF;

            RAISE NOTICE
                'ACTUAL-SQL-0% PASSED: duration=%s, attendance=%s, percentage=%, qualified=%, certificates=%',
                i,
                v_actual,
                v_attended,
                v_pct,
                v_qualified,
                v_certificates;

            -- Deliberately roll back this individual test.
            RAISE EXCEPTION USING
                ERRCODE = 'Z0001',
                MESSAGE = 'Test completed successfully';

        EXCEPTION
            WHEN SQLSTATE 'Z0001' THEN
                NULL;
        END;
    END LOOP;

    RAISE NOTICE 'All five actual-duration tests passed.';
END;
$$;

ROLLBACK;
