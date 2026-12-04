
-- ============================================================
-- Member Career Path Retrieval
--
-- Provides mastery nodes, prerequisites, verified counts,
-- additional accomplishments and associated sessions.
--
-- Read-only RPC for authenticated active members.
-- Existing member dashboard functions remain unchanged.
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
            'Career Path verified attendance migration is required.';
    END IF;

END;
$career_dependencies$;

-- 2. Create the member-facing Career Path RPC.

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

-- 9. Restrict RPC access.

REVOKE ALL PRIVILEGES
ON FUNCTION public.member_career_path()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION public.member_career_path()
TO authenticated;

COMMIT;
