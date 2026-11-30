-- ============================================================
-- QUERY #119
-- Career Path Security and Access Protection
-- Purpose: Protect career nodes and member skill progress
-- against unauthorized direct database access.
-- Type: MODIFYING (when executed against a database)
--
-- Existing payment, session, attendance, and Zoom
-- functions are not modified.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. Ensure Row Level Security remains enabled.

ALTER TABLE public.career_nodes
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.member_skill_progress
ENABLE ROW LEVEL SECURITY;

-- 2. Remove direct client table permissions.
-- Career Path data will be accessed through authorized RPCs.

REVOKE ALL PRIVILEGES
ON TABLE public.career_nodes
FROM PUBLIC, anon, authenticated;

REVOKE ALL PRIVILEGES
ON TABLE public.member_skill_progress
FROM PUBLIC, anon, authenticated;

-- 3. Preserve trusted backend access.

GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE public.career_nodes
TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE public.member_skill_progress
TO service_role;

-- 4. Prevent duplicate expertise-tier configurations.

ALTER TABLE public.career_nodes
ADD CONSTRAINT uq_career_path_area_tier
UNIQUE (area_of_expertise, mastery_tier);

-- 5. Prevent a node from requiring itself.

ALTER TABLE public.career_nodes
ADD CONSTRAINT chk_career_path_self_prerequisite
CHECK (
    prerequisite_node_id IS NULL
    OR prerequisite_node_id <> node_id
);

-- 6. Validate client permissions.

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

            FOREACH v_privilege IN ARRAY ARRAY[
                'SELECT',
                'INSERT',
                'UPDATE',
                'DELETE',
                'TRUNCATE',
                'REFERENCES',
                'TRIGGER'
            ]
            LOOP

                IF has_table_privilege(
                    v_role,
                    v_table,
                    v_privilege
                ) THEN

                    RAISE EXCEPTION
                        'Unexpected permission: % on % for %',
                        v_privilege,
                        v_table,
                        v_role;

                END IF;

            END LOOP;

        END LOOP;

    END LOOP;

END;
$career_security$;

COMMIT;
