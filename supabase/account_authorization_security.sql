BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Enforce active administrator authorization independently.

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

-- 2. Strengthen legacy HR Admin authorization.

CREATE OR REPLACE FUNCTION public.auth_is_hr_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
    SELECT public.is_admin();
$function$;

-- 3. Strengthen Super Admin caller authorization.
-- Preserve explicit target-account classification.

CREATE OR REPLACE FUNCTION public.is_super_admin(
    p_user uuid DEFAULT NULL::uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.su_admin s
            ON s.user_id = p.id
        JOIN public.users u
            ON u.user_id = p.id
        WHERE p.id = COALESCE(p_user, auth.uid())
          AND p.role = 'admin'
          AND u.role = 'HR_ADMIN'
          AND s.can_manage_admins IS TRUE
          AND (
              (
                  p_user IS NULL
                  AND p.status = 'Active'
                  AND u.account_status = 'Active'
              )
              OR
              (
                  p_user IS NOT NULL
                  AND p.status <> 'Archived'
              )
          )
    );
$function$;

-- 4. Remove unnecessary direct table write permissions.

REVOKE INSERT, UPDATE, DELETE, TRUNCATE,
       REFERENCES, TRIGGER
ON TABLE public.users, public.su_admin
FROM PUBLIC, anon, authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE,
       REFERENCES, TRIGGER
ON TABLE public.profiles
FROM PUBLIC, anon, authenticated;

-- 5. Remove explicit column-level write grants.

DO $block$
DECLARE
    v_table text;
    v_columns text;
BEGIN
    FOREACH v_table IN ARRAY ARRAY[
        'users',
        'profiles',
        'su_admin'
    ]
    LOOP
        SELECT string_agg(
            quote_ident(attname),
            ', ' ORDER BY attnum
        )
        INTO v_columns
        FROM pg_attribute
        WHERE attrelid =
            format('public.%I', v_table)::regclass
          AND attnum > 0
          AND NOT attisdropped;

        EXECUTE format(
            'REVOKE INSERT (%s), UPDATE (%s),
             REFERENCES (%s)
             ON TABLE %I.%I
             FROM PUBLIC, anon, authenticated',
            v_columns,
            v_columns,
            v_columns,
            'public',
            v_table
        );
    END LOOP;
END;
$block$;

-- 6. Preserve existing permitted profile editing.

GRANT UPDATE (
    full_name,
    province,
    company,
    department,
    position
)
ON TABLE public.profiles
TO authenticated;

-- 7. Remove obsolete direct user-write policies.

DROP POLICY IF EXISTS
    "Admins have full access to users"
ON public.users;

DROP POLICY IF EXISTS
    "Enable insert for authenticated users"
ON public.users;

DROP POLICY IF EXISTS
    "Users can update own details"
ON public.users;

-- Preserve authorized administrator read access.

DROP POLICY IF EXISTS
    "Authorized admins can read users"
ON public.users;

CREATE POLICY "Authorized admins can read users"
ON public.users
FOR SELECT
TO authenticated
USING (public.is_admin());

-- 8. Apply least-privilege administrator defaults.
-- Existing administrator records remain unchanged.

ALTER TABLE public.su_admin
    ALTER COLUMN can_manage_admins
        SET DEFAULT false,
    ALTER COLUMN can_override_finances
        SET DEFAULT false,
    ALTER COLUMN master_access_level
        SET DEFAULT 'ADMIN';

-- 9. Serialize sensitive account management operations.

CREATE OR REPLACE FUNCTION public.gc_lock_account_management()
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION
            'Account management requires READ COMMITTED isolation.';
    END IF;

    PERFORM pg_advisory_xact_lock(70426001, 1);
END;
$function$;

REVOKE ALL ON FUNCTION
    public.gc_lock_account_management()
FROM PUBLIC, anon, authenticated, service_role;


-- 10. Preserve at least one active Super Admin.

CREATE OR REPLACE FUNCTION public.gc_require_active_super_admin()
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.users u
            ON u.user_id = p.id
        JOIN public.su_admin s
            ON s.user_id = p.id
        WHERE p.role = 'admin'
          AND p.status = 'Active'
          AND u.role = 'HR_ADMIN'
          AND u.account_status = 'Active'
          AND s.can_manage_admins IS TRUE
    ) THEN
        RAISE EXCEPTION
            'At least one active Super Admin must remain.';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.gc_require_active_super_admin()
FROM PUBLIC, anon, authenticated, service_role;


-- 11. Protect existing account management functions.


