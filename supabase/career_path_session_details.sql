
-- ============================================================
-- Career Path Session Details
--
-- Retrieves training sessions associated with a mastery tier.
-- Provides verified counts, additional accomplishments,
-- stored progress and preliminary registration eligibility.
--
-- Reuses the centralized verified attendance engine.
-- Does not redefine attendance qualification functions.
--
-- Read-only RPC for authenticated active members.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Validate required dependencies.

DO $career_dependencies$
BEGIN

    IF to_regprocedure(
        'public.career_path_qualifying_session_ids(uuid,uuid)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Career Path verified session retrieval is required.';
    END IF;

    IF to_regprocedure(
        'public.career_path_count_qualifying_sessions(uuid,uuid)'
    ) IS NULL THEN
        RAISE EXCEPTION
            'Career Path verified attendance counter is required.';
    END IF;

END;
$career_dependencies$;

-- 2. Create the member-facing session details RPC.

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

-- 10. Restrict RPC access.
-- Members can retrieve only their own Career Path details.

REVOKE ALL PRIVILEGES
ON FUNCTION
public.member_career_path_session_details(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION
public.member_career_path_session_details(uuid)
TO authenticated;

COMMIT;
