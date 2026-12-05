BEGIN;

-- UC-ECM-04: retrieve a member's own claimed certificate.

CREATE FUNCTION public.member_certificate_details(
    p_certificate UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE

    v_uid UUID := auth.uid();
    v_details JSONB;

BEGIN

    IF NOT COALESCE(
        public.ecm_is_active_member(v_uid),
        false
    ) THEN
        RAISE EXCEPTION 'Member access required.'
            USING ERRCODE = '42501';
    END IF;

    SELECT jsonb_build_object(
        'certificate_id', c.certificate_id,
        'session_id', c.session_id,
        'title', c.issued_session_title,
        'member_name', c.issued_member_name,
        'speaker_name', c.issued_speaker_name,
        'area', s.area_of_expertise,
        'accreditation', c.issued_accreditation,
        'issued_at', c.issued_at,
        'released_at', c.released_at,
        'claimed_at', c.claimed_at,
        'session_completed_at', c.session_completed_at,
        'status', c.distribution_status,
        'code', c.unique_verification_code,
        'verified', true
    )
    INTO v_details
    FROM public.issued_certificates c
    JOIN public.training_sessions s
        ON s.session_id = c.session_id
    JOIN public.session_registrations r
        ON r.registration_id = c.registration_id
       AND r.user_id = c.user_id
       AND r.session_id = c.session_id
    WHERE c.certificate_id = p_certificate
      AND c.user_id = v_uid
      AND c.distribution_status = 'ISSUED'
      AND c.released_at IS NOT NULL
      AND c.claimed_at IS NOT NULL;

    IF v_details IS NULL THEN
        RAISE EXCEPTION 'Certificate not available.';
    END IF;

    RETURN v_details;

END;
$function$;

REVOKE ALL ON FUNCTION
    public.member_certificate_details(UUID)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.member_certificate_details(UUID)
TO authenticated;


-- Internal authorization for original issued PDF retrieval.
-- The Edge Function must supply an authenticated user identity,
-- never a member identity supplied by the request body.

CREATE FUNCTION public.ecm_authorize_certificate_download(
    p_member UUID,
    p_certificate UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE

    v_cert public.issued_certificates%ROWTYPE;

BEGIN

    IF NOT COALESCE(
        public.ecm_is_active_member(p_member),
        false
    ) THEN
        RAISE EXCEPTION 'Member access required.'
            USING ERRCODE = '42501';
    END IF;

    SELECT c.*
    INTO v_cert
    FROM public.issued_certificates c
    JOIN public.session_registrations r
        ON r.registration_id = c.registration_id
       AND r.user_id = c.user_id
       AND r.session_id = c.session_id
    WHERE c.certificate_id = p_certificate
      AND c.user_id = p_member;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Certificate not available.';
    END IF;

    IF v_cert.distribution_status <> 'ISSUED'
       OR v_cert.released_at IS NULL
       OR v_cert.claimed_at IS NULL
       OR NOT COALESCE(
           public.ecm_registration_eligible(
               v_cert.registration_id
           ),
           false
       )
    THEN
        RAISE EXCEPTION
            'Certificate locked. Complete required session criteria first.';
    END IF;

    -- Accept only paths belonging to the new issued-PDF lifecycle.

    IF v_cert.pdf_storage_path IS DISTINCT FROM
        (
            v_cert.session_id::TEXT || '/' ||
            v_cert.certificate_id::TEXT || '.pdf'
        )
    THEN
        RAISE EXCEPTION 'Certificate PDF is unavailable.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM storage.objects o
        WHERE o.bucket_id = 'certificates'
          AND o.name = v_cert.pdf_storage_path
          AND o.metadata ->> 'mimetype' = 'application/pdf'
          AND CASE
              WHEN o.metadata ->> 'size' ~ '^[0-9]+$'
              THEN (o.metadata ->> 'size')::NUMERIC
                   BETWEEN 6 AND 20971520
              ELSE false
          END
    ) THEN
        RAISE EXCEPTION 'Certificate PDF is unavailable.';
    END IF;

    RETURN jsonb_build_object(
        'certificate_id', v_cert.certificate_id,
        'storage_path', v_cert.pdf_storage_path,
        'verification_code', v_cert.unique_verification_code
    );

END;
$function$;

REVOKE ALL ON FUNCTION
    public.ecm_authorize_certificate_download(UUID, UUID)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.ecm_authorize_certificate_download(UUID, UUID)
TO service_role;

COMMIT;