CREATE OR REPLACE FUNCTION public.admin_create_member(p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_super   boolean;
  v_email   text := lower(trim(coalesce(p_data ->> 'email', '')));
  v_name    text := nullif(trim(regexp_replace(coalesce(p_data ->> 'full_name', ''), '\s+', ' ', 'g')), '');
  v_pass    text := coalesce(p_data ->> 'password', '');
  v_role    text := coalesce(nullif(p_data ->> 'role', ''), 'member');
  v_confirm boolean := coalesce((p_data ->> 'confirm_email')::boolean, true);
  v_status  text := coalesce(nullif(p_data ->> 'status', ''), 'Active');
  v_uid     uuid := gen_random_uuid();
  v_mid     text;
begin
  perform public.gc_require_admin();
  perform public.gc_lock_account_management();
  perform public.gc_require_admin();
  v_super := public.is_super_admin();
  perform public.gc_validate_member(p_data, true);

  if v_name is null then
    raise exception 'Full name is required.';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Please enter a valid email address.';
  end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'An account with this email already exists.';
  end if;
  if v_role not in ('member', 'admin', 'super_admin') then
    raise exception 'Unknown account type.';
  end if;
  if not v_super then
    v_role := 'member';          -- normal admins can only add members
    v_status := 'Active';
  end if;
  if v_status not in ('Active', 'Inactive', 'Suspended') then
    raise exception 'Unknown status.';
  end if;

  -- same way 02_create_admin.sql creates an account
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
    v_email, extensions.crypt(v_pass, extensions.gen_salt('bf')),
    case when v_confirm then now() end,
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('full_name', v_name,
                       'province',   nullif(trim(p_data ->> 'province'), ''),
                       'company',    nullif(trim(p_data ->> 'company'), ''),
                       'department', nullif(trim(p_data ->> 'department'), ''),
                       'position',   nullif(trim(p_data ->> 'position'), ''),
                       'created_by_admin', auth.uid()),
    now(), now(), '', '', '', '', '', ''
  );

  insert into auth.identities (
    id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(), v_uid, v_uid::text,
    jsonb_build_object('sub', v_uid::text, 'email', v_email,
                       'email_verified', v_confirm, 'phone_verified', false),
    'email', null, now(), now()
  );

  -- the sign-up trigger from 01 created the profile; now apply the admin's choices
  if not exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'The profile was not created. Re-run 01_setup.sql.';
  end if;

  if v_role <> 'member' then
    v_mid := public.gc_next_admin_id();
  elsif v_super and nullif(trim(p_data ->> 'member_id'), '') is not null then
    v_mid := upper(trim(p_data ->> 'member_id'));
    if v_mid !~ '^HRC-\d{4}-\d{4}$' then
      raise exception 'Member ID must look like HRC-2026-0001.';
    end if;
    if exists (select 1 from public.profiles where upper(member_id) = v_mid and id <> v_uid) then
      raise exception 'Member ID % is already used.', v_mid;
    end if;
  end if;

  update public.profiles
     set role      = case when v_role = 'member' then 'member' else 'admin' end,
         member_id = coalesce(v_mid, member_id),
         phone     = public.gc_ph_phone(p_data ->> 'phone'),
         status    = v_status
   where id = v_uid;

  update public.users
     set department_or_expertise = coalesce(nullif(p_data ->> 'expertise', '')::public.expertise_area_enum,
                                            department_or_expertise),
         mastery_level = case when v_super
                              then coalesce(nullif(p_data ->> 'level', '')::public.mastery_level_enum, mastery_level)
                              else mastery_level end
   where user_id = v_uid;

  if v_role = 'super_admin' then
    update public.su_admin
       set master_access_level = 'ROOT_ADMIN', can_manage_admins = true, can_override_finances = true
     where user_id = v_uid;
  end if;

  select member_id into v_mid from public.profiles where id = v_uid;
  perform public.log_admin_action(
    case when v_role = 'member' then 'Added member' else 'Added admin' end,
    v_email, jsonb_build_object('user_id', v_uid, 'member_id', v_mid, 'role', v_role));

  perform public.gc_require_active_super_admin();

  return jsonb_build_object('user_id', v_uid, 'member_id', v_mid, 'email', v_email, 'role', v_role);
end;
$function$;


