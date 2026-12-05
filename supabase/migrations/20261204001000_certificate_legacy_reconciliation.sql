BEGIN;

-- Only never-released, never-delivered legacy placeholders may be reused.
CREATE FUNCTION public.ecm_legacy_pending_reconcilable(
    p_certificate UUID, p_registration UUID
) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
    SELECT EXISTS (
        SELECT 1 FROM public.issued_certificates c
        JOIN public.session_registrations r
          ON r.registration_id = c.registration_id
         AND r.user_id = c.user_id AND r.session_id = c.session_id
        WHERE c.certificate_id = p_certificate
          AND r.registration_id = p_registration
          AND c.distribution_status = 'PENDING'
          AND c.released_at IS NULL AND c.claimed_at IS NULL
          AND c.email_sent_at IS NULL AND c.download_count = 0
          AND c.issued_member_name IS NULL
          AND c.issued_session_title IS NULL
          AND c.issued_speaker_name IS NULL
          AND c.issued_accreditation IS NULL
          AND c.session_completed_at IS NULL
          AND c.unique_verification_code ~ '^GC-[0-9A-F]{10}$'
          AND c.pdf_storage_path = format('certificates/%s/%s.pdf', c.session_id, c.user_id)
          AND NOT EXISTS (
              SELECT 1 FROM storage.objects o
              WHERE o.name IN (
                  c.pdf_storage_path,
                  regexp_replace(c.pdf_storage_path, '^certificates/', ''),
                  format('%s/%s.pdf', c.session_id, c.certificate_id)
              )
          )
    );
$function$;
REVOKE ALL ON FUNCTION public.ecm_legacy_pending_reconcilable(UUID, UUID)
FROM PUBLIC, anon, authenticated, service_role;


-- ============================================================
-- UC-ECM-02: Review attendance and certificate release readiness.
-- ============================================================

CREATE OR REPLACE FUNCTION public.admin_certificate_release_report(
    p_session UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    s public.training_sessions%ROWTYPE;
    v_attendees JSONB;
    v_has_attendance BOOLEAN;
    v_has_template BOOLEAN;
    v_qualified INTEGER;
    v_available INTEGER;
BEGIN
    IF NOT public.ecm_is_hr_admin(auth.uid()) THEN
        RAISE EXCEPTION 'Administrator access required.'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
    INTO s
    FROM public.training_sessions
    WHERE session_id = p_session;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Session not found.';
    END IF;

    IF s.session_status <> 'Completed'
       OR s.scheduled_end > now()
    THEN
        RAISE EXCEPTION 'Session is not completed.';
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.certificate_templates
        WHERE session_id = p_session
    )
    INTO v_has_template;

    SELECT EXISTS (
        SELECT 1
        FROM public.attendance_logs
        WHERE session_id = p_session
    )
    INTO v_has_attendance;

    WITH attendees AS (
        SELECT
            sr.registration_id,
            sr.user_id,
            coalesce(
                nullif(btrim(p.full_name), ''),
                btrim(concat_ws(' ', u.first_name, u.last_name))
            ) AS member_name,
            sr.attendance_status::TEXT AS attendance_status,
            sr.payment_status::TEXT AS payment_status,
            (
                SELECT max(l.attendance_percentage)
                FROM public.attendance_logs l
                WHERE l.session_id = sr.session_id
                  AND l.user_id = sr.user_id
                  AND l.zoom_identity_verified IS TRUE
            ) AS attendance_percentage,
            public.ecm_registration_eligible(
                sr.registration_id
            ) AS qualified,
            c.certificate_id,
            c.distribution_status::TEXT AS certificate_status,
            c.released_at,
            c.claimed_at,
            public.ecm_legacy_pending_reconcilable(c.certificate_id, sr.registration_id) AS legacy_reconcilable
        FROM public.session_registrations sr
        JOIN public.users u
            ON u.user_id = sr.user_id
        LEFT JOIN public.profiles p
            ON p.id = sr.user_id
        LEFT JOIN public.issued_certificates c
            ON c.user_id = sr.user_id
           AND c.session_id = sr.session_id
        WHERE sr.session_id = p_session
    )
    SELECT
        coalesce(
            jsonb_agg(
                to_jsonb(a) ||
                jsonb_build_object(
                    'selectable',
                    a.qualified
                    AND (a.certificate_id IS NULL OR a.legacy_reconcilable)
                )
                ORDER BY a.member_name, a.registration_id
            ),
            '[]'::JSONB
        ),
        count(*) FILTER (WHERE a.qualified),
        count(*) FILTER (
            WHERE a.qualified
              AND (a.certificate_id IS NULL OR a.legacy_reconcilable)
        )
    INTO
        v_attendees,
        v_qualified,
        v_available
    FROM attendees a;

    RETURN jsonb_build_object(
        'session_id', s.session_id,
        'session_title', s.title,
        'session_status', s.session_status,
        'has_template', v_has_template,
        'has_attendance', v_has_attendance,
        'qualified_count', v_qualified,
        'available_count', v_available,
        'attendees', v_attendees
    );
