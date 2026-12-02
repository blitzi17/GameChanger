-- GameChanger verified Zoom session completion correction
-- Apply after the Zoom migrations and reviewed HitPay completion compatibility correction.
BEGIN;

DO $guard$
BEGIN
    IF md5(pg_get_functiondef(
        'public.admin_save_session(uuid,jsonb)'::regprocedure
    )) IS DISTINCT FROM
        '251507e11ad4d4324e63dc7212de500f'
    THEN
        RAISE EXCEPTION 'Unexpected session save baseline.';
    END IF;

    IF md5(pg_get_functiondef(
        'public.admin_set_session_status(uuid,text)'::regprocedure
    )) IS DISTINCT FROM
        '649335631b4c15949a9b992f46504cb6'
    THEN
        RAISE EXCEPTION 'Unexpected session status baseline.';
    END IF;

    IF md5(replace(pg_get_functiondef(
        'public.admin_sync_attendance(uuid)'::regprocedure
    ), chr(13), '')) IS DISTINCT FROM
        '8c1392eee7cd858ba79e0f08006df7be'
    THEN
        RAISE EXCEPTION 'Unexpected attendance sync baseline.';
    END IF;

    IF md5(replace(pg_get_functiondef(
        'public.hitpay_protect_session_changes()'::regprocedure
    ), chr(13), '')) IS DISTINCT FROM
        '6aaed71ff164adbaa94c02385824bd46'
    THEN
        RAISE EXCEPTION 'Unexpected HitPay compatibility baseline.';
    END IF;
END;
$guard$;

