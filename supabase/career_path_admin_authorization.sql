
-- Career Path administrator authorization correction
-- Security finding: SF-002
--
-- Require consistent active administrator accounts
-- across profiles and users.
--
-- Preserve existing function signature, ownership,
-- execution permissions and dependent RLS policies.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Validate required authorization dependencies.

DO $preflight$
BEGIN
    IF to_regclass('public.profiles') IS NULL
       OR to_regclass('public.users') IS NULL
       OR to_regprocedure('public.is_admin()') IS NULL
       OR to_regprocedure('public.gc_require_admin()') IS NULL
    THEN
        RAISE EXCEPTION
            'Required administrator authorization dependencies missing';
    END IF;
END;
$preflight$;

-- 2. Preserve original function metadata for validation.

CREATE TEMP TABLE cp_admin_authorization_metadata
ON COMMIT DROP
AS
SELECT
    oid,
    proowner,
    proacl
FROM pg_proc
WHERE oid = 'public.is_admin()'::regprocedure;

-- 3. Correct administrator authorization.

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.users u
            ON u.user_id = p.id
        WHERE p.id = auth.uid()
          AND p.role = 'admin'
          AND p.status = 'Active'
          AND u.role = 'HR_ADMIN'
          AND u.account_status = 'Active'
    );
$function$;

-- 4. Validate function metadata preservation.

DO $validation$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_proc p
        JOIN pg_temp.cp_admin_authorization_metadata m
            ON m.oid = p.oid
        WHERE p.oid = 'public.is_admin()'::regprocedure
          AND p.proowner = m.proowner
          AND p.proacl IS NOT DISTINCT FROM m.proacl
          AND p.prosecdef = true
          AND p.provolatile = 's'
          AND p.prorettype = 'boolean'::regtype
          AND p.proconfig @>
              ARRAY['search_path=public, pg_temp']::text[]
    ) THEN
        RAISE EXCEPTION
            'Administrator authorization metadata validation failed';
    END IF;

    RAISE NOTICE
        'Administrator authorization metadata preserved';
END;
$validation$;

SET CONSTRAINTS ALL IMMEDIATE;

COMMIT;