END;
$function$;

-- ============================================================
-- Prepare selected attendees without creating issuance records.
-- Only the trusted backend may call this function.
-- ============================================================

CREATE OR REPLACE FUNCTION public.ecm_prepare_certificate_release(
    p_admin UUID,
    p_session UUID,
    p_registrations UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    s public.training_sessions%ROWTYPE;
    t public.certificate_templates%ROWTYPE;
    v_completed_at TIMESTAMPTZ;
    v_members JSONB;
    v_count INTEGER;
BEGIN
    IF NOT public.ecm_is_hr_admin(p_admin) THEN
        RAISE EXCEPTION 'Administrator access required.'
            USING ERRCODE = '42501';
    END IF;

    IF coalesce(cardinality(p_registrations), 0) = 0 THEN
        RAISE EXCEPTION 'Select qualified attendees.';
    END IF;

    IF array_position(p_registrations, NULL::UUID)
       IS NOT NULL
    THEN
        RAISE EXCEPTION 'Invalid attendee selection.';
    END IF;

    IF (
        SELECT count(DISTINCT x)
        FROM unnest(p_registrations) x
    ) <> cardinality(p_registrations)
    THEN
        RAISE EXCEPTION 'Duplicate attendee selection.';
    END IF;

    SELECT *
    INTO s
    FROM public.training_sessions
    WHERE session_id = p_session;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Session not found.';
    END IF;

    IF s.session_status <> 'Completed'
       OR s.scheduled_end > now()
    THEN
        RAISE EXCEPTION 'Session is not completed.';
    END IF;

    SELECT *
    INTO t
    FROM public.certificate_templates
    WHERE session_id = p_session;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Certificate template unavailable. Upload a template first.';
    END IF;

    SELECT e.actual_end
    INTO v_completed_at
    FROM public.zoom_meeting_completion_evidence e
    WHERE e.session_id = p_session
      AND e.zoom_meeting_id = s.zoom_meeting_id::TEXT;

    IF v_completed_at IS NULL
       OR v_completed_at > now()
    THEN
        RAISE EXCEPTION
            'Actual session completion evidence is required.';
    END IF;

    SELECT
        count(*),
        coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'registration_id', sr.registration_id,
                    'user_id', sr.user_id,
                    'legacy_certificate_id', c.certificate_id,
                    'legacy_snapshot', CASE WHEN c.certificate_id IS NOT NULL THEN md5(to_jsonb(c)::TEXT) END,
                    'member_name', coalesce(
                        nullif(btrim(p.full_name), ''),
                        btrim(concat_ws(
                            ' ',
                            u.first_name,
                            u.last_name
                        ))
                    )
                )
                ORDER BY sr.registration_id
            ),
            '[]'::JSONB
        )
    INTO v_count, v_members
    FROM public.session_registrations sr
    JOIN public.users u
        ON u.user_id = sr.user_id
    LEFT JOIN public.profiles p
        ON p.id = sr.user_id
    LEFT JOIN public.issued_certificates c
        ON c.user_id = sr.user_id AND c.session_id = sr.session_id
    WHERE sr.session_id = p_session
      AND sr.registration_id = ANY(p_registrations)
      AND public.ecm_registration_eligible(
          sr.registration_id
      )
      AND (c.certificate_id IS NULL OR
           public.ecm_legacy_pending_reconcilable(c.certificate_id, sr.registration_id));

    IF v_count <> cardinality(p_registrations) THEN
        RAISE EXCEPTION
            'Selected attendees are not all eligible for a new certificate. Refresh the attendance report.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(v_members) m
        WHERE nullif(
            btrim(m ->> 'member_name'), ''
        ) IS NULL
    ) THEN
        RAISE EXCEPTION 'Member name is unavailable.';
    END IF;

    RETURN jsonb_build_object(
        'session_id', p_session,
        'template_storage_path', t.template_storage_path,
        'session_title', t.session_title,
        'speaker_name', t.speaker_name,
        'accreditation', s.accreditation_body,
        'session_completed_at', v_completed_at,
        'members', v_members
    );
