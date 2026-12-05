BEGIN;

-- Retire direct access to the legacy certificate issuance endpoints.
-- Preserve existing function definitions and certificate records.
-- All new releases must use the verified certificate-release workflow.

REVOKE ALL ON FUNCTION
    public.admin_generate_certificates(UUID)
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
    public.admin_override_certificate(UUID, TEXT)
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
    public.gc_issue_certificate(UUID)
FROM PUBLIC, anon, authenticated, service_role;

COMMIT;