
-- ============================================================
-- Career Path Security and Access Protection
--
-- Protects Career Path nodes and member skill progress.
-- Removes unauthorized table and column permissions.
-- Validates internal and member-facing RPC permissions.
-- Enforces mastery configuration integrity.
--
-- Existing payment, session, attendance and Zoom
-- functions are not rewritten.
--
-- REVIEW CANDIDATE - NOT APPROVED FOR DEPLOYMENT
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Enable Row Level Security.

ALTER TABLE public.career_nodes
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.member_skill_progress
ENABLE ROW LEVEL SECURITY;

-- 2. Remove direct client table permissions.

REVOKE ALL PRIVILEGES
ON TABLE
    public.career_nodes,
    public.member_skill_progress
FROM PUBLIC, anon, authenticated, service_role;

-- 3. Remove explicit column-level permissions.

DO $career_column_security$
DECLARE
    v_table text;
    v_columns text;
BEGIN

    FOREACH v_table IN ARRAY ARRAY[
        'career_nodes',
        'member_skill_progress'
    ]
    LOOP

        SELECT string_agg(
            quote_ident(a.attname),
            ', ' ORDER BY a.attnum
        )
        INTO v_columns

        FROM pg_attribute a

        WHERE a.attrelid =
            format('public.%I', v_table)::regclass

          AND a.attnum > 0

          AND NOT a.attisdropped;

        IF v_columns IS NULL THEN

            RAISE EXCEPTION
                'No columns found for Career Path table: %',
                v_table;

        END IF;

        EXECUTE format(
            'REVOKE ALL PRIVILEGES (%s)
             ON TABLE public.%I
             FROM PUBLIC, anon, authenticated, service_role',
            v_columns,
            v_table
        );

    END LOOP;

END;
$career_column_security$;

-- 4. Preserve trusted backend access.

GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE
    public.career_nodes,
    public.member_skill_progress
TO service_role;

-- 5. Prevent duplicate expertise-tier configurations.

ALTER TABLE public.career_nodes
ADD CONSTRAINT uq_career_path_area_tier
UNIQUE (
    area_of_expertise,
    mastery_tier
);

-- 6. Prevent self-referencing prerequisites.

ALTER TABLE public.career_nodes
ADD CONSTRAINT chk_career_path_self_prerequisite
CHECK (
    prerequisite_node_id IS NULL

    OR prerequisite_node_id <> node_id
);

-- 7. Validate mastery configuration integrity.

DO $career_integrity$
BEGIN

    IF (
        SELECT count(*)
        FROM public.career_nodes
    ) <> 18 THEN

        RAISE EXCEPTION
            'Career Path must contain exactly 18 mastery nodes.';

    END IF;

    IF EXISTS (
        SELECT 1

        FROM public.career_nodes n

        LEFT JOIN public.career_nodes p
          ON p.node_id = n.prerequisite_node_id

        WHERE (
            CASE n.mastery_tier::text

                WHEN 'Entry' THEN
                    n.required_completion_count = 10

                    AND n.prerequisite_node_id IS NULL

                WHEN 'Mid' THEN
                    n.required_completion_count = 15

                    AND p.node_id IS NOT NULL

                    AND p.mastery_tier::text = 'Entry'

                    AND p.area_of_expertise =
                        n.area_of_expertise

                WHEN 'Master' THEN
                    n.required_completion_count = 20

                    AND p.node_id IS NOT NULL

                    AND p.mastery_tier::text = 'Mid'

                    AND p.area_of_expertise =
                        n.area_of_expertise

                ELSE false

            END
        ) IS DISTINCT FROM true
    ) THEN

        RAISE EXCEPTION
            'Invalid Career Path mastery configuration.';

    END IF;

    IF (
        SELECT sum(required_completion_count)
        FROM public.career_nodes
    ) IS DISTINCT FROM 270::bigint THEN

        RAISE EXCEPTION
            'Career Path must require 270 total session completions.';

    END IF;

END;
$career_integrity$;