END;
$function$;

-- ============================================================
-- Finalize the entire batch in a single transaction.
-- The backend must generate and upload every PDF first.
-- ============================================================

CREATE OR REPLACE FUNCTION public.ecm_finalize_certificate_release(
    p_admin UUID,
    p_session UUID,
    p_prepared JSONB,
    p_documents JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_registrations UUID[];
    v_current JSONB;
    v_document JSONB;
    v_member JSONB;
    v_certificate UUID;
    v_registration UUID;
    v_user UUID;
    v_code TEXT;
    v_path TEXT;
    v_issued_at TIMESTAMPTZ;
    v_count INTEGER := 0;
    v_results JSONB := '[]'::JSONB;
BEGIN
    IF NOT public.ecm_is_hr_admin(p_admin) THEN
        RAISE EXCEPTION 'Administrator access required.'
            USING ERRCODE = '42501';
    END IF;

    IF jsonb_typeof(p_prepared)
       IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_documents)
       IS DISTINCT FROM 'array'
    THEN
        RAISE EXCEPTION 'Invalid certificate batch.';
    END IF;

    IF jsonb_array_length(p_documents) = 0 THEN
        RAISE EXCEPTION 'Certificate batch is empty.';
    END IF;

    -- Match the locking order used by template replacement
    -- and the existing certificate generation functions.

    PERFORM 1
    FROM public.training_sessions
    WHERE session_id = p_session
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Session not found.';
    END IF;

    PERFORM 1
    FROM public.certificate_templates
    WHERE session_id = p_session
    FOR UPDATE;

    SELECT array_agg(
        (d ->> 'registration_id')::UUID
        ORDER BY (d ->> 'registration_id')::UUID
    )
    INTO v_registrations
    FROM jsonb_array_elements(p_documents) d;

    -- Serialize selected registration changes.

    PERFORM 1
    FROM public.session_registrations
    WHERE session_id = p_session
      AND registration_id = ANY(v_registrations)
    ORDER BY registration_id
    FOR UPDATE;

    -- Lock any existing selected certificate records before revalidation.
    PERFORM 1 FROM public.issued_certificates c
    JOIN public.session_registrations r
      ON r.user_id = c.user_id AND r.session_id = c.session_id
    WHERE r.session_id = p_session AND r.registration_id = ANY(v_registrations)
    ORDER BY c.certificate_id FOR UPDATE OF c;

    -- Revalidate eligibility and compare the current template,
    -- attendee information and completion timestamp with the
    -- information used to generate the PDFs.

    v_current := public.ecm_prepare_certificate_release(
        p_admin,
        p_session,
        v_registrations
    );

    IF v_current IS DISTINCT FROM p_prepared THEN
        RAISE EXCEPTION
            'Certificate release information changed. Review and retry.';
    END IF;

    -- Validate all document references before inserting
    -- any issuance records.

    FOR v_document IN
        SELECT value
        FROM jsonb_array_elements(p_documents)
    LOOP
        v_certificate :=
            (v_document ->> 'certificate_id')::UUID;

        v_registration :=
            (v_document ->> 'registration_id')::UUID;

        v_code :=
            v_document ->> 'verification_code';

        v_path :=
            v_document ->> 'storage_path';

        IF v_certificate IS NULL
           OR v_registration IS NULL
           OR v_code IS NULL
           OR v_code !~ '^GC-[0-9A-F]{32}$'
        THEN
            RAISE EXCEPTION
                'Invalid certificate document identity.';
        END IF;

        SELECT value INTO v_member
        FROM jsonb_array_elements(v_current -> 'members')
        WHERE (value ->> 'registration_id')::UUID = v_registration;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Certificate member information unavailable.';
        END IF;

        -- An independent random code determines the attempt-specific PDF path.
        -- Normal issuance still uses the same UUID for identity and code.
        IF v_certificate IS DISTINCT FROM coalesce(
            (v_member ->> 'legacy_certificate_id')::UUID,
            substring(v_code FROM 4)::UUID
        ) THEN
            RAISE EXCEPTION 'Invalid certificate document identity.';
        END IF;

        IF v_path IS DISTINCT FROM
            format(
                '%s/%s.pdf',
                p_session,
                substring(v_code FROM 4)::UUID
            )
        THEN
            RAISE EXCEPTION
                'Invalid issued certificate storage path.';
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM storage.objects o
            WHERE o.bucket_id = 'certificates'
              AND o.name = v_path
              AND o.metadata ->> 'mimetype'
                  = 'application/pdf'
              AND coalesce(
                  (o.metadata ->> 'size')::BIGINT, 0
              ) > 0
        ) THEN
            RAISE EXCEPTION
                'Issued certificate PDF is missing from Storage.';
        END IF;
    END LOOP;

    IF (SELECT count(DISTINCT d ->> 'storage_path') FROM jsonb_array_elements(p_documents) d)
       <> jsonb_array_length(p_documents)
       OR (SELECT count(DISTINCT d ->> 'certificate_id') FROM jsonb_array_elements(p_documents) d)
       <> jsonb_array_length(p_documents) THEN
        RAISE EXCEPTION 'Duplicate certificate document identity.';
    END IF;

    v_issued_at := clock_timestamp();

    -- Any error in this loop aborts the entire transaction.

    FOR v_document IN
        SELECT value
        FROM jsonb_array_elements(p_documents)
    LOOP
        v_certificate :=
            (v_document ->> 'certificate_id')::UUID;

        v_registration :=
            (v_document ->> 'registration_id')::UUID;

        v_code :=
            v_document ->> 'verification_code';

        v_path :=
            v_document ->> 'storage_path';

        SELECT value
        INTO v_member
        FROM jsonb_array_elements(
            v_current -> 'members'
        )
        WHERE (value ->> 'registration_id')::UUID
              = v_registration;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Certificate member information unavailable.';
        END IF;

        v_user := (v_member ->> 'user_id')::UUID;

        IF v_member ->> 'legacy_certificate_id' IS NOT NULL THEN
            UPDATE public.issued_certificates c
            SET unique_verification_code = v_code,
                pdf_storage_path = v_path,
                distribution_status = 'ISSUED',
                issued_at = v_issued_at,
                released_at = v_issued_at,
                issued_member_name = v_member ->> 'member_name',
                issued_session_title = v_current ->> 'session_title',
                issued_speaker_name = v_current ->> 'speaker_name',
                issued_accreditation = v_current ->> 'accreditation',
                session_completed_at = (v_current ->> 'session_completed_at')::TIMESTAMPTZ
            WHERE c.certificate_id = v_certificate
              AND c.registration_id = v_registration
              AND c.user_id = v_user AND c.session_id = p_session
              AND md5(to_jsonb(c)::TEXT) = v_member ->> 'legacy_snapshot'
              AND public.ecm_legacy_pending_reconcilable(c.certificate_id, v_registration);
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Legacy certificate changed. Review and retry.';
            END IF;
        ELSE
        INSERT INTO public.issued_certificates (
            certificate_id,
            unique_verification_code,
            user_id,
            session_id,
            registration_id,
            pdf_storage_path,
            distribution_status,
            issued_at,
            released_at,
            claimed_at,
            issued_member_name,
            issued_session_title,
            issued_speaker_name,
            issued_accreditation,
            session_completed_at
        )
        VALUES (
            v_certificate,
            v_code,
            v_user,
            p_session,
            v_registration,
            v_path,
            'ISSUED',
            v_issued_at,
            v_issued_at,
            NULL,
            v_member ->> 'member_name',
            v_current ->> 'session_title',
            v_current ->> 'speaker_name',
            v_current ->> 'accreditation',
            (
                v_current ->> 'session_completed_at'
            )::TIMESTAMPTZ
        );

        END IF;

        v_results := v_results ||
            jsonb_build_array(
                jsonb_build_object(
                    'certificate_id', v_certificate,
                    'registration_id', v_registration,
                    'verification_code', v_code
                )
            );

        v_count := v_count + 1;
    END LOOP;

    UPDATE public.member_profiles mp
    SET certs_issued_count = (
        SELECT count(*)
        FROM public.issued_certificates c
        WHERE c.user_id = mp.user_id
          AND c.distribution_status <> 'FAILED'
    )
    WHERE mp.user_id IN (
        SELECT (m ->> 'user_id')::UUID
        FROM jsonb_array_elements(
            v_current -> 'members'
        ) m
    );

    RETURN jsonb_build_object(
        'success', true,
        'session_id', p_session,
        'released_count', v_count,
        'released_at', v_issued_at,
        'certificates', v_results
    );
