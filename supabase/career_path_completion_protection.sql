
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ============================================================
-- SF-003: Enforce attendance-based session completion
-- ============================================================

-- 1. Verify required dependencies.

DO $preflight$
BEGIN
    IF to_regprocedure(
        'public.admin_save_session(uuid,jsonb)'
    ) IS NULL
       OR to_regprocedure(
        'public.admin_set_session_status(uuid,text)'
    ) IS NULL
       OR to_regprocedure(
        'public.admin_sync_attendance(uuid)'
    ) IS NULL
       OR to_regprocedure(
        'public.career_path_protect_session_lifecycle()'
    ) IS NULL
    THEN
        RAISE EXCEPTION
            'Required completion protection dependencies are missing.';
    END IF;
END;
$preflight$;

-- 2. Preserve existing function metadata.

CREATE TEMP TABLE cp_completion_metadata
ON COMMIT DROP AS
SELECT
    p.oid,
    p.proname,
    p.proowner,
    p.proacl,
    p.prosecdef,
    p.proconfig,
    p.provolatile,
    pg_get_functiondef(p.oid) AS original_definition
FROM pg_proc p
WHERE p.oid IN (
    'public.admin_save_session(uuid,jsonb)'::regprocedure,
    'public.admin_set_session_status(uuid,text)'::regprocedure,
    'public.admin_sync_attendance(uuid)'::regprocedure
);

-- 3. Extend the existing administrator completion guards.

DO $correction$
DECLARE
    v_function record;
    v_definition text;
    v_pattern text;
    v_matches integer;
    v_old_message constant text :=
        'Complete this verified Zoom session through attendance synchronization.';
    v_new_message constant text :=
        'Complete this session through attendance synchronization.';
BEGIN

    IF (
        SELECT count(*)
        FROM cp_completion_metadata
    ) <> 3 THEN
        RAISE EXCEPTION
            'Unexpected completion function count.';
    END IF;

    v_pattern := $pattern$[[:space:]]+AND[[:space:]]+EXISTS[[:space:]]*\([[:space:]]*SELECT[[:space:]]+1[[:space:]]+FROM[[:space:]]+public\.zoom_verified_meetings[[:space:]]+v[[:space:]]+WHERE[[:space:]]+v\.session_id[[:space:]]*=[[:space:]]*p_id[[:space:]]*\)$pattern$;

    FOR v_function IN
        SELECT *
        FROM cp_completion_metadata
        WHERE proname IN (
            'admin_save_session',
            'admin_set_session_status'
        )
        ORDER BY proname
    LOOP

        v_definition := v_function.original_definition;

        SELECT count(*)
        INTO v_matches
        FROM regexp_matches(
            v_definition,
            v_pattern,
            'gi'
        );

        IF v_matches <> 1 THEN
            RAISE EXCEPTION
                'Expected one completion guard in %, found %.',
                v_function.proname,
                v_matches;
        END IF;

        IF (
            length(v_definition)
            - length(
                replace(
                    v_definition,
                    v_old_message,
                    ''
                )
            )
        ) / length(v_old_message) <> 1
        THEN
            RAISE EXCEPTION
                'Unexpected completion message definition: %',
                v_function.proname;
        END IF;

        v_definition := regexp_replace(
            v_definition,
            v_pattern,
            '',
            'i'
        );

        v_definition := replace(
            v_definition,
            v_old_message,
            v_new_message
        );

        EXECUTE v_definition;

        RAISE NOTICE
            'Completion protection extended: %',
            v_function.proname;

    END LOOP;

END;
$correction$;

-- 4. Verify function security metadata.

DO $validation$
BEGIN

    IF EXISTS (
        SELECT 1
        FROM cp_completion_metadata m
        LEFT JOIN pg_proc p ON p.oid = m.oid
        WHERE p.oid IS NULL
           OR p.proowner IS DISTINCT FROM m.proowner
           OR p.proacl IS DISTINCT FROM m.proacl
           OR p.prosecdef IS DISTINCT FROM m.prosecdef
           OR p.proconfig IS DISTINCT FROM m.proconfig
           OR p.provolatile IS DISTINCT FROM m.provolatile
    ) THEN
        RAISE EXCEPTION
            'Function security metadata changed unexpectedly.';
    END IF;

    -- Attendance synchronization must remain unchanged.

    IF EXISTS (
        SELECT 1
        FROM cp_completion_metadata m
        WHERE m.proname = 'admin_sync_attendance'
          AND pg_get_functiondef(m.oid)
              IS DISTINCT FROM m.original_definition
    ) THEN
        RAISE EXCEPTION
            'Attendance synchronization definition changed.';
    END IF;

    -- Confirm both administrator functions were modified.

    IF (
        SELECT count(*)
        FROM cp_completion_metadata m
        WHERE m.proname IN (
            'admin_save_session',
            'admin_set_session_status'
        )
          AND pg_get_functiondef(m.oid)
              IS DISTINCT FROM m.original_definition
          AND strpos(
              pg_get_functiondef(m.oid),
              'Complete this session through attendance synchronization.'
          ) > 0
    ) <> 2 THEN
        RAISE EXCEPTION
            'Administrator completion protection validation failed.';
    END IF;

    RAISE NOTICE
        'Administrator completion protection validated.';

    RAISE NOTICE
        'Function ownership and permissions preserved.';

    RAISE NOTICE
        'Attendance synchronization remains unchanged.';

END;
$validation$;

SET CONSTRAINTS ALL IMMEDIATE;

COMMIT;
