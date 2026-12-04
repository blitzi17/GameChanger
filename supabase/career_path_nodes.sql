
-- ============================================================
-- Career Path Mastery Node Configuration
-- Six independent expertise branches.
--
-- Entry  = 10 qualifying sessions
-- Mid    = 15 qualifying sessions (Intermediate)
-- Master = 20 qualifying sessions (Mastery)
--
-- Existing sessions and member progress are not modified.
-- Validate in an isolated database before deployment.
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

    -- Validate the expected expertise configuration.
    IF cardinality(
        enum_range(NULL::public.expertise_area_enum)
    ) <> 6 THEN
        RAISE EXCEPTION
            'Expected exactly six expertise areas.';
    END IF;

    -- Prevent accidental duplicate initialization.
    IF EXISTS (
        SELECT 1
        FROM public.career_nodes
    ) THEN
        RAISE EXCEPTION
            'Career nodes already exist. Review before proceeding.';
    END IF;

    FOR v_area IN
        SELECT unnest(
            enum_range(NULL::public.expertise_area_enum)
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
            'Complete 15 qualifying sessions to unlock Mastery.'
        )
        RETURNING node_id INTO v_mid_id;

        -- MASTERY TIER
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
            v_area::text || ' - Mastery',
            v_area,
            v_area::text,
            'Master',
            v_mid_id,
            20,
            'Complete 20 qualifying sessions to achieve mastery.'
        );

    END LOOP;

    -- Validate total node count.
    IF (
        SELECT COUNT(*)
        FROM public.career_nodes
    ) <> 18 THEN
        RAISE EXCEPTION
            'Expected exactly 18 career nodes.';
    END IF;

    -- Validate total required completions.
    IF (
        SELECT SUM(required_completion_count)
        FROM public.career_nodes
    ) IS DISTINCT FROM 270::bigint THEN
        RAISE EXCEPTION
            'Expected exactly 270 required completions.';
    END IF;

    -- Validate all expertise branches.
    IF EXISTS (
        SELECT area_of_expertise
        FROM public.career_nodes
        GROUP BY area_of_expertise
        HAVING COUNT(*) <> 3
            OR COUNT(DISTINCT mastery_tier) <> 3
            OR SUM(required_completion_count) <> 45
    ) THEN
        RAISE EXCEPTION
            'Invalid expertise branch configuration.';
    END IF;

    -- Validate tier thresholds and prerequisite relationships.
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
                    AND p.mastery_tier = 'Entry'
                    AND p.area_of_expertise = n.area_of_expertise

                WHEN 'Master' THEN
                    n.required_completion_count = 20
                    AND p.mastery_tier = 'Mid'
                    AND p.area_of_expertise = n.area_of_expertise

                ELSE false
            END
        ) IS DISTINCT FROM true
    ) THEN
        RAISE EXCEPTION
            'Invalid mastery threshold or prerequisite configuration.';
    END IF;

END;
$career_path$;

COMMIT;
