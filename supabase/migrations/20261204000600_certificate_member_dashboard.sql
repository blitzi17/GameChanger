BEGIN;

CREATE OR REPLACE FUNCTION public.member_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v jsonb := public.member_dashboard_raw();
    v_uid uuid := auth.uid();
    v_claimed jsonb := '[]'::jsonb;
BEGIN

    -- Preserve the approved Zoom dashboard protection.

    v := jsonb_set(v, '{upcoming}', COALESCE((
        SELECT jsonb_agg(e || jsonb_build_object(
            'zoom_verified', vm.session_id IS NOT NULL,
            'zoom_ready', nullif(e ->> 'zoom_join_url', '') IS NOT NULL
                AND (vm.session_id IS NULL OR (
                    vm.lifecycle_status = 'ACTIVE'
                    AND s.zoom_auto_created IS TRUE
                    AND s.zoom_meeting_id::text = vm.zoom_meeting_id
                )),
            'zoom_join_url', NULL,
            'zoom_passcode', NULL
        ) ORDER BY ord)
        FROM jsonb_array_elements(
            COALESCE(v -> 'upcoming', '[]'::jsonb)
        )
            WITH ORDINALITY AS t(e, ord)
        JOIN public.training_sessions s
            ON s.session_id = (e ->> 'session_id')::uuid
        LEFT JOIN public.zoom_verified_meetings vm
            ON vm.session_id = s.session_id
    ), '[]'::jsonb));

    -- Return only certificates that were released and claimed
    -- by the current active member.

    IF public.ecm_is_active_member(v_uid) THEN

        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'certificate_id', c.certificate_id,
                    'session_id', c.session_id,
                    'title', c.issued_session_title,
                    'member_name', c.issued_member_name,
                    'speaker_name', c.issued_speaker_name,
                    'area', s.area_of_expertise,
                    'accreditation', c.issued_accreditation,
                    'issued_at', c.issued_at,
                    'released_at', c.released_at,
                    'claimed_at', c.claimed_at,
                    'session_completed_at', c.session_completed_at,
                    'status', c.distribution_status,
                    'code', c.unique_verification_code,
                    'verified', true
                )
                ORDER BY c.issued_at DESC, c.certificate_id
            ),
            '[]'::jsonb
        )
        INTO v_claimed
        FROM public.issued_certificates c
        JOIN public.training_sessions s
            ON s.session_id = c.session_id
        WHERE c.user_id = v_uid
          AND c.distribution_status = 'ISSUED'
          AND c.released_at IS NOT NULL
          AND c.claimed_at IS NOT NULL
          AND EXISTS (
              SELECT 1
              FROM public.session_registrations r
              WHERE r.registration_id = c.registration_id
                AND r.user_id = c.user_id
                AND r.session_id = c.session_id
          );

    END IF;

    -- Replace the legacy certificate list without returning
    -- private PDF storage paths.

    v := jsonb_set(
        v,
        '{certificates}',
        v_claimed
    );

    -- Keep the displayed certificate count consistent with
    -- the member's claimed certificate collection.

    v := jsonb_set(
        v,
        '{stats,certificates}',
        to_jsonb(jsonb_array_length(v_claimed))
    );

    RETURN v;

END;
$function$;

COMMIT;