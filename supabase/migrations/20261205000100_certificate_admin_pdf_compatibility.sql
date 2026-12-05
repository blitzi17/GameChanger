BEGIN;

-- Compatibility for the existing administrator PDF button.
-- Do not alter the member-only download authorization function.
CREATE FUNCTION public.ecm_authorize_admin_certificate_download(
    p_admin UUID,
    p_certificate UUID
)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_cert public.issued_certificates%ROWTYPE;
BEGIN
    IF NOT COALESCE(public.ecm_is_hr_admin(p_admin), false) THEN
        RAISE EXCEPTION 'Administrator access required.' USING ERRCODE = '42501';
    END IF;

    SELECT c.* INTO v_cert
    FROM public.issued_certificates c
    JOIN public.session_registrations r
      ON r.registration_id = c.registration_id
     AND r.user_id = c.user_id
     AND r.session_id = c.session_id
    WHERE c.certificate_id = p_certificate;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Certificate not available.';
    END IF;

    -- HR validation may retrieve an already issued PDF before its member claims it.
    -- No release, claim, regeneration, or attendance override is performed here.
    IF v_cert.distribution_status <> 'ISSUED'
       OR v_cert.released_at IS NULL
       OR v_cert.session_completed_at IS NULL
       OR v_cert.issued_at IS DISTINCT FROM v_cert.released_at
       OR v_cert.released_at < v_cert.session_completed_at THEN
        RAISE EXCEPTION 'Certificate not available.';
    END IF;

    IF v_cert.unique_verification_code IS NULL
       OR v_cert.unique_verification_code !~ '^GC-[0-9A-F]{32}$' THEN
        RAISE EXCEPTION 'Certificate PDF is unavailable.';
    END IF;

    -- Both ordinary and reconciled certificates use the code UUID as object identity.
    IF v_cert.pdf_storage_path IS DISTINCT FROM
        (v_cert.session_id::TEXT || '/' ||
         (substring(v_cert.unique_verification_code FROM 4)::UUID)::TEXT || '.pdf') THEN
        RAISE EXCEPTION 'Certificate PDF is unavailable.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM storage.objects o
        WHERE o.bucket_id = 'certificates'
          AND o.name = v_cert.pdf_storage_path
          AND o.metadata ->> 'mimetype' = 'application/pdf'
          AND CASE WHEN o.metadata ->> 'size' ~ '^[0-9]+$'
              THEN (o.metadata ->> 'size')::NUMERIC BETWEEN 6 AND 20971520
              ELSE false END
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

REVOKE ALL ON FUNCTION public.ecm_authorize_admin_certificate_download(UUID, UUID)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ecm_authorize_admin_certificate_download(UUID, UUID)
TO service_role;

COMMIT;