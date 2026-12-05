BEGIN;

-- ==================================================
-- Manage E-Certificates
-- UC-ECM-01 through UC-ECM-04
-- Database foundation only.
-- ==================================================

-- Verify required existing infrastructure.

DO $$
BEGIN
    IF to_regclass('public.issued_certificates') IS NULL
       OR to_regclass('public.training_sessions') IS NULL
       OR to_regclass('public.session_registrations') IS NULL
       OR to_regclass('public.users') IS NULL
    THEN
        RAISE EXCEPTION
            'Required certificate infrastructure is missing.';
    END IF;
END;
$$;

-- ==================================================
-- 1. Current certificate template per session
-- ==================================================

CREATE TABLE public.certificate_templates (
    session_id UUID PRIMARY KEY
        REFERENCES public.training_sessions(session_id)
        ON DELETE RESTRICT,

    template_storage_path TEXT NOT NULL,

    session_title TEXT NOT NULL,

    speaker_name TEXT NOT NULL,

    uploaded_by UUID NOT NULL
        REFERENCES public.users(user_id)
        ON DELETE RESTRICT,

    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT certificate_template_path_required
        CHECK (length(btrim(template_storage_path)) > 0),

    CONSTRAINT certificate_template_title_required
        CHECK (length(btrim(session_title)) > 0),

    CONSTRAINT certificate_template_speaker_required
        CHECK (length(btrim(speaker_name)) > 0)
);

ALTER TABLE public.certificate_templates
    ENABLE ROW LEVEL SECURITY;

-- Access will be provided through authorized backend
-- operations, not unrestricted browser table access.

REVOKE ALL ON TABLE public.certificate_templates
    FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE public.certificate_templates
    TO service_role;

-- ==================================================
-- 2. Extend existing certificate records
-- ==================================================

ALTER TABLE public.issued_certificates
    ADD COLUMN released_at TIMESTAMPTZ,

    ADD COLUMN claimed_at TIMESTAMPTZ,

    ADD COLUMN issued_member_name TEXT,

    ADD COLUMN issued_session_title TEXT,

    ADD COLUMN issued_speaker_name TEXT,

    ADD COLUMN issued_accreditation TEXT,

    ADD COLUMN session_completed_at TIMESTAMPTZ;

-- Existing historical records remain unchanged.
-- Only the new explicit release lifecycle is governed
-- by these additional constraints.

ALTER TABLE public.issued_certificates
    ADD CONSTRAINT certificate_claim_requires_release
    CHECK (
        claimed_at IS NULL
        OR (
            released_at IS NOT NULL
            AND claimed_at >= released_at
            AND distribution_status = 'ISSUED'
        )
    );

ALTER TABLE public.issued_certificates
    ADD CONSTRAINT certificate_release_requires_metadata
    CHECK (
        released_at IS NULL
        OR (
            distribution_status = 'ISSUED'
            AND issued_member_name IS NOT NULL
            AND length(btrim(issued_member_name)) > 0
            AND issued_session_title IS NOT NULL
            AND length(btrim(issued_session_title)) > 0
            AND issued_speaker_name IS NOT NULL
            AND length(btrim(issued_speaker_name)) > 0
            AND session_completed_at IS NOT NULL
            AND length(btrim(pdf_storage_path)) > 0
            AND issued_at = released_at
            AND released_at >= session_completed_at
        )
    );

-- ==================================================
-- 3. Document the explicit lifecycle
-- ==================================================

COMMENT ON TABLE public.certificate_templates IS
    'Current PDF template and required metadata for each session.';

COMMENT ON COLUMN public.issued_certificates.released_at IS
    'Successful explicit PDF release timestamp. NULL does not establish release under the Manage E-Certificates workflow.';

COMMENT ON COLUMN public.issued_certificates.claimed_at IS
    'Timestamp of the Member claim after successful certificate release.';

COMMENT ON COLUMN public.issued_certificates.issued_member_name IS
    'Snapshot of the recipient name used during certificate issuance.';

COMMENT ON COLUMN public.issued_certificates.issued_session_title IS
    'Snapshot of the session title used during certificate issuance.';

COMMENT ON COLUMN public.issued_certificates.session_completed_at IS
    'Recorded session completion timestamp used in the issued PDF.';

COMMIT;