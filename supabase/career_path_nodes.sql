-- ============================================================
-- QUERY #118
-- Career Path Mastery Node Configuration
-- Purpose: Configure six expertise branches with three
-- sequential mastery tiers per branch.
-- Type: MODIFYING (when executed against a database)
--
-- Entry  = 10 qualifying sessions
-- Mid    = 15 qualifying sessions (Intermediate)
-- Master = 20 qualifying sessions (Advanced)
--
-- Existing sessions and member progress are not modified.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

LOCK TABLE public.career_nodes
IN SHARE ROW EXCLUSIVE MODE;

DO $career_path$
DECLARE
    v_area public.expertise_area_enum;
    v_entry_id uuid;
    v_mid_id uuid;
BEGIN

    -- Prevent accidental duplicate configuration.
    IF EXISTS (
        SELECT 1
        FROM public.career_nodes
    ) THEN
        RAISE EXCEPTION
            'Career nodes already exist. Review before proceeding.';
    END IF;

    FOR v_area IN
        SELECT unnest(
            enum_range(
                NULL::public.expertise_area_enum
            )
        )
    LOOP

        -- ENTRY TIER
        INSERT INTO public.career_nodes (
            title,
            area_of_expertise,
            cluster_category,
            mastery_tier,
            prerequisite_node_id,
            required_completion_count,
            description
        )
        VALUES (
            v_area::text || ' - Entry',
            v_area,
            v_area::text,
            'Entry',
            NULL,
            10,
            'Complete 10 qualifying sessions to unlock Intermediate.'
        )
        RETURNING node_id INTO v_entry_id;

        -- INTERMEDIATE TIER
        INSERT INTO public.career_nodes (
            title,
            area_of_expertise,
            cluster_category,
            mastery_tier,
            prerequisite_node_id,
            required_completion_count,
            description
        )
        VALUES (
            v_area::text || ' - Intermediate',
            v_area,
            v_area::text,
            'Mid',
            v_entry_id,
            15,
            'Complete 15 qualifying sessions to unlock Advanced.'
        )
        RETURNING node_id INTO v_mid_id;

        -- ADVANCED TIER
        INSERT INTO public.career_nodes (
            title,
            area_of_expertise,
            cluster_category,
            mastery_tier,
            prerequisite_node_id,
            required_completion_count,
            description
        )
        VALUES (
            v_area::text || ' - Advanced',
            v_area,
            v_area::text,
            'Master',
            v_mid_id,
            20,
            'Complete 20 qualifying sessions to achieve mastery.'
        );

    END LOOP;

    -- Validate expected configuration.
    IF (
        SELECT COUNT(*)
        FROM public.career_nodes
    ) <> 18 THEN
        RAISE EXCEPTION
            'Expected exactly 18 career nodes.';
    END IF;

    IF (
        SELECT SUM(required_completion_count)
        FROM public.career_nodes
    ) IS DISTINCT FROM 270::bigint THEN
        RAISE EXCEPTION
            'Expected exactly 270 required completions.';
    END IF;

END;
$career_path$;

COMMIT;
