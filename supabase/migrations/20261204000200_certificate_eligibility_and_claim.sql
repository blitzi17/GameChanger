BEGIN;

-- ==================================================
-- Manage E-Certificates
-- Shared authorization, eligibility and claiming.
-- ==================================================

-- 1. Validate active HR administrator.

CREATE FUNCTION public.ecm_is_hr_admin(p_user UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.users u
          ON u.user_id = p.id
        WHERE p.id = p_user
          AND p.role = 'admin'
          AND p.status = 'Active'
          AND u.role = 'HR_ADMIN'
          AND u.account_status = 'Active'
    );
$$;

REVOKE ALL ON FUNCTION
    public.ecm_is_hr_admin(UUID)
FROM PUBLIC, anon, authenticated, service_role;


-- 2. Validate active member.

CREATE FUNCTION public.ecm_is_active_member(p_user UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.users u
          ON u.user_id = p.id
        WHERE p.id = p_user
          AND p.role = 'member'
          AND p.status = 'Active'
          AND u.role = 'MEMBER'
          AND u.account_status = 'Active'
    );
$$;

REVOKE ALL ON FUNCTION
    public.ecm_is_active_member(UUID)
FROM PUBLIC, anon, authenticated, service_role;


-- 3. Shared certificate attendance eligibility.
-- Use actual Zoom meeting duration.
-- Reuse the existing payment eligibility function.

CREATE FUNCTION public.ecm_registration_eligible(
    p_registration UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.session_registrations sr
        JOIN public.training_sessions s
          ON s.session_id = sr.session_id
        JOIN public.zoom_meeting_completion_evidence e
          ON e.session_id = sr.session_id
        JOIN public.attendance_logs l
          ON l.session_id = sr.session_id
         AND l.user_id = sr.user_id
        WHERE sr.registration_id = p_registration
          AND public.ecm_is_active_member(sr.user_id)
          AND s.session_status = 'Completed'
          AND s.scheduled_end IS NOT NULL
          AND s.scheduled_end <= now()
          AND sr.attendance_status = 'ATTENDED'
          AND sr.payment_status IN (
              'FREE', 'PAID', 'WAIVED'
          )
          AND e.zoom_meeting_id = s.zoom_meeting_id::TEXT
          AND NOT EXISTS (
              SELECT 1
              FROM public.zoom_verified_meetings v
              WHERE v.session_id = s.session_id
                AND (
                    v.lifecycle_status IS DISTINCT FROM 'ACTIVE'
                    OR v.zoom_meeting_id
                       IS DISTINCT FROM s.zoom_meeting_id::TEXT
                    OR s.zoom_auto_created IS NOT TRUE
                )
          )
          AND sr.zoom_access_released IS TRUE
          AND public.zoom_attendance_payment_eligible(
              sr.registration_id
          )
          AND e.actual_end <= now()
          AND e.actual_duration_seconds > 0
          AND l.zoom_identity_verified IS TRUE
          AND l.meets_80_percent_threshold IS TRUE
          AND l.zoom_duration_seconds IS NOT NULL
          AND l.zoom_duration_seconds >= 0
          AND l.zoom_duration_seconds
              <= e.actual_duration_seconds
          AND l.zoom_duration_seconds::NUMERIC * 100
              >= e.actual_duration_seconds::NUMERIC * 80
          AND nullif(btrim(l.zoom_user_email), '') IS NOT NULL
    );
$$;

REVOKE ALL ON FUNCTION
    public.ecm_registration_eligible(UUID)
FROM PUBLIC, anon, authenticated, service_role;


-- 4. Retrieve owned released but unclaimed certificates.
-- Do not expose private PDF storage paths.

CREATE FUNCTION public.member_claimable_certificates()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    v_user UUID := auth.uid();
    v_result JSONB;
BEGIN
    IF NOT public.ecm_is_active_member(v_user) THEN
        RAISE EXCEPTION 'Member access required.'
            USING ERRCODE = '42501';
    END IF;

    SELECT coalesce(
        jsonb_agg(
            jsonb_build_object(
                'certificate_id', c.certificate_id,
                'session_id', c.session_id,
                'session_title', c.issued_session_title,
                'accreditation', c.issued_accreditation,
                'issued_at', c.issued_at,
                'released_at', c.released_at
            )
            ORDER BY c.released_at DESC
        ),
        '[]'::JSONB
    )
    INTO v_result
    FROM public.issued_certificates c
    WHERE c.user_id = v_user
      AND c.distribution_status = 'ISSUED'
      AND c.released_at IS NOT NULL
      AND c.claimed_at IS NULL
      AND EXISTS (
          SELECT 1
          FROM public.session_registrations sr
          WHERE sr.registration_id = c.registration_id
            AND sr.user_id = c.user_id
            AND sr.session_id = c.session_id
      )
      AND public.ecm_registration_eligible(c.registration_id);

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION
    public.member_claimable_certificates()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.member_claimable_certificates()
TO authenticated;


-- 5. Claim an owned, successfully released certificate.
-- Row locking prevents concurrent duplicate claims.

CREATE FUNCTION public.member_claim_certificate(
    p_certificate UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    v_user UUID := auth.uid();
    c public.issued_certificates%ROWTYPE;
    v_already_claimed BOOLEAN;
BEGIN
    IF NOT public.ecm_is_active_member(v_user) THEN
        RAISE EXCEPTION 'Member access required.'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
    INTO c
    FROM public.issued_certificates
    WHERE certificate_id = p_certificate
      AND user_id = v_user
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Certificate not available.';
    END IF;

    IF c.distribution_status <> 'ISSUED'
       OR c.released_at IS NULL
       OR NOT EXISTS (
           SELECT 1
           FROM public.session_registrations sr
           WHERE sr.registration_id = c.registration_id
             AND sr.user_id = c.user_id
             AND sr.session_id = c.session_id
       )
       OR NOT public.ecm_registration_eligible(
           c.registration_id
       )
    THEN
        RAISE EXCEPTION
            'Certificate locked. Complete required session criteria first.';
    END IF;

    v_already_claimed := c.claimed_at IS NOT NULL;

    IF NOT v_already_claimed THEN
        UPDATE public.issued_certificates
        SET claimed_at = clock_timestamp()
        WHERE certificate_id = c.certificate_id
          AND user_id = v_user
        RETURNING * INTO c;
    END IF;

    RETURN jsonb_build_object(
        'certificate_id', c.certificate_id,
        'session_id', c.session_id,
        'session_title', c.issued_session_title,
        'member_name', c.issued_member_name,
        'accreditation', c.issued_accreditation,
        'issued_at', c.issued_at,
        'claimed_at', c.claimed_at,
        'verification_code', c.unique_verification_code,
        'verified', true,
        'already_claimed', v_already_claimed
    );
END;
$$;

REVOKE ALL ON FUNCTION
    public.member_claim_certificate(UUID)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.member_claim_certificate(UUID)
TO authenticated;

COMMIT;