-- 8. Restrict internal function execution.

REVOKE ALL PRIVILEGES
ON FUNCTION

public.career_path_apply_progress(uuid, uuid, integer),

public.career_path_qualifying_session_ids(uuid, uuid),

public.career_path_count_qualifying_sessions(uuid, uuid),

public.career_path_prerequisite_met(uuid, uuid),

public.career_path_require_prerequisite(uuid, uuid),

public.career_path_auto_initialize_member(),

public.career_path_protect_session_assignment(),

public.career_path_guard_registration(),

public.career_path_guard_payment(),

public.career_path_protect_session_publishing()

FROM PUBLIC, anon, authenticated, service_role;

-- 9. Preserve trusted backend functions.

REVOKE ALL PRIVILEGES
ON FUNCTION

public.career_path_initialize_member(uuid),

public.career_path_refresh_progress(uuid, uuid),

public.career_path_sync_session_progress(uuid)

FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION

public.career_path_initialize_member(uuid),

public.career_path_refresh_progress(uuid, uuid),

public.career_path_sync_session_progress(uuid)

TO service_role;

-- 10. Preserve authorized member-facing RPCs.

REVOKE ALL PRIVILEGES
ON FUNCTION

public.member_career_path(),

public.member_career_path_session_details(uuid)

FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION

public.member_career_path(),

public.member_career_path_session_details(uuid)

TO authenticated;

-- 11. Validate effective table and column permissions.

DO $career_security$
DECLARE
    v_role text;
    v_table text;
    v_privilege text;
BEGIN

    FOREACH v_role IN ARRAY ARRAY[
        'anon',
        'authenticated'
    ]
    LOOP

        FOREACH v_table IN ARRAY ARRAY[
            'public.career_nodes',
            'public.member_skill_progress'
        ]
        LOOP

            -- Validate table-level permissions.

            FOREACH v_privilege IN ARRAY ARRAY[
                'SELECT',
                'INSERT',
                'UPDATE',
                'DELETE',
                'TRUNCATE',
                'REFERENCES',
                'TRIGGER',
                'MAINTAIN'
            ]
            LOOP

                IF has_table_privilege(
                    v_role,
                    v_table,
                    v_privilege
                ) THEN

                    RAISE EXCEPTION
                        'Unexpected table permission: % on % for %',
                        v_privilege,
                        v_table,
                        v_role;

                END IF;

            END LOOP;

            -- Validate effective column-level permissions.

            FOREACH v_privilege IN ARRAY ARRAY[
                'SELECT',
                'INSERT',
                'UPDATE',
                'REFERENCES'
            ]
            LOOP

                IF has_any_column_privilege(
                    v_role,
                    v_table,
                    v_privilege
                ) THEN

                    RAISE EXCEPTION
                        'Unexpected column permission: % on % for %',
                        v_privilege,
                        v_table,
                        v_role;

                END IF;

            END LOOP;

        END LOOP;

    END LOOP;

END;
$career_security$;

-- 11a. Validate trusted backend table permissions.

DO $career_service_role_security$
DECLARE
    v_table text;
    v_privilege text;
    v_expected boolean;
BEGIN
    FOREACH v_table IN ARRAY ARRAY[
        'public.career_nodes',
        'public.member_skill_progress'
    ]
    LOOP

        FOREACH v_privilege IN ARRAY ARRAY[
            'SELECT',
            'INSERT',
            'UPDATE',
            'DELETE',
            'TRUNCATE',
            'REFERENCES',
            'TRIGGER',
            'MAINTAIN'
        ]
        LOOP

            v_expected := v_privilege IN (
                'SELECT',
                'INSERT',
                'UPDATE',
                'DELETE'
            );

            IF has_table_privilege(
                'service_role',
                v_table,
                v_privilege
            ) IS DISTINCT FROM v_expected THEN

                RAISE EXCEPTION
                    'Unexpected service role permission: % on %',
                    v_privilege,
                    v_table;

            END IF;

        END LOOP;

        FOREACH v_privilege IN ARRAY ARRAY[
            'SELECT',
            'INSERT',
            'UPDATE',
            'REFERENCES'
        ]
        LOOP

            v_expected := v_privilege IN (
                'SELECT',
                'INSERT',
                'UPDATE'
            );

            IF has_any_column_privilege(
                'service_role',
                v_table,
                v_privilege
            ) IS DISTINCT FROM v_expected THEN

                RAISE EXCEPTION
                    'Unexpected service role column permission: % on %',
                    v_privilege,
                    v_table;

            END IF;

        END LOOP;

    END LOOP;

