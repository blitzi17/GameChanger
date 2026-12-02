
-- GameChanger / Actual Zoom meeting duration
-- REVIEW CANDIDATE
-- LOCAL TESTING ONLY. NOT APPROVED FOR PRODUCTION.

BEGIN;

-- 1. Store verified actual meeting completion evidence.
-- Scheduled session information remains unchanged.

CREATE TABLE public.zoom_meeting_completion_evidence (
    session_id UUID PRIMARY KEY
        REFERENCES public.training_sessions(session_id)
        ON DELETE RESTRICT,

    zoom_meeting_id TEXT NOT NULL,

    zoom_meeting_uuid TEXT NOT NULL UNIQUE,

    actual_start TIMESTAMPTZ NOT NULL,

    actual_end TIMESTAMPTZ NOT NULL,

    actual_duration_seconds INTEGER NOT NULL,

    retrieved_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT chk_completion_meeting_id
        CHECK (zoom_meeting_id ~ '^[0-9]+$'),

    CONSTRAINT chk_completion_meeting_uuid
        CHECK (
            length(btrim(zoom_meeting_uuid)) > 0
            AND zoom_meeting_uuid = btrim(zoom_meeting_uuid)
        ),

    CONSTRAINT chk_completion_timestamps
        CHECK (
            isfinite(actual_start)
            AND isfinite(actual_end)
            AND actual_end > actual_start
        ),

    CONSTRAINT chk_completion_duration
        CHECK (
            actual_duration_seconds > 0
            AND actual_duration_seconds =
                extract(epoch FROM actual_end - actual_start)
        )
);

-- 2. Protect completion evidence from direct client access.

ALTER TABLE public.zoom_meeting_completion_evidence
ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES
ON TABLE public.zoom_meeting_completion_evidence
FROM PUBLIC, anon, authenticated, service_role;


-- 3. Import actual meeting evidence and attendance atomically.