CREATE OR REPLACE FUNCTION public.admin_save_session(p_id uuid, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  o          public.training_sessions%rowtype;
  v_id       uuid;
  v_title    text := trim(coalesce(p_data ->> 'title', ''));
  v_speaker  text := nullif(trim(coalesce(p_data ->> 'speaker', '')), '');
  v_start    timestamptz;
  v_duration numeric := public.gc_session_number(p_data ->> 'duration', 'Duration', true);
  v_fee      numeric := public.gc_session_number(p_data ->> 'fee', 'Admission fee', false);
  v_capacity numeric := public.gc_session_number(p_data ->> 'capacity', 'Capacity', true);
  v_status   public.session_status_enum;
  v_zoom     text := nullif(trim(coalesce(p_data ->> 'zoom_join_url', '')), '');
  v_reg      int := 0;
  v_publish  boolean;
begin
  perform public.gc_require_admin();

  if v_zoom is not null and v_zoom !~* '^https://[^\s]+$' then
    raise exception 'The meeting link must start with https://';
  end if;
  begin
    v_start := nullif(p_data ->> 'start', '')::timestamptz;
  exception when others then
    raise exception 'The session date or time is not valid.';
  end;

  if p_id is null then
    v_status   := coalesce(nullif(p_data ->> 'status', ''), 'Draft')::public.session_status_enum;

    -- A new session cannot start in a completed state.
    IF v_status = 'Completed' THEN
        RAISE EXCEPTION
            'New sessions cannot be created as Completed.';
    END IF;
    v_publish  := v_status <> 'Draft';
    v_duration := coalesce(v_duration, 60);
    v_fee      := coalesce(v_fee, 0);
    v_capacity := coalesce(v_capacity, 100);
    perform public.gc_check_session(v_title, v_speaker, v_start, v_duration, v_fee, v_capacity, 0, v_publish, v_publish);
    v_start := coalesce(v_start, date_trunc('day', now()) + interval '7 days 14 hours');

    insert into public.training_sessions (
      created_by_admin_id, title, description, area_of_expertise, session_type,
      speaker_name, speaker_title, accreditation_body,
      scheduled_start, scheduled_end, duration_minutes,
      admission_fee, capacity, session_status, zoom_join_url, zoom_meeting_id)
    values (
      auth.uid(), v_title, nullif(trim(p_data ->> 'description'), ''),
      (p_data ->> 'area')::public.expertise_area_enum, nullif(p_data ->> 'type', ''),
      coalesce(v_speaker, 'To be announced'),
      nullif(trim(p_data ->> 'speaker_title'), ''), nullif(trim(p_data ->> 'accreditation'), ''),
      v_start, v_start + make_interval(mins => v_duration::int), v_duration::int,
      v_fee, v_capacity::int, v_status, v_zoom, substring(v_zoom from '/j/(\d+)'))
    returning session_id into v_id;
    return v_id;
  end if;

  -- ?????? editing ??????
  select * into o from public.training_sessions where session_id = p_id for update;
  if o.session_id is null then
    raise exception 'Session not found.';
  end if;
  select count(*) into v_reg from public.session_registrations where session_id = p_id;

  v_status   := coalesce(nullif(p_data ->> 'status', '')::public.session_status_enum, o.session_status);

  -- Unresolved Zoom creation must be reconciled before completion.
  IF v_status = 'Completed'
     AND o.session_status IS DISTINCT FROM 'Completed'
     AND EXISTS (
         SELECT 1
         FROM public.zoom_meeting_creation_claims c
         WHERE c.session_id = p_id
           AND c.claim_status IN ('CREATING', 'REVIEW_REQUIRED')
     )
  THEN
      RAISE EXCEPTION
          'Zoom meeting creation requires reconciliation before session completion.';
  END IF;

  -- Editing cannot bypass verified attendance synchronization.
  IF v_status = 'Completed'
     AND o.session_status IS DISTINCT FROM 'Completed'
     AND EXISTS (
         SELECT 1
         FROM public.zoom_verified_meetings v
         WHERE v.session_id = p_id
     )
  THEN
      RAISE EXCEPTION
          'Complete this verified Zoom session through attendance synchronization.';
  END IF;
  v_publish  := v_status <> 'Draft';
  v_speaker  := coalesce(v_speaker, o.speaker_name);
  v_start    := coalesce(v_start, o.scheduled_start);
  v_duration := coalesce(v_duration, o.duration_minutes);
  v_fee      := coalesce(v_fee, o.admission_fee);
  v_capacity := coalesce(v_capacity, o.capacity);
  -- the "in the past" rule applies when a draft is being published or the date is changed
  perform public.gc_check_session(v_title, v_speaker, v_start, v_duration, v_fee, v_capacity, v_reg, v_publish,
            v_publish and (o.session_status = 'Draft' or v_start is distinct from o.scheduled_start));

  update public.training_sessions
     set title              = v_title,
         description        = coalesce(nullif(trim(p_data ->> 'description'), ''), description),
         area_of_expertise  = coalesce(nullif(p_data ->> 'area', '')::public.expertise_area_enum, area_of_expertise),
         session_type       = coalesce(nullif(p_data ->> 'type', ''), session_type),
         speaker_name       = v_speaker,
         speaker_title      = coalesce(nullif(trim(p_data ->> 'speaker_title'), ''), speaker_title),
         accreditation_body = coalesce(nullif(trim(p_data ->> 'accreditation'), ''), accreditation_body),
         scheduled_start    = v_start,
         scheduled_end      = v_start + make_interval(mins => v_duration::int),
         duration_minutes   = v_duration::int,
         admission_fee      = v_fee,
         capacity           = v_capacity::int,
         session_status     = v_status,
         zoom_join_url      = coalesce(v_zoom, zoom_join_url),
         zoom_meeting_id    = case when v_zoom is not null and v_zoom is distinct from o.zoom_join_url
                                   then substring(v_zoom from '/j/(\d+)') else zoom_meeting_id end,
         zoom_auto_created  = case when v_zoom is not null and v_zoom is distinct from o.zoom_join_url
                                   then false else zoom_auto_created end
   where session_id = p_id;

  -- ?????? the fee changed: bring registered members up to date ??????
  if v_fee is distinct from o.admission_fee then
    if v_fee = 0 then
      -- now free: nobody owes anything any more, and everyone gets the Zoom link
      update public.session_registrations
         set payment_status = 'FREE', zoom_access_released = true
       where session_id = p_id and payment_status in ('UNPAID', 'PENDING_PAYMENT');
      update public.payment_transactions
         set transaction_status = 'CANCELLED'
       where session_id = p_id and transaction_status = 'PENDING_PAYMENT';
    else
      -- new amount: members who have not paid yet owe the new fee
      update public.payment_transactions
         set amount = v_fee
       where session_id = p_id and transaction_status = 'PENDING_PAYMENT';
    end if;
    perform public.log_admin_action('Changed session fee', v_title,
      jsonb_build_object('session_id', p_id, 'from', o.admission_fee, 'to', v_fee, 'registered', v_reg));
  end if;

  return p_id;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_set_session_status(p_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  o     public.training_sessions%rowtype;
  v_reg int;
begin
  perform public.gc_require_admin();
  if p_status is null or not exists (
       select 1 from unnest(enum_range(null::public.session_status_enum)) e where e::text = p_status) then
    raise exception 'Unknown session status.';
  end if;
  select * into o from public.training_sessions where session_id = p_id for update;
  if o.session_id is null then
    raise exception 'Session not found.';
  end if;

  -- Unresolved Zoom creation must be reconciled before completion.
  IF p_status = 'Completed'
     AND o.session_status IS DISTINCT FROM 'Completed'
     AND EXISTS (
         SELECT 1
         FROM public.zoom_meeting_creation_claims c
         WHERE c.session_id = p_id
           AND c.claim_status IN ('CREATING', 'REVIEW_REQUIRED')
     )
  THEN
      RAISE EXCEPTION
          'Zoom meeting creation requires reconciliation before session completion.';
  END IF;

  -- Verified Zoom completion must follow attendance synchronization.
  IF p_status = 'Completed'
     AND o.session_status IS DISTINCT FROM 'Completed'
     AND EXISTS (
         SELECT 1
         FROM public.zoom_verified_meetings v
         WHERE v.session_id = p_id
     )
  THEN
      RAISE EXCEPTION
          'Complete this verified Zoom session through attendance synchronization.';
  END IF;

  if p_status = 'Upcoming' and o.session_status = 'Draft' then
    select count(*) into v_reg from public.session_registrations where session_id = p_id;
    perform public.gc_check_session(o.title, o.speaker_name, o.scheduled_start, o.duration_minutes,
                                    o.admission_fee, o.capacity, v_reg, true, true);
  end if;

  update public.training_sessions
     set session_status = p_status::public.session_status_enum
   where session_id = p_id;

  if p_status = 'Cancelled' then
    update public.payment_transactions
       set transaction_status = 'CANCELLED'
     where session_id = p_id and transaction_status = 'PENDING_PAYMENT';
  end if;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admin_sync_attendance(p_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    s public.training_sessions%ROWTYPE;
    v_logs INTEGER;
    v_updated INTEGER;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        JOIN public.users u
          ON u.user_id = p.id
        WHERE p.id = auth.uid()
          AND p.role = 'admin'
          AND p.status = 'Active'
          AND u.role = 'HR_ADMIN'
          AND u.account_status = 'Active'
    ) THEN
        RAISE EXCEPTION 'Administrator access required.';
    END IF;

    SELECT *
    INTO s
    FROM public.training_sessions
    WHERE session_id = p_session
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Session not found.';
    END IF;

    IF s.session_status NOT IN (
        'Upcoming', 'Live', 'Completed'
    )
       OR s.scheduled_end IS NULL
       OR s.scheduled_end > now()
    THEN
        RAISE EXCEPTION
            'Session is not ready for attendance synchronization.';
    END IF;

    -- Do not process attendance while meeting creation is unresolved.
    IF EXISTS (
        SELECT 1
        FROM public.zoom_meeting_creation_claims c
        WHERE c.session_id = p_session
          AND c.claim_status IN ('CREATING', 'REVIEW_REQUIRED')
    ) THEN
        RAISE EXCEPTION
            'Zoom meeting creation requires reconciliation before session completion.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.zoom_verified_meetings v
        WHERE v.session_id = p_session
          AND (
              v.lifecycle_status <> 'ACTIVE'
              OR v.zoom_meeting_id
                 IS DISTINCT FROM s.zoom_meeting_id::TEXT
              OR s.zoom_auto_created IS NOT TRUE
          )
    ) THEN
        RAISE EXCEPTION 'Meeting requires review.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.zoom_meeting_completion_evidence e
        WHERE e.session_id = p_session
          AND e.zoom_meeting_id = s.zoom_meeting_id::TEXT
    ) THEN
        RAISE EXCEPTION
            'Actual meeting completion evidence is required.';
    END IF;

    SELECT count(*)
    INTO v_logs
    FROM public.attendance_logs
    WHERE session_id = p_session;

    IF v_logs = 0 THEN
        RETURN jsonb_build_object(
            'no_logs', true
        );
    END IF;

    UPDATE public.session_registrations r
    SET attendance_status = (
        CASE
            WHEN EXISTS (
                SELECT 1
                FROM public.attendance_logs l
                WHERE l.session_id = p_session
                  AND l.user_id = r.user_id
                  AND l.zoom_duration_seconds IS NOT NULL
                  AND l.zoom_identity_verified IS TRUE
                  AND l.meets_80_percent_threshold
            )
            THEN 'ATTENDED'
            ELSE 'INCOMPLETE'
        END
    )::public.attendance_status_enum

    WHERE r.session_id = p_session

      AND r.attendance_status = 'REGISTERED'

      AND r.payment_status IN (
          'FREE', 'PAID', 'WAIVED'
      )

      AND r.zoom_access_released IS TRUE
      AND public.zoom_attendance_payment_eligible(r.registration_id)

      AND EXISTS (
          SELECT 1
          FROM public.users u
          WHERE u.user_id = r.user_id
            AND u.role = 'MEMBER'
            AND u.account_status = 'Active'
      )

      AND EXISTS (
          SELECT 1
          FROM public.attendance_logs l
          WHERE l.session_id = p_session
            AND l.user_id = r.user_id
            AND l.zoom_duration_seconds IS NOT NULL
                  AND l.zoom_identity_verified IS TRUE
            AND nullif(
                btrim(l.zoom_user_email), ''
            ) IS NOT NULL
      )

      AND NOT EXISTS (
          SELECT 1
          FROM public.issued_certificates c
          WHERE c.registration_id =
              r.registration_id
      );

    GET DIAGNOSTICS v_updated = ROW_COUNT;

    IF s.session_status IN ('Upcoming', 'Live') THEN
        UPDATE public.training_sessions
        SET session_status = 'Completed'
        WHERE session_id = p_session;
    END IF;

    RETURN jsonb_build_object(
        'no_logs', false,

        'attendees', (
            SELECT count(*)
            FROM public.attendance_logs
            WHERE session_id = p_session
        ),

        'qualified', (
            SELECT count(*)
            FROM public.session_registrations
            WHERE session_id = p_session
              AND attendance_status = 'ATTENDED'
        ),

        'below', (
            SELECT count(*)
            FROM public.session_registrations
            WHERE session_id = p_session
              AND attendance_status IN (
                  'INCOMPLETE', 'ABSENT'
              )
        ),

        'unmatched', (
            SELECT count(*)
            FROM public.attendance_logs
            WHERE session_id = p_session
              AND user_id IS NULL
        ),

        'pending_review', (
            SELECT count(*)
            FROM public.session_registrations
            WHERE session_id = p_session
              AND attendance_status = 'REGISTERED'
        ),

        'updated', v_updated,

        'needs_certs', (
            SELECT count(*)
            FROM public.session_registrations r
            WHERE r.session_id = p_session
              AND r.attendance_status = 'ATTENDED'
              AND NOT EXISTS (
                  SELECT 1
                  FROM public.issued_certificates c
                  WHERE c.registration_id =
                      r.registration_id
              )
        )
    );
END;
$function$
;

DO $verify$
BEGIN
    IF md5(pg_get_functiondef(
        'public.admin_save_session(uuid,jsonb)'::regprocedure
    )) IS DISTINCT FROM
        'b3f91f8ad3f1eb9c9e143d9d38ee382c'

    OR md5(pg_get_functiondef(
        'public.admin_set_session_status(uuid,text)'::regprocedure
    )) IS DISTINCT FROM
        '34eeeee31a59da9ab742a33aacd8103e'

    OR md5(pg_get_functiondef(
        'public.admin_sync_attendance(uuid)'::regprocedure
    )) IS DISTINCT FROM
        '0978f194c35d6613bad93c07478a2cbc'

    OR md5(replace(pg_get_functiondef(
        'public.hitpay_protect_session_changes()'::regprocedure
    ), chr(13), '')) IS DISTINCT FROM
        '6aaed71ff164adbaa94c02385824bd46'

    THEN
        RAISE EXCEPTION 'Final implementation verification failed.';
    END IF;
END;
$verify$;

COMMIT;
