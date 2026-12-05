BEGIN;

-- Manage E-Certificates private PDF storage.

DO $$
BEGIN
    IF to_regclass('storage.buckets') IS NULL
       OR to_regclass('storage.objects') IS NULL
    THEN
        RAISE EXCEPTION
            'Supabase Storage infrastructure is required.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM storage.buckets
        WHERE id IN (
            'certificate-templates',
            'certificates'
        )
        AND public IS TRUE
    ) THEN
        RAISE EXCEPTION
            'Existing public certificate bucket requires review.';
    END IF;
END;
$$;

INSERT INTO storage.buckets (
    id,
    name,
    public,
    file_size_limit,
    allowed_mime_types
)
VALUES
(
    'certificate-templates',
    'certificate-templates',
    false,
    10485760,
    ARRAY['application/pdf']
),
(
    'certificates',
    'certificates',
    false,
    20971520,
    ARRAY['application/pdf']
)
ON CONFLICT (id) DO NOTHING;

-- Restrictive policies prevent existing permissive policies
-- from granting browser access to these private objects.
-- Trusted backend service-role operations remain available.

CREATE POLICY ecm_private_certificate_objects
ON storage.objects
AS RESTRICTIVE
FOR ALL
TO anon, authenticated
USING (
    bucket_id NOT IN (
        'certificate-templates',
        'certificates'
    )
)
WITH CHECK (
    bucket_id NOT IN (
        'certificate-templates',
        'certificates'
    )
);

COMMIT;