CREATE FUNCTION public.zoom_import_actual_attendance(
    p_admin_id UUID,
    p_session UUID,
    p_expected_meeting_id TEXT,
    p_meeting_evidence JSONB,
    p_rows JSONB
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    s public.training_sessions%ROWTYPE;
    v_start TIMESTAMPTZ;
    v_end TIMESTAMPTZ;
    v_uuid TEXT;
    v_seconds INTEGER;
    v_row JSONB;
    v_count INTEGER;
BEGIN
    -- Require an active administrator.
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.users u ON u.user_id = p.id
        WHERE p.id = p_admin_id
          AND p.role = 'admin'
          AND p.status = 'Active'
          AND u.role = 'HR_ADMIN'
          AND u.account_status = 'Active'
    ) THEN
        RAISE EXCEPTION 'Administrator access required.';
    END IF;

    SELECT *
    INTO s
    FROM public.training_sessions
    WHERE session_id = p_session
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Session not found.';
    END IF;

    IF p_expected_meeting_id IS NULL
       OR p_expected_meeting_id !~ '^[0-9]+$'
       OR s.zoom_meeting_id::TEXT
          IS DISTINCT FROM p_expected_meeting_id
    THEN
        RAISE EXCEPTION 'Meeting identity mismatch.';
    END IF;

    IF s.session_status NOT IN (
        'Upcoming', 'Live', 'Completed'
    )
       OR s.scheduled_end IS NULL
       OR s.scheduled_end > now()
    THEN
        RAISE EXCEPTION 'Session is not ready for attendance import.';
    END IF;

    -- Never replace historical attendance or certificates.
    IF EXISTS (
        SELECT 1
        FROM public.attendance_logs
        WHERE session_id = p_session
    ) OR EXISTS (
        SELECT 1
        FROM public.issued_certificates
        WHERE session_id = p_session
    ) OR EXISTS (
        SELECT 1
        FROM public.zoom_meeting_completion_evidence
        WHERE session_id = p_session
    ) THEN
        RAISE EXCEPTION 'Existing session evidence is protected.';
    END IF;

    -- Validate actual meeting evidence.
    IF jsonb_typeof(p_meeting_evidence)
       IS DISTINCT FROM 'object'
    THEN
        RAISE EXCEPTION 'Invalid meeting evidence.';
    END IF;

    IF (p_meeting_evidence ->> 'zoom_meeting_id')
       IS DISTINCT FROM p_expected_meeting_id
    THEN
        RAISE EXCEPTION 'Meeting evidence identity mismatch.';
    END IF;

    IF jsonb_typeof(
        p_meeting_evidence -> 'zoom_meeting_uuid'
    ) IS DISTINCT FROM 'string'
    THEN
        RAISE EXCEPTION 'Invalid meeting UUID.';
    END IF;

    v_uuid := p_meeting_evidence ->> 'zoom_meeting_uuid';

    IF nullif(btrim(v_uuid), '') IS NULL
       OR v_uuid <> btrim(v_uuid)
    THEN
        RAISE EXCEPTION 'Invalid meeting UUID.';
    END IF;

    IF jsonb_typeof(
        p_meeting_evidence -> 'actual_duration_seconds'
    ) IS DISTINCT FROM 'number'
       OR (p_meeting_evidence ->> 'actual_duration_seconds')
          !~ '^[0-9]+$'
    THEN
        RAISE EXCEPTION 'Invalid actual meeting duration.';
    END IF;

    v_start :=
        (p_meeting_evidence ->> 'actual_start')::TIMESTAMPTZ;

    v_end :=
        (p_meeting_evidence ->> 'actual_end')::TIMESTAMPTZ;

    v_seconds :=
        (p_meeting_evidence ->> 'actual_duration_seconds')::INTEGER;

    IF v_start IS NULL
       OR v_end IS NULL
       OR NOT isfinite(v_start)
       OR NOT isfinite(v_end)
       OR v_end <= v_start
       OR v_end > now()
       OR v_seconds <= 0
       OR v_seconds <>
          extract(epoch FROM v_end - v_start)
    THEN
        RAISE EXCEPTION 'Invalid meeting completion timestamps.';
    END IF;

    -- Validate participant evidence before importing.
    IF jsonb_typeof(p_rows)
       IS DISTINCT FROM 'array'
    THEN
        RAISE EXCEPTION 'Invalid attendance report.';
    END IF;

    IF jsonb_array_length(p_rows) = 0 THEN
        RAISE EXCEPTION 'Empty attendance report.';
    END IF;

    FOR v_row IN
        SELECT value
        FROM jsonb_array_elements(p_rows)
    LOOP
        IF jsonb_typeof(v_row)
           IS DISTINCT FROM 'object'
           OR (v_row ->> 'join') IS NULL
           OR (v_row ->> 'leave') IS NULL
           OR jsonb_typeof(v_row -> 'seconds')
              IS DISTINCT FROM 'number'
           OR (v_row ->> 'seconds') !~ '^[0-9]+$'
        THEN
            RAISE EXCEPTION 'Invalid participant evidence.';
        END IF;

        IF (v_row ->> 'join')::TIMESTAMPTZ < v_start
           OR (v_row ->> 'leave')::TIMESTAMPTZ > v_end
           OR (v_row ->> 'seconds')::INTEGER > v_seconds
        THEN
            RAISE EXCEPTION 'Attendance exceeds meeting boundaries.';
        END IF;
    END LOOP;

    -- Store the denominator before inserting attendance logs.
    INSERT INTO public.zoom_meeting_completion_evidence (
        session_id,
        zoom_meeting_id,
        zoom_meeting_uuid,
        actual_start,
        actual_end,
        actual_duration_seconds
    )
    VALUES (
        p_session,
        p_expected_meeting_id,
        v_uuid,
        v_start,
        v_end,
        v_seconds
    );

    -- Reuse the existing verified importer.
    -- Preserves email matching, account checks and payment rules.
    v_count := public.zoom_import_verified_attendance(
        p_admin_id,
        p_session,
        p_expected_meeting_id,
        p_rows
    );

    IF v_count IS DISTINCT FROM jsonb_array_length(p_rows) THEN
        RAISE EXCEPTION 'Attendance import count mismatch.';
    END IF;

    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION
public.zoom_import_actual_attendance(uuid,uuid,text,jsonb,jsonb)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.zoom_import_actual_attendance(uuid,uuid,text,jsonb,jsonb)
TO service_role;

-- Disable direct access to the previous import path.
-- The trusted function above can still call it internally.

REVOKE ALL ON FUNCTION
public.zoom_import_verified_attendance(uuid,uuid,text,jsonb)
FROM PUBLIC, anon, authenticated, service_role;


-- 4. Calculate new attendance using actual meeting duration.

CREATE OR REPLACE FUNCTION
public.evaluate_zoom_attendance_threshold()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    target_seconds NUMERIC;
    attended_seconds NUMERIC;
