
\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
    v_admin UUID;
    v_member UUID;
    v_session UUID;
    v_registration UUID;
    v_certificate UUID;
    v_repeat_certificate UUID;
    v_error TEXT;
    v_count INTEGER;
BEGIN
    IF current_database() <> 'gc_clean_validation' THEN
        RAISE EXCEPTION 'Incorrect testing database.';
    END IF;

    -- Locate active administrator.

    SELECT p.id
    INTO v_admin
    FROM public.profiles p
    JOIN public.users u ON u.user_id = p.id
    WHERE p.role = 'admin'
      AND p.status = 'Active'
      AND u.role = 'HR_ADMIN'
      AND u.account_status = 'Active'
    LIMIT 1;

    -- Locate an eligible registration without a certificate.

    SELECT
        s.session_id,
        r.registration_id,
        r.user_id
    INTO
        v_session,
        v_registration,
        v_member
    FROM public.training_sessions s
    JOIN public.session_registrations r
        ON r.session_id = s.session_id
    JOIN public.users u
        ON u.user_id = r.user_id
    WHERE s.title = 'TEST LEGACY FREE'
      AND r.payment_status = 'FREE'
      AND r.zoom_access_released IS TRUE
      AND u.role = 'MEMBER'
      AND u.account_status = 'Active'
      AND public.zoom_attendance_payment_eligible(
          r.registration_id
      )
      AND NOT EXISTS (
          SELECT 1
          FROM public.issued_certificates c
          WHERE c.registration_id = r.registration_id
      )
    LIMIT 1;

    IF v_admin IS NULL OR v_registration IS NULL THEN
        RAISE EXCEPTION 'Required test fixture not found.';
    END IF;

    -- Prepare completed local test session.

    UPDATE public.training_sessions
    SET scheduled_start = now() - interval '2 days',
        scheduled_end = now() - interval '1 day',
        session_status = 'Completed'
    WHERE session_id = v_session;

    -- OVR-01: Ordinary member cannot override.

    PERFORM set_config(
        'request.jwt.claim.sub',
        v_member::TEXT,
        true
    );

    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', v_member,
            'role', 'authenticated'
        )::TEXT,
        true
    );

    v_error := NULL;

    BEGIN
        PERFORM public.admin_override_certificate(
            v_registration,
            'Unauthorized test'
        );
    EXCEPTION
        WHEN OTHERS THEN
            v_error := SQLERRM;
    END;

    IF v_error IS DISTINCT FROM
        'Administrator access required.'
    THEN
        RAISE EXCEPTION 'OVR-01 failed: %', v_error;
    END IF;

    RAISE NOTICE 'OVR-01 PASSED: member override denied';

    -- Switch to active administrator.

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

    -- OVR-02: Empty override reason rejected.

    v_error := NULL;

    BEGIN
        PERFORM public.admin_override_certificate(
            v_registration,
            '   '
        );
    EXCEPTION
        WHEN OTHERS THEN
            v_error := SQLERRM;
    END;

    IF v_error IS DISTINCT FROM
        'Certificate override reason is required.'
    THEN
        RAISE EXCEPTION 'OVR-02 failed: %', v_error;
    END IF;

    RAISE NOTICE 'OVR-02 PASSED: reason required';

    -- OVR-03: Unfinished session rejected.

    UPDATE public.training_sessions
    SET session_status = 'Upcoming'
    WHERE session_id = v_session;

    v_error := NULL;

    BEGIN
        PERFORM public.admin_override_certificate(
            v_registration,
            'Unfinished session test'
        );
    EXCEPTION
        WHEN OTHERS THEN
            v_error := SQLERRM;
    END;

    IF v_error IS DISTINCT FROM
        'Session is not ready for certificate generation.'
    THEN
        RAISE EXCEPTION 'OVR-03 failed: %', v_error;
    END IF;

    RAISE NOTICE 'OVR-03 PASSED: unfinished session rejected';

    UPDATE public.training_sessions
    SET session_status = 'Completed'
    WHERE session_id = v_session;

    -- OVR-04: Unreleased Zoom access rejected.

    UPDATE public.session_registrations
    SET zoom_access_released = false
    WHERE registration_id = v_registration;

    v_error := NULL;

    BEGIN
        PERFORM public.admin_override_certificate(
            v_registration,
            'Ineligible access test'
        );
    EXCEPTION
        WHEN OTHERS THEN
            v_error := SQLERRM;
    END;

    IF v_error IS DISTINCT FROM
        'Registration payment or access is not eligible.'
    THEN
        RAISE EXCEPTION 'OVR-04 failed: %', v_error;
    END IF;

    RAISE NOTICE 'OVR-04 PASSED: ineligible access rejected';

    UPDATE public.session_registrations
    SET zoom_access_released = true
    WHERE registration_id = v_registration;

    -- Ensure rejected attempts created no certificate.

    IF EXISTS (
        SELECT 1
        FROM public.issued_certificates
        WHERE registration_id = v_registration
    ) THEN
        RAISE EXCEPTION 'Rejected override created certificate.';
    END IF;

    -- OVR-05: Valid manual override without actual evidence.

    IF EXISTS (
        SELECT 1
        FROM public.zoom_meeting_completion_evidence
        WHERE session_id = v_session
    ) THEN
        RAISE EXCEPTION 'Unexpected meeting evidence.';
    END IF;

    v_certificate := public.admin_override_certificate(
        v_registration,
        'Local regression test: authorized manual override'
    );

    IF v_certificate IS NULL THEN
        RAISE EXCEPTION 'OVR-05 failed.';
    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.issued_certificates
    WHERE registration_id = v_registration
      AND certificate_id = v_certificate;

    IF v_count <> 1 THEN
        RAISE EXCEPTION 'OVR-05 certificate missing.';
    END IF;

    RAISE NOTICE 'OVR-05 PASSED: authorized override succeeded';

    -- OVR-06: Repeated override must not duplicate certificate.

    v_repeat_certificate :=
        public.admin_override_certificate(
            v_registration,
            'Repeated override test'
        );

    SELECT count(*)
    INTO v_count
    FROM public.issued_certificates
    WHERE registration_id = v_registration;

    IF v_repeat_certificate IS DISTINCT FROM v_certificate
       OR v_count <> 1
    THEN
        RAISE EXCEPTION 'OVR-06 failed.';
    END IF;

    RAISE NOTICE 'OVR-06 PASSED: duplicate certificate prevented';

    -- OVR-07: Verify the override audit record.

SELECT count(*)
INTO v_count
FROM public.admin_activity_logs
WHERE admin_user_id = v_admin
  AND action = 'Overrode certificate threshold'
  AND target = v_registration::TEXT
  AND details ->> 'reason' =
      'Local regression test: authorized manual override'
  AND details ->> 'certificate_id' =
      v_certificate::TEXT
  AND details ->> 'administrator_id' =
      v_admin::TEXT
  AND details ->> 'session_id' =
      v_session::TEXT;

IF v_count <> 1 THEN
    RAISE EXCEPTION 'OVR-07 failed: audit record missing or incorrect.';
END IF;

RAISE NOTICE 'OVR-07 PASSED: override audit record verified';

RAISE NOTICE 'All seven manual override tests passed.';
END;
$$;

ROLLBACK;
