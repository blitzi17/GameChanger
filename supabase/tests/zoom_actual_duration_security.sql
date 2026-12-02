
\set ON_ERROR_STOP on

BEGIN;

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
    v_row JSONB;
    v_rows JSONB;

    v_test_evidence JSONB;
    v_test_rows JSONB;
    v_test_admin UUID;
    v_test_meeting TEXT;

    v_error TEXT;
    v_expected_error TEXT;

    v_imported INTEGER;
    v_count INTEGER;
    v_status TEXT;
    v_pct NUMERIC;

    i INTEGER;
BEGIN
    -- Locate the active administrator.
    SELECT p.id
    INTO v_admin
    FROM public.profiles p
    JOIN public.users u ON u.user_id = p.id
    WHERE p.role = 'admin'
      AND p.status = 'Active'
      AND u.role = 'HR_ADMIN'
      AND u.account_status = 'Active'
    LIMIT 1;

    -- Locate an existing eligible verified registrant.
    SELECT
        s.session_id,
        s.zoom_meeting_id::TEXT,
        r.registration_id,
        r.user_id,
        z.registered_email
    INTO
        v_session,
        v_meeting_id,
        v_registration,
        v_member,
        v_email
    FROM public.zoom_registrants z
    JOIN public.session_registrations r
        ON r.registration_id = z.registration_id
    JOIN public.training_sessions s
        ON s.session_id = r.session_id
    JOIN public.zoom_verified_meetings m
        ON m.session_id = s.session_id
    JOIN public.users u
        ON u.user_id = r.user_id
    WHERE s.zoom_auto_created IS TRUE
      AND m.lifecycle_status = 'ACTIVE'
      AND m.zoom_meeting_id = s.zoom_meeting_id::TEXT
      AND z.zoom_meeting_id = m.zoom_meeting_id
      AND r.attendance_status = 'REGISTERED'
      AND r.payment_status IN ('FREE', 'PAID', 'WAIVED')
      AND r.zoom_access_released IS TRUE
      AND u.role = 'MEMBER'
      AND u.account_status = 'Active'
      AND public.zoom_attendance_payment_eligible(
          r.registration_id
      )
    LIMIT 1;

    IF v_admin IS NULL OR v_session IS NULL THEN
        RAISE EXCEPTION
            'Required verified test fixture not found.';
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

    v_start := date_trunc(
        'second', now() - interval '2 days'
    );

    v_end := v_start + interval '1 hour';

    UPDATE public.training_sessions
    SET scheduled_start = v_start,
        scheduled_end = v_end,
        duration_minutes = 60,
        session_status = 'Upcoming'
    WHERE session_id = v_session;

    v_evidence := jsonb_build_object(
        'zoom_meeting_id', v_meeting_id,
        'zoom_meeting_uuid', 'actual-security-test-uuid',
        'actual_start', v_start,
        'actual_end', v_end,
        'actual_duration_seconds', 3600
    );

    v_row := jsonb_build_object(
        'email', v_email,
        'name', 'Verified Regression Member',
        'join', v_start,
        'leave', v_start + interval '48 minutes',
        'seconds', 2880,
        'minutes', 48
    );

    v_rows := jsonb_build_array(v_row);

    -- SEC-01 through SEC-05:
    -- Reject invalid evidence and verify atomic rollback.

    FOR i IN 1..5 LOOP

        v_test_evidence := v_evidence;
        v_test_rows := v_rows;
        v_test_admin := v_admin;
        v_test_meeting := v_meeting_id;
        v_error := NULL;

        CASE i
            WHEN 1 THEN
                v_test_meeting := v_meeting_id || '9';
                v_expected_error :=
                    'Meeting identity mismatch.';

            WHEN 2 THEN
                v_test_evidence := jsonb_set(
                    v_evidence,
                    '{actual_duration_seconds}',
                    '9999'::JSONB
                );
                v_expected_error :=
                    'Invalid meeting completion timestamps.';

            WHEN 3 THEN
                v_test_rows := jsonb_build_array(
                    jsonb_set(
                        v_row,
                        '{leave}',
                        to_jsonb(
                            v_end + interval '1 minute'
                        )
                    )
                );
                v_expected_error :=
                    'Attendance exceeds meeting boundaries.';

            WHEN 4 THEN
                v_test_rows := jsonb_build_array(
                    v_row, v_row
                );
                v_expected_error :=
                    'Duplicate attendance emails.';

            WHEN 5 THEN
                v_test_admin := v_member;
                v_expected_error :=
                    'Administrator access required.';
        END CASE;

        BEGIN
            PERFORM public.zoom_import_actual_attendance(
                v_test_admin,
                v_session,
                v_test_meeting,
                v_test_evidence,
                v_test_rows
            );
        EXCEPTION
            WHEN OTHERS THEN
                v_error := SQLERRM;
        END;

        IF v_error IS DISTINCT FROM v_expected_error THEN
            RAISE EXCEPTION
                'SEC-0% failed. Expected: %, received: %',
                i, v_expected_error, v_error;
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.zoom_meeting_completion_evidence
            WHERE session_id = v_session
        ) OR EXISTS (
            SELECT 1
            FROM public.attendance_logs
            WHERE session_id = v_session
        ) THEN
            RAISE EXCEPTION
                'SEC-0% failed: partial evidence remains.',
                i;
        END IF;

        RAISE NOTICE 'SEC-0% PASSED', i;
    END LOOP;

    -- Import one valid verified participant and
    -- one participant with an unrelated email.

    v_rows := jsonb_build_array(
        v_row,
        jsonb_set(
            v_row,
            '{email}',
            '"unmatched-actual-test@example.invalid"'::JSONB
        )
    );

    v_imported := public.zoom_import_actual_attendance(
        v_admin,
        v_session,
        v_meeting_id,
        v_evidence,
        v_rows
    );

    IF v_imported IS DISTINCT FROM 2 THEN
        RAISE EXCEPTION 'Incorrect attendance import count.';
    END IF;

    -- SEC-06: Correct registered email is matched.

    SELECT count(*)
    INTO v_count
    FROM public.attendance_logs
    WHERE session_id = v_session
      AND user_id = v_member
      AND zoom_identity_verified IS TRUE
      AND zoom_duration_seconds = 2880
      AND meets_80_percent_threshold IS TRUE
      AND attendance_percentage = 80;

    IF v_count <> 1 THEN
        RAISE EXCEPTION 'SEC-06 failed.';
    END IF;

    RAISE NOTICE 'SEC-06 PASSED: verified email matched';

    -- SEC-07: Incorrect email remains unmatched.

    SELECT count(*)
    INTO v_count
    FROM public.attendance_logs
    WHERE session_id = v_session
      AND zoom_user_email =
          'unmatched-actual-test@example.invalid'
      AND user_id IS NULL
      AND zoom_identity_verified IS FALSE;

    IF v_count <> 1 THEN
        RAISE EXCEPTION 'SEC-07 failed.';
    END IF;

    RAISE NOTICE 'SEC-07 PASSED: incorrect email unmatched';

    -- SEC-08: Repeated import must be rejected.

    v_error := NULL;

    BEGIN
        PERFORM public.zoom_import_actual_attendance(
            v_admin,
            v_session,
            v_meeting_id,
            v_evidence,
            v_rows
        );
    EXCEPTION
        WHEN OTHERS THEN
            v_error := SQLERRM;
    END;

    IF v_error IS DISTINCT FROM
        'Existing session evidence is protected.'
    THEN
        RAISE EXCEPTION
            'SEC-08 failed: unexpected result %', v_error;
    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.attendance_logs
    WHERE session_id = v_session;

    IF v_count <> 2 THEN
        RAISE EXCEPTION
            'SEC-08 failed: existing logs changed.';
    END IF;

    RAISE NOTICE 'SEC-08 PASSED: repeated import blocked';

    -- SEC-09: Verified member qualifies for certificate.

    PERFORM public.admin_sync_attendance(v_session);

    SELECT attendance_status::TEXT
    INTO v_status
    FROM public.session_registrations
    WHERE registration_id = v_registration;

    IF v_status IS DISTINCT FROM 'ATTENDED' THEN
        RAISE EXCEPTION
            'SEC-09 failed: incorrect attendance status.';
    END IF;

    PERFORM public.admin_generate_certificates(v_session);

    SELECT count(*)
    INTO v_count
    FROM public.issued_certificates
    WHERE registration_id = v_registration;

    IF v_count <> 1 THEN
        RAISE EXCEPTION
            'SEC-09 failed: certificate not generated.';
    END IF;

    RAISE NOTICE 'SEC-09 PASSED: certificate generated';

    RAISE NOTICE 'All nine security regression tests passed.';
END;
$$;

ROLLBACK;