BEGIN
    SELECT e.actual_duration_seconds
    INTO target_seconds
    FROM public.zoom_meeting_completion_evidence e
    WHERE e.session_id = NEW.session_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Actual meeting completion evidence is required.';
    END IF;

    IF target_seconds IS NULL
       OR target_seconds <= 0
    THEN
        RAISE EXCEPTION 'Invalid actual meeting duration.';
    END IF;

    IF NEW.zoom_duration_seconds IS NULL
       OR NEW.zoom_duration_seconds < 0
       OR NEW.zoom_duration_seconds > target_seconds
    THEN
        RAISE EXCEPTION 'Invalid verified attendance duration.';
    END IF;

    attended_seconds := NEW.zoom_duration_seconds;

    NEW.duration_minutes :=
        floor(attended_seconds / 60)::INTEGER;

    NEW.attendance_percentage := LEAST(
        100,
        ROUND(
            attended_seconds * 100 / target_seconds,
            2
        )
    );

    NEW.meets_80_percent_threshold :=
        attended_seconds * 100 >= target_seconds * 80;

    RETURN NEW;
END;
$$;

-- 5. Require actual meeting evidence for attendance synchronization.

CREATE OR REPLACE FUNCTION public.admin_sync_attendance(p_session uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
    s public.training_sessions%ROWTYPE;
    v_logs INTEGER;
    v_updated INTEGER;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.users u
          ON u.user_id = p.id
        WHERE p.id = auth.uid()
          AND p.role = 'admin'
          AND p.status = 'Active'
          AND u.role = 'HR_ADMIN'
          AND u.account_status = 'Active'
    ) THEN
        RAISE EXCEPTION 'Administrator access required.';
    END IF;

    SELECT *
    INTO s
    FROM public.training_sessions
    WHERE session_id = p_session
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Session not found.';
    END IF;

    IF s.session_status NOT IN (
        'Upcoming', 'Live', 'Completed'
    )
       OR s.scheduled_end IS NULL
       OR s.scheduled_end > now()
    THEN
        RAISE EXCEPTION
            'Session is not ready for attendance synchronization.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.zoom_verified_meetings v
        WHERE v.session_id = p_session
          AND (
              v.lifecycle_status <> 'ACTIVE'
              OR v.zoom_meeting_id
                 IS DISTINCT FROM s.zoom_meeting_id::TEXT
              OR s.zoom_auto_created IS NOT TRUE
          )
    ) THEN
        RAISE EXCEPTION 'Meeting requires review.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.zoom_meeting_completion_evidence e
        WHERE e.session_id = p_session
          AND e.zoom_meeting_id = s.zoom_meeting_id::TEXT
    ) THEN
        RAISE EXCEPTION
            'Actual meeting completion evidence is required.';
    END IF;

    SELECT count(*)
    INTO v_logs
    FROM public.attendance_logs
    WHERE session_id = p_session;

    IF v_logs = 0 THEN
        RETURN jsonb_build_object(
            'no_logs', true
        );
    END IF;

    UPDATE public.session_registrations r
    SET attendance_status = (
        CASE
            WHEN EXISTS (
                SELECT 1
                FROM public.attendance_logs l
                WHERE l.session_id = p_session
                  AND l.user_id = r.user_id
                  AND l.zoom_duration_seconds IS NOT NULL
                  AND l.zoom_identity_verified IS TRUE
                  AND l.meets_80_percent_threshold
            )
            THEN 'ATTENDED'
            ELSE 'INCOMPLETE'
        END
    )::public.attendance_status_enum

    WHERE r.session_id = p_session

      AND r.attendance_status = 'REGISTERED'

      AND r.payment_status IN (
          'FREE', 'PAID', 'WAIVED'
      )

      AND r.zoom_access_released IS TRUE
      AND public.zoom_attendance_payment_eligible(r.registration_id)

      AND EXISTS (
          SELECT 1
          FROM public.users u
          WHERE u.user_id = r.user_id
            AND u.role = 'MEMBER'
            AND u.account_status = 'Active'
      )

      AND EXISTS (
          SELECT 1
          FROM public.attendance_logs l
          WHERE l.session_id = p_session
            AND l.user_id = r.user_id
            AND l.zoom_duration_seconds IS NOT NULL
                  AND l.zoom_identity_verified IS TRUE
            AND nullif(
                btrim(l.zoom_user_email), ''
            ) IS NOT NULL
      )

      AND NOT EXISTS (
          SELECT 1
          FROM public.issued_certificates c
          WHERE c.registration_id =
              r.registration_id
      );

    GET DIAGNOSTICS v_updated = ROW_COUNT;

    IF s.session_status IN ('Upcoming', 'Live') THEN
        UPDATE public.training_sessions
        SET session_status = 'Completed'
        WHERE session_id = p_session;
    END IF;

    RETURN jsonb_build_object(
        'no_logs', false,

        'attendees', (
            SELECT count(*)
            FROM public.attendance_logs
            WHERE session_id = p_session
        ),

        'qualified', (
            SELECT count(*)
            FROM public.session_registrations
            WHERE session_id = p_session
              AND attendance_status = 'ATTENDED'
        ),

        'below', (
            SELECT count(*)
            FROM public.session_registrations
            WHERE session_id = p_session
              AND attendance_status IN (
                  'INCOMPLETE', 'ABSENT'
              )
        ),

        'unmatched', (
            SELECT count(*)
            FROM public.attendance_logs
            WHERE session_id = p_session
              AND user_id IS NULL
        ),

        'pending_review', (
            SELECT count(*)
            FROM public.session_registrations
            WHERE session_id = p_session
              AND attendance_status = 'REGISTERED'
        ),

        'updated', v_updated,

        'needs_certs', (
            SELECT count(*)
            FROM public.session_registrations r
            WHERE r.session_id = p_session
              AND r.attendance_status = 'ATTENDED'
              AND NOT EXISTS (
                  SELECT 1
                  FROM public.issued_certificates c
                  WHERE c.registration_id =
                      r.registration_id
              )
        )
    );