END;
$career_service_role_security$;

-- 12. Validate effective function permissions.

DO $career_function_security$
DECLARE
    v_role text;
    v_function text;
    v_expected boolean;
BEGIN

    -- Internal functions must not be directly executable
    -- by ordinary clients or service_role.

    FOREACH v_function IN ARRAY ARRAY[

        'public.career_path_apply_progress(uuid,uuid,integer)',

        'public.career_path_qualifying_session_ids(uuid,uuid)',

        'public.career_path_count_qualifying_sessions(uuid,uuid)',

        'public.career_path_prerequisite_met(uuid,uuid)',

        'public.career_path_require_prerequisite(uuid,uuid)',

        'public.career_path_auto_initialize_member()',

        'public.career_path_protect_session_assignment()',

        'public.career_path_guard_registration()',

        'public.career_path_guard_payment()',

        'public.career_path_protect_session_publishing()'

    ]
    LOOP

        FOREACH v_role IN ARRAY ARRAY[
            'anon',
            'authenticated',
            'service_role'
        ]
        LOOP

            IF has_function_privilege(
                v_role,
                v_function,
                'EXECUTE'
            ) THEN

                RAISE EXCEPTION
                    'Unexpected internal function access: % for %',
                    v_function,
                    v_role;

            END IF;

        END LOOP;

    END LOOP;

    -- Trusted backend functions.

    FOREACH v_function IN ARRAY ARRAY[

        'public.career_path_initialize_member(uuid)',

        'public.career_path_refresh_progress(uuid,uuid)',

        'public.career_path_sync_session_progress(uuid)'

    ]
    LOOP

        FOREACH v_role IN ARRAY ARRAY[
            'anon',
            'authenticated',
            'service_role'
        ]
        LOOP

            v_expected := v_role = 'service_role';

            IF has_function_privilege(
                v_role,
                v_function,
                'EXECUTE'
            ) IS DISTINCT FROM v_expected THEN

                RAISE EXCEPTION
                    'Unexpected backend function access: % for %',
                    v_function,
                    v_role;

            END IF;

        END LOOP;

    END LOOP;

    -- Member-facing functions.

    FOREACH v_function IN ARRAY ARRAY[

        'public.member_career_path()',

        'public.member_career_path_session_details(uuid)'

    ]
    LOOP

        FOREACH v_role IN ARRAY ARRAY[
            'anon',
            'authenticated',
            'service_role'
        ]
        LOOP

            v_expected := v_role = 'authenticated';

            IF has_function_privilege(
                v_role,
                v_function,
                'EXECUTE'
            ) IS DISTINCT FROM v_expected THEN

                RAISE EXCEPTION
                    'Unexpected member RPC access: % for %',
                    v_function,
                    v_role;

            END IF;

        END LOOP;

    END LOOP;

END;
$career_function_security$;

-- 13. Verify Row Level Security.

DO $career_rls$
BEGIN

    IF (
        SELECT count(*)

        FROM pg_class c

        JOIN pg_namespace n
          ON n.oid = c.relnamespace

        WHERE n.nspname = 'public'

          AND c.relname IN (
              'career_nodes',
              'member_skill_progress'
          )

          AND c.relrowsecurity IS TRUE
    ) <> 2 THEN

        RAISE EXCEPTION
            'Career Path Row Level Security validation failed.';

    END IF;

END;
$career_rls$;

COMMIT;
