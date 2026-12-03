
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ============================================================
-- SF-003: Session lifecycle protection
-- ============================================================

-- 1. Verify required dependencies.

DO $preflight$
BEGIN
    IF to_regclass('public.training_sessions') IS NULL
       OR to_regclass(
           'public.zoom_meeting_completion_evidence'
       ) IS NULL
       OR to_regclass(
           'public.zoom_verified_meetings'
       ) IS NULL
       OR to_regclass(
           'public.zoom_meeting_creation_claims'
       ) IS NULL
       OR to_regclass('public.attendance_logs') IS NULL
       OR to_regprocedure(
           'public.admin_sync_attendance(uuid)'
       ) IS NULL
       OR to_regprocedure(
           'public.admin_save_session(uuid,jsonb)'
       ) IS NULL
       OR to_regprocedure(
           'public.admin_set_session_status(uuid,text)'
       ) IS NULL
    THEN
        RAISE EXCEPTION
            'Required session lifecycle dependencies are missing.';
    END IF;
END;
$preflight$;

-- 2. Centralized session lifecycle protection.

CREATE OR REPLACE FUNCTION
public.career_path_protect_session_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN

    -- New sessions may only begin as Draft or Upcoming.

    IF TG_OP = 'INSERT' THEN

        IF NEW.session_status NOT IN (
            'Draft',
            'Upcoming'
        ) THEN
            RAISE EXCEPTION
                'New sessions must begin as Draft or Upcoming.';
        END IF;

        IF NEW.session_status = 'Upcoming'
           AND (
               NEW.scheduled_start IS NULL
               OR NEW.scheduled_end IS NULL
               OR NOT isfinite(NEW.scheduled_start)
               OR NOT isfinite(NEW.scheduled_end)
               OR NEW.scheduled_start <= now()
               OR NEW.scheduled_end <= NEW.scheduled_start
           )
        THEN
            RAISE EXCEPTION
                'Publishing requires a valid future session schedule.';
        END IF;

        RETURN NEW;

    END IF;

    -- Preserve ordinary same-status updates.
    -- Existing assignment, payment and Zoom protections
    -- remain independently enforced.

    IF NEW.session_status IS NOT DISTINCT FROM
       OLD.session_status
    THEN
        RETURN NEW;
    END IF;

    -- Completed and Cancelled are terminal statuses.

    IF OLD.session_status IN (
        'Completed',
        'Cancelled'
    ) THEN
        RAISE EXCEPTION
            'Completed or cancelled sessions cannot change status.';
    END IF;

    -- Draft sessions may only transition to Upcoming.

    IF OLD.session_status = 'Draft' THEN

        IF NEW.session_status <> 'Upcoming' THEN
            RAISE EXCEPTION
                'Draft sessions can only transition to Upcoming.';
        END IF;

        IF NEW.scheduled_start IS NULL
           OR NEW.scheduled_end IS NULL
           OR NOT isfinite(NEW.scheduled_start)
           OR NOT isfinite(NEW.scheduled_end)
           OR NEW.scheduled_start <= now()
           OR NEW.scheduled_end <= NEW.scheduled_start
        THEN
            RAISE EXCEPTION
                'Publishing requires a valid future session schedule.';
        END IF;

        RETURN NEW;

    END IF;

    -- Upcoming sessions may become Live, Cancelled
    -- or Completed through verified completion.

    IF OLD.session_status = 'Upcoming'
       AND NEW.session_status NOT IN (
           'Live',
           'Cancelled',
           'Completed'
       )
    THEN
        RAISE EXCEPTION
            'Invalid transition from Upcoming.';
    END IF;

    -- Live sessions may become Cancelled or Completed.

    IF OLD.session_status = 'Live'
       AND NEW.session_status NOT IN (
           'Cancelled',
           'Completed'
       )
    THEN
        RAISE EXCEPTION
            'Invalid transition from Live.';
    END IF;

    -- A session may only become Live during its schedule.

    IF NEW.session_status = 'Live' THEN

        IF NEW.scheduled_start IS NULL
           OR NEW.scheduled_end IS NULL
           OR NOT isfinite(NEW.scheduled_start)
           OR NOT isfinite(NEW.scheduled_end)
           OR NEW.scheduled_start > now()
           OR NEW.scheduled_end <= now()
        THEN
            RAISE EXCEPTION
                'A session can only become Live during its scheduled period.';
        END IF;

    END IF;

    -- Protect verified session completion.

    IF NEW.session_status = 'Completed' THEN

        IF OLD.session_status NOT IN (
            'Upcoming',
            'Live'
        ) THEN
            RAISE EXCEPTION
                'Only Upcoming or Live sessions can be completed.';
        END IF;

        IF OLD.scheduled_end IS NULL
           OR NOT isfinite(OLD.scheduled_end)
           OR OLD.scheduled_end > now()
           OR NEW.scheduled_end IS NULL
           OR NOT isfinite(NEW.scheduled_end)
           OR NEW.scheduled_end > now()
        THEN
            RAISE EXCEPTION
                'A session cannot be completed before its scheduled end.';
        END IF;

        -- Completion cannot simultaneously modify
        -- the session schedule or Career Path assignment.

        IF NEW.scheduled_start IS DISTINCT FROM
           OLD.scheduled_start
           OR NEW.scheduled_end IS DISTINCT FROM
              OLD.scheduled_end
           OR NEW.node_id IS DISTINCT FROM OLD.node_id
           OR NEW.area_of_expertise IS DISTINCT FROM
              OLD.area_of_expertise
        THEN
            RAISE EXCEPTION
                'Session completion cannot change its schedule or Career Path assignment.';
        END IF;

        -- Preserve unresolved Zoom creation protection.

        IF EXISTS (
            SELECT 1
            FROM public.zoom_meeting_creation_claims c
            WHERE c.session_id = OLD.session_id
              AND c.claim_status IN (
                  'CREATING',
                  'REVIEW_REQUIRED'
              )
        ) THEN
            RAISE EXCEPTION
                'Zoom meeting creation requires reconciliation before session completion.';
        END IF;

        -- Preserve verified meeting lifecycle protection.

        IF EXISTS (
            SELECT 1
            FROM public.zoom_verified_meetings v
            WHERE v.session_id = OLD.session_id
              AND (
                  v.lifecycle_status <> 'ACTIVE'
                  OR v.zoom_meeting_id IS DISTINCT FROM
                     NEW.zoom_meeting_id::text
                  OR NEW.zoom_auto_created IS NOT TRUE
              )
        ) THEN
            RAISE EXCEPTION
                'Meeting requires review.';
        END IF;

        -- Require actual meeting completion evidence.

        IF NOT EXISTS (
            SELECT 1
            FROM public.zoom_meeting_completion_evidence e
            WHERE e.session_id = OLD.session_id
              AND e.zoom_meeting_id =
                  NEW.zoom_meeting_id::text
              AND isfinite(e.actual_end)
              AND e.actual_end <= now()
              AND e.actual_duration_seconds > 0
        ) THEN
            RAISE EXCEPTION
                'Actual meeting completion evidence is required.';
        END IF;

        -- Preserve the existing no-logs behavior.

        IF NOT EXISTS (
            SELECT 1
            FROM public.attendance_logs l
            WHERE l.session_id = OLD.session_id
        ) THEN
            RAISE EXCEPTION
                'Attendance logs are required before session completion.';
        END IF;

    END IF;

    RETURN NEW;