END;
$function$;

-- ============================================================
-- Explicit access permissions.
-- ============================================================

REVOKE ALL ON FUNCTION
    public.admin_certificate_release_report(UUID)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.admin_certificate_release_report(UUID)
TO authenticated;

REVOKE ALL ON FUNCTION
    public.ecm_prepare_certificate_release(UUID, UUID, UUID[])
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.ecm_prepare_certificate_release(UUID, UUID, UUID[])
TO service_role;

REVOKE ALL ON FUNCTION
    public.ecm_finalize_certificate_release(
        UUID, UUID, JSONB, JSONB
    )
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.ecm_finalize_certificate_release(
        UUID, UUID, JSONB, JSONB
    )
TO service_role;

-- Keep existing authorization intact; change only the canonical object identity
-- from certificate UUID to the UUID encoded in the secure verification code.
DO $migration$
DECLARE
    v_def TEXT;
    v_old TEXT := $old$v_cert.certificate_id::TEXT || '.pdf'$old$;
    v_new TEXT := $new$(substring(v_cert.unique_verification_code FROM 4)::UUID)::TEXT || '.pdf'$new$;
BEGIN
    SELECT pg_get_functiondef('public.ecm_authorize_certificate_download(uuid,uuid)'::regprocedure) INTO v_def;
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
        RAISE EXCEPTION 'Unexpected download authorization definition.';
    END IF;
    -- Fail closed for legacy/invalid verification codes before the UUID cast.
    IF position('IF v_cert.pdf_storage_path IS DISTINCT FROM' IN v_def) = 0 THEN
        RAISE EXCEPTION 'Unexpected download path validation.';
    END IF;
    v_def := replace(v_def, 'IF v_cert.pdf_storage_path IS DISTINCT FROM',
        $guard$IF v_cert.unique_verification_code !~ '^GC-[0-9A-F]{32}$' THEN
        RAISE EXCEPTION 'Certificate PDF is unavailable.';
    END IF;

    IF v_cert.pdf_storage_path IS DISTINCT FROM$guard$);
    EXECUTE replace(v_def, v_old, v_new);
END;
$migration$;

COMMIT;