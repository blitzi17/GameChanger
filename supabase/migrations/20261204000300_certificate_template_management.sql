BEGIN;

-- ==================================================
-- UC-ECM-01: Upload Certificate Template
-- Authorized metadata retrieval and persistence.
-- ==================================================

-- Read current template metadata.
-- A NULL response means that no template exists.

CREATE FUNCTION public.admin_certificate_template(
    p_session UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    v_result JSONB;
BEGIN
    IF NOT public.ecm_is_hr_admin(auth.uid()) THEN
        RAISE EXCEPTION 'Administrator access required.'
            USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.training_sessions
        WHERE session_id = p_session
    ) THEN
        RAISE EXCEPTION 'Session not found.';
    END IF;

    SELECT jsonb_build_object(
        'session_id', t.session_id,
        'template_storage_path', t.template_storage_path,
        'session_title', t.session_title,
        'speaker_name', t.speaker_name,
        'uploaded_at', t.uploaded_at
    )
    INTO v_result
    FROM public.certificate_templates t
    WHERE t.session_id = p_session;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION
    public.admin_certificate_template(UUID)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.admin_certificate_template(UUID)
TO authenticated;


-- Save template metadata after a successful backend upload.
--
-- The authenticated administrator identity must be
-- obtained by the trusted Edge Function from a verified JWT.
--
-- The expected path prevents unconfirmed or stale
-- template replacements.
--
-- This function does not delete existing PDF objects.

CREATE FUNCTION public.ecm_save_certificate_template(
    p_admin UUID,
    p_session UUID,
    p_storage_path TEXT,
    p_session_title TEXT,
    p_speaker_name TEXT,
    p_expected_path TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    v_existing_path TEXT;
    v_has_template BOOLEAN;
    v_template public.certificate_templates%ROWTYPE;
BEGIN
    IF NOT public.ecm_is_hr_admin(p_admin) THEN
        RAISE EXCEPTION 'Administrator access required.'
            USING ERRCODE = '42501';
    END IF;

    IF nullif(btrim(p_session_title), '') IS NULL
       OR nullif(btrim(p_speaker_name), '') IS NULL
    THEN
        RAISE EXCEPTION
            'Session title and speaker name are required.';
    END IF;

    -- The backend generates a new unique object path.
    -- Template objects must belong to the selected session.

    IF p_storage_path IS NULL
       OR p_storage_path !~ (
           '^' || p_session::TEXT ||
           '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-' ||
           '[0-9a-f]{4}-[0-9a-f]{12}[.]pdf$'
       )
    THEN
        RAISE EXCEPTION 'Invalid certificate template path.';
    END IF;

    -- Serialize template changes for the same session.

    PERFORM 1
    FROM public.training_sessions
    WHERE session_id = p_session
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Session not found.';
    END IF;

    SELECT template_storage_path
    INTO v_existing_path
    FROM public.certificate_templates
    WHERE session_id = p_session
    FOR UPDATE;

    v_has_template := FOUND;

    IF v_has_template THEN
        IF p_expected_path IS NULL THEN
            RAISE EXCEPTION
                'Template replacement confirmation required.';
        END IF;

        IF p_expected_path IS DISTINCT FROM v_existing_path THEN
            RAISE EXCEPTION
                'Certificate template has changed. Refresh and try again.';
        END IF;

        IF p_storage_path = v_existing_path THEN
            RAISE EXCEPTION
                'Replacement requires a new PDF storage path.';
        END IF;
    ELSE
        IF p_expected_path IS NOT NULL THEN
            RAISE EXCEPTION
                'Certificate template has changed. Refresh and try again.';
        END IF;
    END IF;

    INSERT INTO public.certificate_templates (
        session_id,
        template_storage_path,
        session_title,
        speaker_name,
        uploaded_by,
        uploaded_at
    )
    VALUES (
        p_session,
        p_storage_path,
        btrim(p_session_title),
        btrim(p_speaker_name),
        p_admin,
        clock_timestamp()
    )
    ON CONFLICT (session_id)
    DO UPDATE SET
        template_storage_path = EXCLUDED.template_storage_path,
        session_title = EXCLUDED.session_title,
        speaker_name = EXCLUDED.speaker_name,
        uploaded_by = EXCLUDED.uploaded_by,
        uploaded_at = EXCLUDED.uploaded_at
    RETURNING * INTO v_template;

    RETURN jsonb_build_object(
        'session_id', v_template.session_id,
        'template_storage_path', v_template.template_storage_path,
        'session_title', v_template.session_title,
        'speaker_name', v_template.speaker_name,
        'uploaded_at', v_template.uploaded_at,
        'replaced', v_has_template
    );
END;
$$;

REVOKE ALL ON FUNCTION
    public.ecm_save_certificate_template(
        UUID, UUID, TEXT, TEXT, TEXT, TEXT
    )
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.ecm_save_certificate_template(
        UUID, UUID, TEXT, TEXT, TEXT, TEXT
    )
TO service_role;

COMMIT;