-- ============================================================
-- QUERY #126
-- Member Career Path Retrieval
-- Purpose: Retrieve Career Path nodes, stored progress,
-- prerequisites and associated training sessions.
-- Type: MODIFYING (when executed against a database)
--
-- The resulting RPC is read-only.
-- Existing dashboard functions remain unchanged.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Create the member-facing Career Path RPC.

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

    -- 2. Require an authenticated active member.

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
        RAISE EXCEPTION 'Active member account required.';
    END IF;

    -- 3. Retrieve mastery nodes and stored progress.

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(

                'node_id', n.node_id,

                'title', n.title,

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
                        WHEN 'Master' THEN 'Advanced'
                        ELSE n.mastery_tier::text
                    END,

                'description',
                    n.description,

                'prerequisite_node_id',
                    n.prerequisite_node_id,

                'required_completion_count',
                    n.required_completion_count,

                'status',
                    COALESCE(
                        p.status::text,
                        CASE
                            WHEN n.prerequisite_node_id IS NULL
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
                    (
                        n.prerequisite_node_id IS NULL
                        OR EXISTS (
                            SELECT 1
                            FROM public.member_skill_progress pp
                            WHERE pp.user_id = v_user_id
                              AND pp.node_id =
                                  n.prerequisite_node_id
                              AND pp.status = 'COMPLETED'
                              AND pp.progress_percentage = 100
                              AND pp.completed_at IS NOT NULL
                        )
                    ),

                -- 4. Retrieve associated training sessions.

                'sessions',
                    COALESCE(
                        (
                            SELECT jsonb_agg(
                                jsonb_build_object(

                                    'session_id',
                                        s.session_id,

                                    'title',
                                        s.title,

                                    'description',
                                        s.description,

                                    'speaker_name',
                                        s.speaker_name,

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

                                    'is_available',
                                        (
                                            s.session_status IN (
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
                                      AND r.registration_id IS NOT NULL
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
     AND p.user_id = v_user_id;

    -- 5. Return the member's Career Path.

    RETURN jsonb_build_object(
        'user_id', v_user_id,
        'nodes', v_nodes
    );

END;
$function$;

-- 6. Restrict RPC access.

REVOKE ALL PRIVILEGES
ON FUNCTION public.member_career_path()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION public.member_career_path()
TO authenticated;

COMMIT;