END;
$function$;

-- 3. Restrict direct execution of the trigger function.

REVOKE ALL ON FUNCTION
public.career_path_protect_session_lifecycle()
FROM PUBLIC, anon, authenticated, service_role;

-- 4. Install centralized lifecycle trigger.

DROP TRIGGER IF EXISTS
trg_career_path_session_lifecycle
ON public.training_sessions;

CREATE TRIGGER trg_career_path_session_lifecycle
BEFORE INSERT OR UPDATE OF session_status
ON public.training_sessions
FOR EACH ROW
EXECUTE FUNCTION
public.career_path_protect_session_lifecycle();

-- 5. Verify trigger installation and function security.

DO $validation$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        WHERE t.tgrelid =
              'public.training_sessions'::regclass
          AND t.tgname =
              'trg_career_path_session_lifecycle'
          AND t.tgfoid =
              'public.career_path_protect_session_lifecycle()'
              ::regprocedure
          AND t.tgenabled = 'O'
          AND NOT t.tgisinternal
    ) THEN
        RAISE EXCEPTION
            'Session lifecycle trigger installation failed.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM (
            VALUES
                ('anon'),
                ('authenticated'),
                ('service_role')
        ) AS r(role_name)
        WHERE has_function_privilege(
            r.role_name,
            'public.career_path_protect_session_lifecycle()',
            'EXECUTE'
        )
    ) THEN
        RAISE EXCEPTION
            'Unexpected lifecycle function execution privilege.';
    END IF;

    RAISE NOTICE
        'Session lifecycle trigger and execution restrictions validated.';

END;
$validation$;

SET CONSTRAINTS ALL IMMEDIATE;

COMMIT;
