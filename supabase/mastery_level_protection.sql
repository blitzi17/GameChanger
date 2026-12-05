
-- ============================================================
-- F01: Protect mastery levels from manual account assignment
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Protect account creation and internal account updates.

DO $migration$
DECLARE
    v_definition text;
    v_updated text;
BEGIN

    v_definition := pg_get_functiondef(
        'public.admin_create_member(jsonb)'::regprocedure
    );

    v_updated := replace(
        v_definition,
        'perform public.gc_validate_member(p_data, true);',
        'p_data := p_data - ''level'';
  perform public.gc_validate_member(p_data, true);'
    );

    IF v_updated = v_definition THEN
        RAISE EXCEPTION
            'Unexpected admin_create_member definition.';
    END IF;

    EXECUTE v_updated;

    v_definition := pg_get_functiondef(
        'public.admin_update_member(uuid,jsonb)'::regprocedure
    );

    v_updated := replace(
        v_definition,
        'perform public.gc_validate_member(p_data, false);',
        'p_data := p_data - ''level'';
  perform public.gc_validate_member(p_data, false);'
    );

    IF v_updated = v_definition THEN
        RAISE EXCEPTION
            'Unexpected admin_update_member definition.';
    END IF;

    EXECUTE v_updated;

END;
$migration$;


-- 2. Replace the Admin member-edit function.
-- Retain p_level for backward compatibility.
-- The parameter is intentionally ignored.

CREATE OR REPLACE FUNCTION public.admin_update_member_fields(
    p_user uuid,
    p_expertise text,
    p_level text,
    p_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    p public.profiles%ROWTYPE;
    v_old record;
BEGIN

    PERFORM public.gc_require_admin();
    PERFORM public.gc_lock_account_management();
    PERFORM public.gc_require_admin();

    SELECT *
    INTO p
    FROM public.profiles
    WHERE id = p_user;

    IF p.id IS NULL THEN
        RAISE EXCEPTION 'Account not found.';
    END IF;

    IF p_user = auth.uid() THEN
        RAISE EXCEPTION
            'You cannot change your own account status here.';
    END IF;

    IF COALESCE(p.status, '') = 'Archived' THEN
        RAISE EXCEPTION
            'Restore this account before editing it.';
    END IF;

    IF p.role = 'admin'
       AND NOT public.is_super_admin() THEN
        RAISE EXCEPTION
            'Only a super admin can edit an admin account.';
    END IF;

    -- Validate expertise and account status only.

    IF NULLIF(p_expertise, '') IS NOT NULL
       AND NOT EXISTS (
           SELECT 1
           FROM unnest(
               enum_range(NULL::public.expertise_area_enum)
           ) e
           WHERE e::text = p_expertise
       ) THEN
        RAISE EXCEPTION
            'Please choose a valid area of expertise.';
    END IF;

    IF p_status IS NULL
       OR p_status NOT IN (
           'Active',
           'Inactive',
           'Suspended'
       ) THEN
        RAISE EXCEPTION
            'Account status must be Active, Inactive or Suspended.';
    END IF;

    SELECT
        department_or_expertise::text AS exp
    INTO v_old
    FROM public.users
    WHERE user_id = p_user;

    -- Preserve existing account status synchronization.

    UPDATE public.profiles
    SET status = p_status
    WHERE id = p_user;

    -- Mastery level is intentionally excluded.

    UPDATE public.users
    SET
        department_or_expertise =
            NULLIF(p_expertise, '')::public.expertise_area_enum,

        account_status =
            p_status::public.account_status_enum

    WHERE user_id = p_user;

    -- Preserve the account activity log.

    PERFORM public.log_admin_action(
        'Edited member',
        COALESCE(p.member_id, p.email),
        jsonb_build_object(
            'user_id', p_user,
            'expertise', jsonb_build_object(
                'from', v_old.exp,
                'to', NULLIF(p_expertise, '')
            ),
            'status', jsonb_build_object(
                'from', p.status,
                'to', p_status
            )
        )
    );

    PERFORM public.gc_require_active_super_admin();

END;
$function$;


-- 3. Preserve the existing account authorization invariant.

SELECT public.gc_require_active_super_admin();

COMMIT;
