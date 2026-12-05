BEGIN;

-- UC-ECM-04: limited public verification of claimed certificates.
-- No public certificate listing or PDF access is provided.

CREATE FUNCTION public.verify_ecertificate(
    p_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE

    v_code TEXT;
    v_result JSONB;

BEGIN

    -- Reject missing, oversized or invalid verification codes.

    IF p_code IS NULL
       OR octet_length(p_code) > 64
    THEN
        RETURN jsonb_build_object(
            'verified', false
        );
    END IF;

    v_code := upper(btrim(p_code));

    -- Only support high-entropy codes issued through
    -- the new certificate release lifecycle.

    IF v_code !~ '^GC-[0-9A-F]{32}$' THEN
        RETURN jsonb_build_object(
            'verified', false
        );
    END IF;

    SELECT jsonb_build_object(
        'verified', true,
        'verification_code', c.unique_verification_code,
        'member_name', c.issued_member_name,
        'session_title', c.issued_session_title,
        'issue_date',
            (c.issued_at AT TIME ZONE 'Asia/Manila')::DATE
    )
    INTO v_result
    FROM public.issued_certificates c
    JOIN public.session_registrations r
        ON r.registration_id = c.registration_id
       AND r.user_id = c.user_id
       AND r.session_id = c.session_id
    WHERE c.unique_verification_code = v_code
      AND c.distribution_status = 'ISSUED'
      AND c.released_at IS NOT NULL
      AND c.claimed_at IS NOT NULL
      AND c.claimed_at >= c.released_at
      AND c.session_completed_at IS NOT NULL
      AND c.session_completed_at <= c.released_at
      AND NULLIF(btrim(c.issued_member_name), '') IS NOT NULL
      AND NULLIF(btrim(c.issued_session_title), '') IS NOT NULL;

    -- Invalid, unknown and unclaimed certificates
    -- produce the same public response.

    RETURN COALESCE(
        v_result,
        jsonb_build_object('verified', false)
    );

END;
$function$;

REVOKE ALL ON FUNCTION
    public.verify_ecertificate(TEXT)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.verify_ecertificate(TEXT)
TO anon, authenticated;

COMMIT;