END;
$$;

-- 6. Require actual meeting evidence for certificate generation.

CREATE OR REPLACE FUNCTION public.admin_generate_certificates(p_session uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
    s public.training_sessions%ROWTYPE;
    r RECORD;
    n INTEGER := 0;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.users u
          ON u.user_id = p.id
        WHERE p.id = auth.uid()
          AND p.role = 'admin'
          AND p.status = 'Active'
          AND u.role = 'HR_ADMIN'
          AND u.account_status = 'Active'
    ) THEN
        RAISE EXCEPTION 'Administrator access required.';
    END IF;

    SELECT *
    INTO s
    FROM public.training_sessions
    WHERE session_id = p_session
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Session not found.';
    END IF;

    IF s.session_status <> 'Completed'
       OR s.scheduled_end IS NULL
       OR s.scheduled_end > now()
    THEN
        RAISE EXCEPTION
            'Session is not ready for certificate generation.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.zoom_verified_meetings v
        WHERE v.session_id = p_session
          AND (
              v.lifecycle_status <> 'ACTIVE'
              OR v.zoom_meeting_id
                 IS DISTINCT FROM s.zoom_meeting_id::TEXT
              OR s.zoom_auto_created IS NOT TRUE
          )
    ) THEN
        RAISE EXCEPTION 'Meeting requires review.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.zoom_meeting_completion_evidence e
        WHERE e.session_id = p_session
          AND e.zoom_meeting_id = s.zoom_meeting_id::TEXT
    ) THEN
        RAISE EXCEPTION
            'Actual meeting completion evidence is required.';
    END IF;

    FOR r IN
        SELECT sr.registration_id
        FROM public.session_registrations sr
        JOIN public.users u
          ON u.user_id = sr.user_id
        WHERE sr.session_id = p_session

          AND sr.attendance_status = 'ATTENDED'

          AND sr.payment_status IN (
              'FREE', 'PAID', 'WAIVED'
          )

          AND sr.zoom_access_released IS TRUE
          AND public.zoom_attendance_payment_eligible(sr.registration_id)

          AND u.role = 'MEMBER'

          AND u.account_status = 'Active'

          AND EXISTS (
              SELECT 1
              FROM public.attendance_logs l
              WHERE l.session_id = p_session
                AND l.user_id = sr.user_id
                AND l.zoom_identity_verified IS TRUE
                AND l.zoom_duration_seconds IS NOT NULL
                AND l.meets_80_percent_threshold IS TRUE
                AND l.zoom_duration_seconds::NUMERIC * 100
                    >= (
                    SELECT e.actual_duration_seconds::NUMERIC
                    FROM public.zoom_meeting_completion_evidence e
                    WHERE e.session_id = p_session
                      AND e.zoom_meeting_id = s.zoom_meeting_id::TEXT
                ) * 80
                AND nullif(
                    btrim(l.zoom_user_email), ''
                ) IS NOT NULL
          )

          AND NOT EXISTS (
              SELECT 1
              FROM public.issued_certificates c
              WHERE c.registration_id =
                    sr.registration_id
          )

        FOR UPDATE OF sr
    LOOP
        PERFORM public.gc_issue_certificate(
            r.registration_id
        );

        n := n + 1;
    END LOOP;

    RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION
public.admin_sync_attendance(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.admin_sync_attendance(uuid)
TO authenticated;

REVOKE ALL ON FUNCTION
public.admin_generate_certificates(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.admin_generate_certificates(uuid)
TO authenticated;

COMMIT;