CREATE OR REPLACE FUNCTION public.admin_archive_member(p_user uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  p public.profiles%rowtype;
begin
  perform public.gc_require_admin();
  perform public.gc_lock_account_management();
  perform public.gc_require_admin();
  select * into p from public.profiles where id = p_user;
  if p.id is null then
    raise exception 'Account not found.';
  end if;
  if p_user = auth.uid() then
    raise exception 'You cannot archive your own account.';
  end if;
  if p.role = 'admin' and not public.is_super_admin() then
    raise exception 'Only a super admin can archive an admin.';
  end if;
  if public.is_super_admin(p_user)
     and (select count(*) from public.profiles x where x.role = 'admin' and public.is_super_admin(x.id)) <= 1 then
    raise exception 'This is the last super admin and cannot be archived.';
  end if;

  update public.profiles
     set status = 'Archived', archived_at = now(), archived_by = auth.uid()
   where id = p_user;
  -- block sign-in and end open sessions
  update auth.users set banned_until = now() + interval '100 years' where id = p_user;
  delete from auth.sessions where user_id = p_user;

  perform public.log_admin_action('Archived member', coalesce(p.member_id, p.email),
                                  jsonb_build_object('user_id', p_user, 'reason', p_reason));
  perform public.gc_require_active_super_admin();
end;
$function$;


CREATE OR REPLACE FUNCTION public.admin_restore_member(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  p public.profiles%rowtype;
begin
  perform public.gc_require_super_admin();
  perform public.gc_lock_account_management();
  perform public.gc_require_super_admin();
  select * into p from public.profiles where id = p_user;
  if p.id is null then
    raise exception 'Account not found.';
  end if;
  update public.profiles set status = 'Active', archived_at = null, archived_by = null where id = p_user;
  update auth.users set banned_until = null where id = p_user;
  perform public.log_admin_action('Restored member', coalesce(p.member_id, p.email),
                                  jsonb_build_object('user_id', p_user));
  perform public.gc_require_active_super_admin();
end;
$function$;


CREATE OR REPLACE FUNCTION public.admin_set_account_type(p_user uuid, p_role text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  p public.profiles%rowtype;
begin
  perform public.gc_require_super_admin();
  perform public.gc_lock_account_management();
  perform public.gc_require_super_admin();

  if p_role is null or p_role not in ('member', 'admin', 'super_admin') then
    raise exception 'Account type must be Member, Admin or Super Admin.';
  end if;
  if p_user = auth.uid() then
    raise exception 'You cannot change your own account type.';
  end if;
  select * into p from public.profiles where id = p_user;
  if p.id is null then
    raise exception 'Account not found.';
  end if;
  if coalesce(p.status, '') = 'Archived' then
    raise exception 'Restore this account before changing its account type.';
  end if;

  -- admin_update_member (06/08) already handles the new ID, su_admin rights,
  -- the last-super-admin rule and the activity log. Only the role is passed.
  perform public.admin_update_member(p_user, jsonb_build_object('role', p_role));

  perform public.gc_require_active_super_admin();

  return (select member_id from public.profiles where id = p_user);
end;
$function$;


CREATE OR REPLACE FUNCTION public.admin_update_member(p_user uuid, p_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  p        public.profiles%rowtype;
  v_old    text;
  v_role   text;
  v_mid    text;
  v_status text;
  v_pass   text := coalesce(p_data ->> 'password', '');
begin
  perform public.gc_require_super_admin();
  perform public.gc_lock_account_management();
  perform public.gc_require_super_admin();
  perform public.gc_validate_member(p_data, false);
  select * into p from public.profiles where id = p_user;
  if p.id is null then
    raise exception 'Account not found.';
  end if;

  v_old  := case when p.role = 'admin' then
                   case when public.is_super_admin(p.id) then 'super_admin' else 'admin' end
                 else 'member' end;
  v_role := coalesce(nullif(p_data ->> 'role', ''), v_old);
  if v_role not in ('member', 'admin', 'super_admin') then
    raise exception 'Unknown account type.';
  end if;
  if v_role <> v_old and p_user = auth.uid() then
    raise exception 'You cannot change your own account type.';
  end if;
  if v_old = 'super_admin' and v_role <> 'super_admin'
     and (select count(*) from public.profiles x where x.role = 'admin' and public.is_super_admin(x.id)) <= 1 then
    raise exception 'This is the last super admin. Make someone else super admin first.';
  end if;

  -- member ID: follows the account type, or a custom one
  if v_old = 'member' and v_role <> 'member' then
    v_mid := public.gc_next_admin_id();
  elsif v_old <> 'member' and v_role = 'member' then
    v_mid := 'HRC-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.member_id_seq')::text, 4, '0');
  elsif nullif(trim(p_data ->> 'member_id'), '') is not null then
    v_mid := upper(trim(p_data ->> 'member_id'));
    if v_mid !~ '^(HRC|ADM)-\d{4}-\d{4}$' then
      raise exception 'Member ID must look like HRC-2026-0001.';
    end if;
  end if;
  if v_mid is not null and exists (select 1 from public.profiles where upper(member_id) = v_mid and id <> p_user) then
    raise exception 'Member ID % is already used.', v_mid;
  end if;

  v_status := nullif(p_data ->> 'status', '');
  if v_status is not null and v_status not in ('Active', 'Inactive', 'Suspended') then
    raise exception 'Unknown status.';
  end if;
  if p.status = 'Archived' then
    v_status := 'Archived';      -- use Restore to bring an archived account back
  end if;

  update public.profiles
     set full_name  = coalesce(nullif(trim(p_data ->> 'full_name'), ''), full_name),
         phone      = case when p_data ? 'phone' then public.gc_ph_phone(p_data ->> 'phone') else phone end,
         province   = case when p_data ? 'province' then nullif(trim(p_data ->> 'province'), '') else province end,
         company    = case when p_data ? 'company' then nullif(trim(p_data ->> 'company'), '') else company end,
         department = case when p_data ? 'department' then nullif(trim(p_data ->> 'department'), '') else department end,
         position   = case when p_data ? 'position' then nullif(trim(p_data ->> 'position'), '') else position end,
         status     = coalesce(v_status, status),
         role       = case when v_role = 'member' then 'member' else 'admin' end,
         member_id  = coalesce(v_mid, member_id)
   where id = p_user;

  update public.users
     set department_or_expertise = case when p_data ? 'expertise'
                                        then nullif(p_data ->> 'expertise', '')::public.expertise_area_enum
                                        else department_or_expertise end,
         mastery_level = coalesce(nullif(p_data ->> 'level', '')::public.mastery_level_enum, mastery_level)
   where user_id = p_user;

  if v_role = 'super_admin' then
    update public.su_admin set master_access_level = 'ROOT_ADMIN', can_manage_admins = true, can_override_finances = true
     where user_id = p_user;
  elsif v_role = 'admin' then
    update public.su_admin set master_access_level = 'ADMIN', can_manage_admins = false, can_override_finances = false
     where user_id = p_user;
  end if;

  if length(v_pass) > 0 then
    update auth.users
       set encrypted_password = extensions.crypt(v_pass, extensions.gen_salt('bf')), updated_at = now()
     where id = p_user;
  end if;

  perform public.log_admin_action('Edited member', coalesce(p.member_id, p.email),
    (p_data - 'password') || jsonb_build_object('user_id', p_user, 'password_changed', length(v_pass) > 0));
  perform public.gc_require_active_super_admin();
end;
$function$;


CREATE OR REPLACE FUNCTION public.admin_update_member_fields(p_user uuid, p_expertise text, p_level text, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  p      public.profiles%rowtype;
  v_old  record;
begin
  perform public.gc_require_admin();
  perform public.gc_lock_account_management();
  perform public.gc_require_admin();

  select * into p from public.profiles where id = p_user;
  if p.id is null then
    raise exception 'Account not found.';
  end if;
  if p_user = auth.uid() then
    raise exception 'You cannot change your own account status or level here.';
  end if;
  if coalesce(p.status, '') = 'Archived' then
    raise exception 'Restore this account before editing it.';
  end if;
  if p.role = 'admin' and not public.is_super_admin() then
    raise exception 'Only a super admin can edit an admin account.';
  end if;

  -- validate the three values
  if nullif(p_expertise, '') is not null and not exists (
       select 1 from unnest(enum_range(null::public.expertise_area_enum)) e where e::text = p_expertise) then
    raise exception 'Please choose a valid area of expertise.';
  end if;
  if p_level is null or not exists (
       select 1 from unnest(enum_range(null::public.mastery_level_enum)) e where e::text = p_level) then
    raise exception 'Please choose a valid mastery level.';
  end if;
  if p_status is null or p_status not in ('Active', 'Inactive', 'Suspended') then
    raise exception 'Account status must be Active, Inactive or Suspended.';
  end if;

  select department_or_expertise::text as exp, mastery_level::text as lvl into v_old
    from public.users where user_id = p_user;

  -- status lives on profiles (the 04 sync copies it to users / member_profiles)
  update public.profiles set status = p_status where id = p_user;

  update public.users
     set department_or_expertise = nullif(p_expertise, '')::public.expertise_area_enum,
         mastery_level           = p_level::public.mastery_level_enum,
         account_status          = p_status::public.account_status_enum
   where user_id = p_user;

  perform public.log_admin_action('Edited member', coalesce(p.member_id, p.email),
    jsonb_build_object('user_id', p_user,
                       'expertise', jsonb_build_object('from', v_old.exp, 'to', nullif(p_expertise, '')),
                       'level',     jsonb_build_object('from', v_old.lvl, 'to', p_level),
                       'status',    jsonb_build_object('from', p.status, 'to', p_status)));
  perform public.gc_require_active_super_admin();
end;
$function$;


-- 12. Verify the active Super Admin invariant.

DO $block$
BEGIN
    PERFORM public.gc_require_active_super_admin();
END;
$block$;

COMMIT;
