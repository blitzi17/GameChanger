
-- ============================================================
-- Career Path Admin Integration
--
-- Extends existing admin session management with
-- Career Path mastery tier assignments.
--
-- Preserves existing Zoom, HitPay, attendance,
-- analytics and administrative workflows.
--
-- REVIEW CANDIDATE - NOT APPROVED FOR DEPLOYMENT
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Verify required Career Path dependencies.

DO $dependencies$
BEGIN

    IF to_regclass('public.career_nodes') IS NULL THEN

        RAISE EXCEPTION
            'Career Path nodes table is missing.';

    END IF;

    IF to_regprocedure(
        'public.career_path_protect_session_assignment()'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Career Path assignment protection is required.';

    END IF;

    IF to_regprocedure(
        'public.career_path_protect_session_publishing()'
    ) IS NULL THEN

        RAISE EXCEPTION
            'Career Path publishing protection is required.';

    END IF;

    IF (
        SELECT count(*)
        FROM public.career_nodes
    ) <> 18 THEN

        RAISE EXCEPTION
            'Career Path mastery nodes are not initialized.';

    END IF;

END;
$dependencies$;

-- 2. Extend admin_save_session().
--
-- Missing node_id during editing preserves
-- the existing assignment.
--
-- Explicit null or an empty node_id requests
-- removal, subject to assignment protection.

DO $admin_save_integration$
DECLARE

    v_definition text;
    v_original text;
    v_replacement text;

BEGIN

    SELECT pg_get_functiondef(
        'public.admin_save_session(uuid,jsonb)'::regprocedure
    )
    INTO v_definition;

    IF md5(v_definition) IS DISTINCT FROM
        'b3f91f8ad3f1eb9c9e143d9d38ee382c'
    THEN

        RAISE EXCEPTION
            'Unexpected admin_save_session baseline. Review before integration.';

    END IF;

    -- Add node_id to session creation.

    v_original :=
        'created_by_admin_id, title, description, area_of_expertise, session_type,';

    v_replacement :=
        'created_by_admin_id, title, description, area_of_expertise, session_type, node_id,';

    IF (
        length(v_definition)
        - length(replace(v_definition, v_original, ''))
    ) <> length(v_original) THEN

        RAISE EXCEPTION
            'Unexpected session INSERT column structure.';

    END IF;

    v_definition := replace(
        v_definition,
        v_original,
        v_replacement
    );

    -- Add the selected node to INSERT values.

    v_original := $old$
(p_data ->> 'area')::public.expertise_area_enum, nullif(p_data ->> 'type', ''),
$old$;

    v_original := trim(
        both chr(10) from v_original
    );

    v_replacement := $new$
(p_data ->> 'area')::public.expertise_area_enum, nullif(p_data ->> 'type', ''),
      nullif(trim(p_data ->> 'node_id'), '')::uuid,
$new$;

    v_replacement := trim(
        both chr(10) from v_replacement
    );

    IF (
        length(v_definition)
        - length(replace(v_definition, v_original, ''))
    ) <> length(v_original) THEN

        RAISE EXCEPTION
            'Unexpected session INSERT value structure.';

    END IF;

    v_definition := replace(
        v_definition,
        v_original,
        v_replacement
    );

    -- Support assignment changes during editing.
    --
    -- The existing session row lock is preserved.
    -- Career Path triggers validate assignment changes.

    v_original := $old$
area_of_expertise  = coalesce(nullif(p_data ->> 'area', '')::public.expertise_area_enum, area_of_expertise),
$old$;

    v_original := trim(
        both chr(10) from v_original
    );

    v_replacement := v_original || $new$

         node_id = CASE
             WHEN p_data ? 'node_id'
             THEN nullif(trim(p_data ->> 'node_id'), '')::uuid
             ELSE o.node_id
         END,
$new$;

    v_replacement := trim(
        trailing chr(10) from v_replacement
    );

    IF (
        length(v_definition)
        - length(replace(v_definition, v_original, ''))
    ) <> length(v_original) THEN

        RAISE EXCEPTION
            'Unexpected session UPDATE structure.';

    END IF;

    v_definition := replace(
        v_definition,
        v_original,
        v_replacement
    );

    EXECUTE v_definition;

END;
$admin_save_integration$;

-- 3. Extend admin_dashboard().
--
-- Existing dashboard response fields remain intact.
-- Adds mastery configuration and session assignment
-- information for the existing Manage Session UI.

DO $admin_dashboard_integration$
DECLARE

    v_definition text;
    v_original text;
    v_replacement text;

BEGIN

    SELECT pg_get_functiondef(
        'public.admin_dashboard()'::regprocedure
    )
    INTO v_definition;

    IF md5(v_definition) IS DISTINCT FROM
        '0d3715939917d6b80c162e94eb20e9bb'
    THEN

        RAISE EXCEPTION
            'Unexpected admin_dashboard baseline. Review before integration.';

    END IF;

    -- Add available mastery nodes to the dashboard.

    v_original := $old$
return jsonb_build_object(
$old$;

    v_original := trim(
        both chr(10) from v_original
    );

    v_replacement := v_original || $new$

    'career_path_nodes', coalesce((
        SELECT jsonb_agg(
            jsonb_build_object(
                'node_id', n.node_id,
                'title', n.title,
                'area', n.area_of_expertise,
                'mastery_tier', n.mastery_tier,
                'mastery_label',
                    CASE n.mastery_tier::text
                        WHEN 'Entry' THEN 'Entry'
                        WHEN 'Mid' THEN 'Intermediate'
                        WHEN 'Master' THEN 'Mastery'
                    END,
                'required_completion_count',
                    n.required_completion_count,
                'prerequisite_node_id',
                    n.prerequisite_node_id
            )
            ORDER BY
                n.area_of_expertise,
                CASE n.mastery_tier::text
                    WHEN 'Entry' THEN 1
                    WHEN 'Mid' THEN 2
                    WHEN 'Master' THEN 3
                    ELSE 4
                END
        )
        FROM public.career_nodes n
    ), '[]'::jsonb),
$new$;

    IF (
        length(v_definition)
        - length(replace(v_definition, v_original, ''))
    ) <> length(v_original) THEN

        RAISE EXCEPTION
            'Unexpected admin dashboard response structure.';

    END IF;

    v_definition := replace(
        v_definition,
        v_original,
        v_replacement
    );

    -- Add assignment information to session objects.

    v_original := $old$
'area', s.area_of_expertise, 'type', s.session_type,
$old$;

    v_original := trim(
        both chr(10) from v_original
    );

    v_replacement := v_original || $new$

               'node_id', s.node_id,

               'mastery_tier', (
                   SELECT n.mastery_tier
                   FROM public.career_nodes n
                   WHERE n.node_id = s.node_id
               ),

               'mastery_label', (
                   SELECT CASE n.mastery_tier::text
                       WHEN 'Entry' THEN 'Entry'
                       WHEN 'Mid' THEN 'Intermediate'
                       WHEN 'Master' THEN 'Mastery'
                   END
                   FROM public.career_nodes n
                   WHERE n.node_id = s.node_id
               ),

               'career_path_assigned',
                   s.node_id IS NOT NULL,

               'pending_payment_transactions', (
                   SELECT count(*)
                   FROM public.payment_transactions t
                   WHERE t.session_id = s.session_id
                     AND t.transaction_status = 'PENDING_PAYMENT'
               ),

               'career_path_assignment_editable',
                   (
                       s.session_status IN ('Draft', 'Upcoming')

                       AND (
                           s.session_status = 'Draft'

                           OR (
                               isfinite(s.scheduled_start)
                               AND s.scheduled_start > now()
                           )
                       )

                       AND NOT EXISTS (
                           SELECT 1
                           FROM public.session_registrations r
                           WHERE r.session_id = s.session_id
                       )

                       AND NOT EXISTS (
                           SELECT 1
                           FROM public.payment_transactions t

                           WHERE t.session_id = s.session_id

                             AND (
                                 t.transaction_status::text
                                     NOT IN ('FAILED', 'CANCELLED')

                                 OR t.registration_id IS NOT NULL

                                 OR t.reconciliation_required
                                     IS DISTINCT FROM false

                                 OR t.reconciliation_reason
                                     IS NOT NULL

                                 OR t.reconciliation_requested_at
                                     IS NOT NULL

                                 OR t.checkout_state
                                     IS DISTINCT FROM 'NOT_STARTED'

                                 OR t.checkout_claimed_at
                                     IS NOT NULL

                                 OR t.gateway_request_id
                                     IS NOT NULL

                                 OR t.gateway_checkout_url
                                     IS NOT NULL

                                 OR t.gateway_verified_at
                                     IS NOT NULL

                                 OR t.hitpay_reference_id
                                     IS NOT NULL

                                 OR t.hmac_signature
                                     IS NOT NULL

                                 OR t.gateway_payload
                                     IS NOT NULL

                                 OR t.confirmed_at
                                     IS NOT NULL
                             )
                       )
                   ),
$new$;

    IF (
        length(v_definition)
        - length(replace(v_definition, v_original, ''))
    ) <> length(v_original) THEN

        RAISE EXCEPTION
            'Unexpected admin session response structure.';

    END IF;

    v_definition := replace(
        v_definition,
        v_original,
        v_replacement
    );

    EXECUTE v_definition;

END;
$admin_dashboard_integration$;

-- 4. Verify that admin_set_session_status()
-- remains unchanged.

DO $status_protection$
BEGIN

    IF md5(
        pg_get_functiondef(
            'public.admin_set_session_status(uuid,text)'::regprocedure
        )
    ) IS DISTINCT FROM
        '34eeeee31a59da9ab742a33aacd8103e'
    THEN

        RAISE EXCEPTION
            'Existing session status protection has changed.';

    END IF;

END;
$status_protection$;

-- 5. Verify admin RPC ownership and permissions.

DO $admin_security$
DECLARE

    v_function text;

BEGIN

    FOREACH v_function IN ARRAY ARRAY[

        'public.admin_save_session(uuid,jsonb)',

        'public.admin_dashboard()',

        'public.admin_set_session_status(uuid,text)'

    ]
    LOOP

        IF NOT EXISTS (
            SELECT 1
            FROM pg_proc p

            WHERE p.oid = v_function::regprocedure

              AND p.prosecdef IS TRUE

              AND pg_get_userbyid(p.proowner) = 'postgres'
        ) THEN

            RAISE EXCEPTION
                'Unexpected admin RPC ownership or security: %',
                v_function;

        END IF;

        IF has_function_privilege(
            'anon',
            v_function,
            'EXECUTE'
        ) THEN

            RAISE EXCEPTION
                'Unexpected anonymous admin RPC access: %',
                v_function;

        END IF;

        IF NOT has_function_privilege(
            'authenticated',
            v_function,
            'EXECUTE'
        ) THEN

            RAISE EXCEPTION
                'Authenticated admin RPC access is missing: %',
                v_function;

        END IF;

        IF NOT has_function_privilege(
            'service_role',
            v_function,
            'EXECUTE'
        ) THEN

            RAISE EXCEPTION
                'Trusted backend RPC access is missing: %',
                v_function;

        END IF;

    END LOOP;

END;
$admin_security$;

COMMIT;
