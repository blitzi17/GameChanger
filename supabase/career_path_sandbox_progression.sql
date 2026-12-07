-- Career Path Sandbox Progression
-- Development candidate. Not approved for deployment.
-- Sandbox qualification is separate from permanent mastery.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Server-controlled sandbox progression settings.

CREATE TABLE IF NOT EXISTS public.career_path_test_settings (
    singleton boolean PRIMARY KEY DEFAULT true
        CHECK (singleton IS TRUE),
    sandbox_progression_enabled boolean NOT NULL DEFAULT false
);

ALTER TABLE public.career_path_test_settings
ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES
ON TABLE public.career_path_test_settings
FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO public.career_path_test_settings (
    singleton,
    sandbox_progression_enabled
)
VALUES (true, false)
ON CONFLICT (singleton) DO NOTHING;

CREATE OR REPLACE FUNCTION
public.career_path_sandbox_progression_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
    SELECT COALESCE(
        (
            SELECT sandbox_progression_enabled
            FROM public.career_path_test_settings
            WHERE singleton IS TRUE
        ),
        false
    );
$function$;

REVOKE ALL PRIVILEGES
ON FUNCTION public.career_path_sandbox_progression_enabled()
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION
public.career_path_sandbox_qualifying_session_ids(
    p_user_id uuid,
    p_node_id uuid
)
RETURNS TABLE (
    session_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$

    SELECT DISTINCT s.session_id

    FROM public.training_sessions s

    JOIN public.career_nodes n
      ON n.node_id = s.node_id
     AND n.area_of_expertise =
         s.area_of_expertise

    JOIN public.session_registrations r
      ON r.session_id = s.session_id

    JOIN public.users u
      ON u.user_id = r.user_id

    JOIN public.zoom_meeting_completion_evidence e
      ON e.session_id = s.session_id
     AND e.zoom_meeting_id =
         s.zoom_meeting_id::text

    WHERE r.user_id = p_user_id
      AND s.node_id = p_node_id

      -- Require an active member account.
      AND u.role = 'MEMBER'
      AND u.account_status = 'Active'

      -- Require a completed session.
      AND s.session_status = 'Completed'
      AND s.scheduled_end <= now()

      -- Require actual meeting completion evidence.
      AND e.actual_end <= now()
      AND e.actual_duration_seconds > 0

      -- Require eligible attendance and registration.
      AND r.attendance_status = 'ATTENDED'

      AND r.payment_status IN (
          'FREE',
          'PAID',
          'WAIVED'
      )

      AND r.zoom_access_released IS TRUE

      -- Preserve existing Zoom payment eligibility rules.
      AND public.zoom_attendance_payment_eligible(
          r.registration_id
      ) IS TRUE

      -- Require verified sandbox payment evidence.
      AND r.payment_status = 'PAID'

      AND EXISTS (
          SELECT 1
          FROM public.payment_transactions pt
          WHERE pt.registration_id = r.registration_id
            AND pt.user_id = r.user_id
            AND pt.session_id = s.session_id
            AND pt.payment_provider = 'HITPAY'
            AND pt.is_sandbox IS TRUE
            AND pt.transaction_status = 'PAID'
            AND pt.checkout_state = 'CREATED'
            AND pt.reconciliation_required IS FALSE
            AND pt.gateway_verified_at IS NOT NULL
            AND pt.confirmed_at IS NOT NULL
            AND NULLIF(btrim(pt.gateway_request_id), '') IS NOT NULL
            AND NULLIF(btrim(pt.hitpay_reference_id), '') IS NOT NULL
            AND pt.hmac_signature ~ '^[0-9a-fA-F]{64}$'
            AND jsonb_typeof(pt.gateway_payload) = 'object'
            AND pt.payment_channel IS NOT NULL
            AND pt.amount > 0
            AND pt.amount::text NOT IN (
                'NaN', 'Infinity', '-Infinity'
            )
            AND pt.currency = 'PHP'
      )

      AND NOT EXISTS (
          SELECT 1
          FROM public.payment_transactions pt
          WHERE pt.user_id = r.user_id
            AND pt.session_id = s.session_id
            AND pt.payment_provider = 'HITPAY'
            AND (
                pt.reconciliation_required IS TRUE
                OR pt.checkout_state = 'REVIEW_REQUIRED'
            )
      )

      -- Exclude meetings requiring verification review.
      AND NOT EXISTS (
          SELECT 1
          FROM public.zoom_verified_meetings v

          WHERE v.session_id = s.session_id

            AND (
                v.lifecycle_status <> 'ACTIVE'

                OR v.zoom_meeting_id
                    IS DISTINCT FROM
                    s.zoom_meeting_id::text

                OR s.zoom_auto_created IS NOT TRUE
            )
      )

      -- Require verified attendance of at least 80%
      -- using the actual Zoom meeting duration.

      AND EXISTS (
          SELECT 1
          FROM public.attendance_logs l

          WHERE l.session_id = s.session_id
            AND l.user_id = r.user_id

            AND l.zoom_identity_verified IS TRUE
            AND l.zoom_duration_seconds IS NOT NULL
            AND l.meets_80_percent_threshold IS TRUE

            AND l.zoom_duration_seconds
                BETWEEN 0 AND e.actual_duration_seconds

            AND l.zoom_duration_seconds::numeric * 100
                >= e.actual_duration_seconds::numeric * 80

            AND NULLIF(
                btrim(l.zoom_user_email),
                ''
            ) IS NOT NULL
      );

$function$;

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_sandbox_qualifying_session_ids(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;


-- Calculate sandbox progress directly from verified evidence.
-- Never modify permanent member_skill_progress records.

CREATE OR REPLACE FUNCTION
public.career_path_sandbox_progress(
    p_user_id uuid,
    p_node_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_required integer;
    v_count integer := 0;
    v_enabled boolean;
    v_unlocked boolean := false;
BEGIN
    SELECT required_completion_count
    INTO v_required
    FROM public.career_nodes
    WHERE node_id = p_node_id;

    IF NOT FOUND OR v_required IS NULL
       OR v_required <= 0 THEN
        RAISE EXCEPTION 'Invalid Career Path node.';
    END IF;

    v_enabled :=
        public.career_path_sandbox_progression_enabled();

    v_unlocked :=
        v_enabled AND
        public.career_path_sandbox_prerequisite_met(
            p_user_id,
            p_node_id
        );

    IF v_unlocked THEN
        SELECT COUNT(*)::integer
        INTO v_count
        FROM public.career_path_sandbox_qualifying_session_ids(
            p_user_id,
            p_node_id
        );
    END IF;

    RETURN jsonb_build_object(
        'sandbox_progression_enabled', v_enabled,
        'sandbox_is_locked', NOT v_unlocked,
        'sandbox_is_completed',
            v_unlocked AND v_count >= v_required,
        'sandbox_qualifying_session_count', v_count,
        'sandbox_required_completion_count', v_required,
        'sandbox_progress_percentage',
            LEAST(
                100,
                ROUND(v_count::numeric * 100 / v_required, 2)
            ),
        'sandbox_remaining_qualifying_sessions',
            GREATEST(v_required - v_count, 0),
        'sandbox_additional_accomplishments',
            GREATEST(v_count - v_required, 0)
    );
END;
$function$;

REVOKE ALL PRIVILEGES
ON FUNCTION public.career_path_sandbox_progress(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;


-- Sandbox prerequisites remain separate from permanent mastery.

CREATE OR REPLACE FUNCTION
public.career_path_sandbox_prerequisite_met(
    p_user_id uuid,
    p_node_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_node public.career_nodes%ROWTYPE;
    v_count integer;
    v_child public.career_nodes%ROWTYPE;
    v_visited uuid[] := ARRAY[]::uuid[];
BEGIN
    IF NOT public.career_path_sandbox_progression_enabled()
    THEN
        RETURN false;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.users
        WHERE user_id = p_user_id
          AND role = 'MEMBER'
          AND account_status = 'Active'
    ) THEN
        RETURN false;
    END IF;

    SELECT *
    INTO v_node
    FROM public.career_nodes
    WHERE node_id = p_node_id;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    v_visited := array_append(v_visited, v_node.node_id);

    WHILE v_node.prerequisite_node_id IS NOT NULL LOOP

        v_child := v_node;

        SELECT *
        INTO v_node
        FROM public.career_nodes
        WHERE node_id = v_node.prerequisite_node_id;

        IF NOT FOUND THEN
            RETURN false;
        END IF;

        IF v_node.area_of_expertise
               IS DISTINCT FROM v_child.area_of_expertise
           OR NOT (
               (v_child.mastery_tier::text = 'Mid'
                AND v_node.mastery_tier::text = 'Entry')
               OR
               (v_child.mastery_tier::text = 'Master'
                AND v_node.mastery_tier::text = 'Mid')
           )
        THEN
            RETURN false;
        END IF;

        IF v_node.node_id = ANY(v_visited)
           OR v_node.required_completion_count IS NULL
           OR v_node.required_completion_count <= 0
        THEN
            RETURN false;
        END IF;

        v_visited := array_append(
            v_visited, v_node.node_id
        );

        SELECT COUNT(*)::integer
        INTO v_count
        FROM public.career_path_sandbox_qualifying_session_ids(
            p_user_id,
            v_node.node_id
        );

        IF v_count < v_node.required_completion_count THEN
            RETURN false;
        END IF;

    END LOOP;

    RETURN v_node.mastery_tier::text = 'Entry';
END;
$function$;

REVOKE ALL PRIVILEGES
ON FUNCTION
public.career_path_sandbox_prerequisite_met(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;


-- SANDBOX_MEMBER_RPC_INTEGRATION

CREATE OR REPLACE FUNCTION
public.member_career_path()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_nodes jsonb;
BEGIN

    -- 3. Require an authenticated active member.

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.users u

        WHERE u.user_id = v_user_id
          AND u.role = 'MEMBER'
          AND u.account_status = 'Active'
    ) THEN
        RAISE EXCEPTION
            'Active member account required.';
    END IF;

    -- 4. Retrieve mastery nodes and member progress.

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(

                'node_id',
                    n.node_id,

                'title',
                    n.title,

                'area_of_expertise',
                    n.area_of_expertise,

                'cluster_category',
                    n.cluster_category,

                'mastery_tier',
                    n.mastery_tier,

                'mastery_label',
                    CASE n.mastery_tier::text
                        WHEN 'Entry' THEN 'Entry'
                        WHEN 'Mid' THEN 'Intermediate'
                        WHEN 'Master' THEN 'Mastery'
                        ELSE n.mastery_tier::text
                    END,

                'description',
                    n.description,

                'prerequisite_node_id',
                    n.prerequisite_node_id,

                'sandbox_progress',
                    public.career_path_sandbox_progress(
                        v_user_id, n.node_id
                    ),

                'required_completion_count',
                    n.required_completion_count,

                -- Stored mastery progress.

                'status',
                    COALESCE(
                        p.status::text,
                        CASE
                            WHEN eligibility.prerequisite_met
                                THEN 'IN_PROGRESS'
                            ELSE 'LOCKED'
                        END
                    ),

                'progress_percentage',
                    COALESCE(
                        p.progress_percentage,
                        0
                    ),

                'unlocked_at',
                    p.unlocked_at,

                'completed_at',
                    p.completed_at,

                'prerequisite_met',
                    eligibility.prerequisite_met,

                'is_locked',
                    NOT eligibility.prerequisite_met,

                -- Verified attendance counts.

                'qualifying_session_count',
                    verified.qualifying_count,

                'mastery_session_count',
                    LEAST(
                        verified.qualifying_count,
                        n.required_completion_count
                    ),

                'remaining_qualifying_sessions',
                    GREATEST(
                        0,
                        n.required_completion_count -
                        verified.qualifying_count
                    ),

                'additional_accomplishments',
                    GREATEST(
                        0,
                        verified.qualifying_count -
                        n.required_completion_count
                    ),

                -- 5. Retrieve associated training sessions.
                -- Locked tiers remain visible for preview.

                'sessions',
                    COALESCE(
                        (
                            SELECT jsonb_agg(
                                jsonb_build_object(

                                    'session_id',
                                        s.session_id,

                                    'node_id',
                                        s.node_id,

                                    'title',
                                        s.title,

                                    'description',
                                        s.description,

                                    'speaker_name',
                                        s.speaker_name,

                                    'speaker_title',
                                        s.speaker_title,

                                    'scheduled_start',
                                        s.scheduled_start,

                                    'scheduled_end',
                                        s.scheduled_end,

                                    'duration_minutes',
                                        s.duration_minutes,

                                    'admission_fee',
                                        s.admission_fee,

                                    'capacity',
                                        s.capacity,

                                    'session_status',
                                        s.session_status,

                                    'is_registered',
                                        r.registration_id
                                            IS NOT NULL,

                                    'payment_status',
                                        r.payment_status,

                                    'attendance_status',
                                        r.attendance_status,

                                    'requires_payment',
                                        s.admission_fee > 0,

                                    'qualifies_for_sandbox_progress',
                                        CASE WHEN
                                            public.career_path_sandbox_prerequisite_met(
                                                v_user_id, n.node_id
                                            )
                                        THEN EXISTS (
                                            SELECT 1
                                            FROM public.career_path_sandbox_qualifying_session_ids(
                                                v_user_id, n.node_id
                                            ) q
                                            WHERE q.session_id = s.session_id
                                        )
                                        ELSE false END,

                                    'qualifies_for_mastery',
                                        s.session_id =
                                        ANY(verified.session_ids),

                                    'required_attendance_percentage',
                                        80,

                                    'prerequisite_met',
                                        eligibility.prerequisite_met,

                                    'is_available',
                                        (
                                            s.session_status IN (
                                                'Upcoming',
                                                'Live'
                                            )
                                            AND s.scheduled_end > now()
                                        ),

                                    -- Preliminary registration
                                    -- availability only.
                                    -- Final eligibility is enforced
                                    -- by registration/payment RPCs.

                                    'can_request_registration',
                                        (
                                            eligibility.prerequisite_met

                                            AND r.registration_id
                                                IS NULL

                                            AND s.session_status IN (
                                                'Upcoming',
                                                'Live'
                                            )

                                            AND s.scheduled_end > now()
                                        )

                                )

                                ORDER BY
                                    s.scheduled_start,
                                    s.session_id
                            )

                            FROM public.training_sessions s

                            LEFT JOIN
                                public.session_registrations r

                              ON r.session_id = s.session_id
                             AND r.user_id = v_user_id

                            WHERE s.node_id = n.node_id

                              AND s.area_of_expertise =
                                  n.area_of_expertise

                              AND (
                                  (
                                      s.session_status IN (
                                          'Upcoming',
                                          'Live'
                                      )

                                      AND s.scheduled_end > now()
                                  )

                                  OR (
                                      s.session_status = 'Completed'

                                      AND r.registration_id
                                          IS NOT NULL
                                  )
                              )
                        ),

                        '[]'::jsonb
                    )

            )

            ORDER BY
                n.area_of_expertise::text,

                CASE n.mastery_tier::text
                    WHEN 'Entry' THEN 1
                    WHEN 'Mid' THEN 2
                    WHEN 'Master' THEN 3
                    ELSE 4
                END

        ),

        '[]'::jsonb

    )
    INTO v_nodes

    FROM public.career_nodes n

    LEFT JOIN public.member_skill_progress p
      ON p.node_id = n.node_id
     AND p.user_id = v_user_id

    -- 6. Evaluate the mastery prerequisite.

    CROSS JOIN LATERAL (
        SELECT (
            n.prerequisite_node_id IS NULL

            OR EXISTS (
                SELECT 1

                FROM public.member_skill_progress pp

                JOIN public.career_nodes pn
                  ON pn.node_id = pp.node_id

                WHERE pp.user_id = v_user_id

                  AND pp.node_id =
                      n.prerequisite_node_id

                  AND pn.area_of_expertise =
                      n.area_of_expertise

                  AND pp.status = 'COMPLETED'
                  AND pp.progress_percentage = 100
                  AND pp.completed_at IS NOT NULL
            )
        ) AS prerequisite_met

    ) eligibility

    -- 7. Reuse the centralized attendance qualification.
    -- Sandbox-paid sessions are automatically excluded.

    CROSS JOIN LATERAL (
        SELECT

            COUNT(*)::integer AS qualifying_count,

            COALESCE(
                array_agg(q.session_id),
                ARRAY[]::uuid[]
            ) AS session_ids

        FROM public.career_path_qualifying_session_ids(
            v_user_id,
            n.node_id
        ) q

    ) verified;

    -- 8. Return the member's Career Path.

    RETURN jsonb_build_object(

        'user_id',
            v_user_id,

        'nodes',
            v_nodes

    );

END;
$function$;

CREATE OR REPLACE FUNCTION
public.member_career_path_session_details(
    p_node_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_user_id uuid := auth.uid();

    v_node public.career_nodes%ROWTYPE;
    v_progress public.member_skill_progress%ROWTYPE;

    v_qualifying_ids uuid[];
    v_count integer;

    v_prerequisite_met boolean;
    v_mastery_label text;

    v_sessions jsonb;
BEGIN

    -- 3. Require an authenticated active member.

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.users u

        WHERE u.user_id = v_user_id
          AND u.role = 'MEMBER'
          AND u.account_status = 'Active'
    ) THEN
        RAISE EXCEPTION
            'Active member account required.';
    END IF;

    IF p_node_id IS NULL THEN
        RAISE EXCEPTION
            'Career Path node ID is required.';
    END IF;

    -- 4. Retrieve the selected mastery node.

    SELECT *
    INTO v_node
    FROM public.career_nodes
    WHERE node_id = p_node_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Career Path node not found.';
    END IF;

    v_mastery_label :=
        CASE v_node.mastery_tier::text
            WHEN 'Entry' THEN 'Entry'
            WHEN 'Mid' THEN 'Intermediate'
            WHEN 'Master' THEN 'Mastery'
            ELSE v_node.mastery_tier::text
        END;

    -- 5. Retrieve stored member progress.

    SELECT *
    INTO v_progress
    FROM public.member_skill_progress

    WHERE user_id = v_user_id
      AND node_id = p_node_id;

    -- 6. Retrieve verified qualifying sessions.
    --
    -- The centralized qualification function handles:
    --   Verified attendance of at least 80%
    --   Eligible registration and payment
    --   Actual Zoom meeting completion
    --   Sandbox payment exclusion
    --   Distinct session contributions

    SELECT COALESCE(
        array_agg(q.session_id),
        ARRAY[]::uuid[]
    )
    INTO v_qualifying_ids

    FROM public.career_path_qualifying_session_ids(
        v_user_id,
        p_node_id
    ) q;

    v_count := cardinality(v_qualifying_ids);

    -- 7. Validate the preceding mastery tier.

    v_prerequisite_met :=
        v_node.prerequisite_node_id IS NULL

        OR EXISTS (
            SELECT 1

            FROM public.member_skill_progress p

            JOIN public.career_nodes n
              ON n.node_id = p.node_id

            WHERE p.user_id = v_user_id

              AND p.node_id =
                  v_node.prerequisite_node_id

              AND n.area_of_expertise =
                  v_node.area_of_expertise

              AND p.status = 'COMPLETED'
              AND p.progress_percentage = 100
              AND p.completed_at IS NOT NULL
        );

    -- 8. Retrieve visible training sessions.
    --
    -- Upcoming and live sessions remain visible for preview.
    -- Completed registered sessions remain in member history.
    -- Draft and cancelled sessions are excluded.

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(

                'session_id',
                    s.session_id,

                'node_id',
                    s.node_id,

                'title',
                    s.title,

                'description',
                    s.description,

                'area_of_expertise',
                    s.area_of_expertise,

                'mastery_tier',
                    v_node.mastery_tier,

                'mastery_label',
                    v_mastery_label,

                'speaker_name',
                    s.speaker_name,

                'speaker_title',
                    s.speaker_title,

                'scheduled_start',
                    s.scheduled_start,

                'scheduled_end',
                    s.scheduled_end,

                'duration_minutes',
                    s.duration_minutes,

                'session_status',
                    s.session_status,

                'admission_fee',
                    s.admission_fee,

                'capacity',
                    s.capacity,

                'requires_payment',
                    s.admission_fee > 0,

                'is_registered',
                    r.registration_id IS NOT NULL,

                'payment_status',
                    r.payment_status,

                'attendance_status',
                    r.attendance_status,

                'required_attendance_percentage',
                    80,

                'qualifies_for_sandbox_progress',
                    CASE WHEN
                        public.career_path_sandbox_prerequisite_met(
                            v_user_id, p_node_id
                        )
                    THEN EXISTS (
                        SELECT 1
                        FROM public.career_path_sandbox_qualifying_session_ids(
                            v_user_id, p_node_id
                        ) q
                        WHERE q.session_id = s.session_id
                    )
                    ELSE false END,

                'qualifies_for_mastery',
                    s.session_id =
                    ANY(v_qualifying_ids),

                'prerequisite_met',
                    v_prerequisite_met,

                'is_available',
                    (
                        s.session_status IN (
                            'Upcoming',
                            'Live'
                        )

                        AND s.scheduled_end > now()
                    ),

                -- Preliminary registration eligibility.
                -- Final eligibility remains enforced by
                -- the registration and payment RPCs.

                'can_request_registration',
                    (
                        v_prerequisite_met

                        AND r.registration_id IS NULL

                        AND s.session_status IN (
                            'Upcoming',
                            'Live'
                        )

                        AND s.scheduled_end > now()
                    )

            )

            ORDER BY
                s.scheduled_start,
                s.session_id

        ),

        '[]'::jsonb

    )
    INTO v_sessions

    FROM public.training_sessions s

    LEFT JOIN public.session_registrations r
      ON r.session_id = s.session_id
     AND r.user_id = v_user_id

    WHERE s.node_id = p_node_id

      AND s.area_of_expertise =
          v_node.area_of_expertise

      AND (
          (
              s.session_status IN (
                  'Upcoming',
                  'Live'
              )

              AND s.scheduled_end > now()
          )

          OR (
              s.session_status = 'Completed'

              AND r.registration_id IS NOT NULL
          )
      );

    -- 9. Return mastery and session details.
    -- Stored progress and current verified counts
    -- are returned separately.

    RETURN jsonb_build_object(

        'node_id',
            p_node_id,

        'title',
            v_node.title,

        'description',
            v_node.description,

        'area_of_expertise',
            v_node.area_of_expertise,

        'mastery_tier',
            v_node.mastery_tier,

        'mastery_label',
            v_mastery_label,

        'prerequisite_node_id',
            v_node.prerequisite_node_id,

        'sandbox_progress',
            public.career_path_sandbox_progress(
                v_user_id, p_node_id
            ),

        'required_completion_count',
            v_node.required_completion_count,

        'status',
            COALESCE(
                v_progress.status::text,
                CASE
                    WHEN v_prerequisite_met
                        THEN 'IN_PROGRESS'
                    ELSE 'LOCKED'
                END
            ),

        'progress_percentage',
            COALESCE(
                v_progress.progress_percentage,
                0
            ),

        'unlocked_at',
            v_progress.unlocked_at,

        'completed_at',
            v_progress.completed_at,

        'qualifying_session_count',
            v_count,

        'mastery_session_count',
            LEAST(
                v_count,
                v_node.required_completion_count
            ),

        'remaining_qualifying_sessions',
            GREATEST(
                0,
                v_node.required_completion_count -
                v_count
            ),

        'additional_accomplishments',
            GREATEST(
                0,
                v_count -
                v_node.required_completion_count
            ),

        'prerequisite_met',
            v_prerequisite_met,

        'is_locked',
            NOT v_prerequisite_met,

        'required_attendance_percentage',
            80,

        'sessions',
            v_sessions

    );

END;
$function$;


REVOKE ALL PRIVILEGES
ON FUNCTION public.member_career_path()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION public.member_career_path()
TO authenticated;

REVOKE ALL PRIVILEGES
ON FUNCTION public.member_career_path_session_details(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION public.member_career_path_session_details(uuid)
TO authenticated;

COMMIT;
