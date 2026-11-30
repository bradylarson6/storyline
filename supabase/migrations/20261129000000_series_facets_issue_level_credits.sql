-- Explore's creator and character filters could never match anything.
--
-- SUPERSEDED, in part, by 20261129001000_series_credit_rollup.sql: the view
-- shape below is correct but scans `issue_credits` once per series, so the
-- next migration replaces the issue-level subqueries with trigger-maintained
-- roll-up tables. This file stays because it is the step that made the filter
-- correct, and because live applied it. Do not copy its join shape.
--
-- `series_facets.creator_slugs` read `series_credits` alone, and
-- `character_slugs` read `series_characters` alone. Both tables are empty and
-- always have been: Metron publishes credits and appearances per *issue*, so
-- what the harvest loads lands in `issue_credits` / `issue_characters`. The
-- catalog holds 20,208 creators and 46,036 characters, every one of them
-- searchable, while `creator_slugs` was `{}` for all 18,152 series.
--
-- The visible symptom was a dead end: global search ranks a creator first
-- ("jason aaron" -> Jason Aaron, 2.60), `SearchOverlay` sends that hit to
-- `/explore?creator=<slug>`, Explore compiles it to `creator_slugs && {slug}`,
-- and the page answered "Nothing matches" for every creator in the catalog.
-- The same link sits on each issue page's credit chips.
--
-- `readable_units` — the smart-playlist side of the same question — already
-- unions series-level and issue-level links, so a smart playlist rule on a
-- creator worked where Explore did not. This brings the two into agreement
-- rather than inventing a third behaviour.
--
-- A series is credited to a creator if any of its *cached* issues is. That
-- bounds the filter by catalog depth (issues arrive on demand), which is the
-- honest answer: it reports what the catalog knows instead of claiming a
-- creator has no work. Coverage grows as issues are harvested, with no
-- further migration.
--
-- Indexes already in place keep this a nested loop, not a scan:
-- `issues_series_id_number_key` leads with `series_id`, and both
-- `issue_credits_pkey` and `issue_characters_pkey` lead with `issue_id`.
--
-- Column names, order and types are unchanged, which is what lets
-- `create or replace view` succeed and leaves every reader of the view
-- (`explore_predicate`, `explore_facets`, `explore_series`, `getSeriesBySlug`)
-- untouched.
create or replace view public.series_facets as
 SELECT s.id,
    s.slug,
    s.name,
    s.volume_year,
    s.volume_label,
    s.media,
    s.status,
    s.issue_count,
    s.description,
    s.beginner_friendly,
    s.standalone,
    s.is_essential,
    s.commitment,
    s.confidence,
    s.start_date,
    s.end_date,
    s.date_precision,
    s.requires_prior_reading,
    EXTRACT(year FROM s.start_date)::integer AS start_year,
    p.name AS publisher_name,
    p.slug AS publisher_slug,
    u.name AS universe_name,
    u.slug AS universe_slug,
    co.name AS continuity_name,
    co.slug AS continuity_slug,
    COALESCE(( SELECT array_agg(g.slug) AS array_agg
           FROM public.series_genres sg
             JOIN public.genres g ON g.id = sg.genre_id
          WHERE sg.series_id = s.id), '{}'::text[]) AS genre_slugs,
    COALESCE(( SELECT array_agg(t.slug) AS array_agg
           FROM public.series_themes st
             JOIN public.themes t ON t.id = st.theme_id
          WHERE st.series_id = s.id), '{}'::text[]) AS theme_slugs,
    COALESCE(( SELECT array_agg(DISTINCT q.slug) AS array_agg
           FROM ( SELECT ch.slug
                    FROM public.series_characters sc
                      JOIN public.characters ch ON ch.id = sc.character_id
                   WHERE sc.series_id = s.id
                  UNION ALL
                  SELECT ch.slug
                    FROM public.issues i
                      JOIN public.issue_characters ic ON ic.issue_id = i.id
                      JOIN public.characters ch ON ch.id = ic.character_id
                   WHERE i.series_id = s.id) q), '{}'::text[]) AS character_slugs,
    COALESCE(( SELECT array_agg(DISTINCT q.slug) AS array_agg
           FROM ( SELECT cr.slug
                    FROM public.series_credits sc
                      JOIN public.creators cr ON cr.id = sc.creator_id
                   WHERE sc.series_id = s.id
                  UNION ALL
                  SELECT cr.slug
                    FROM public.issues i
                      JOIN public.issue_credits ic ON ic.issue_id = i.id
                      JOIN public.creators cr ON cr.id = ic.creator_id
                   WHERE i.series_id = s.id) q), '{}'::text[]) AS creator_slugs,
    COALESCE(( SELECT e.cover_url
           FROM public.editions e
          WHERE e.series_id = s.id AND e.cover_url IS NOT NULL
          ORDER BY e.publication_date
         LIMIT 1), ( SELECT c.url
           FROM public.covers c
          WHERE c.series_id = s.id
          ORDER BY c.is_primary DESC, c.fetched_at
         LIMIT 1), ( SELECT c.url
           FROM public.covers c
             JOIN public.issues i ON i.id = c.issue_id
          WHERE i.series_id = s.id
          ORDER BY i.number_sort, i.cover_date
         LIMIT 1)) AS cover_url,
    ( SELECT e.isbn13
           FROM public.editions e
          WHERE e.series_id = s.id AND e.isbn13 IS NOT NULL
          ORDER BY e.publication_date
         LIMIT 1) AS cover_isbn13,
    s.search_doc,
    s.search_name
   FROM public.series s
     LEFT JOIN public.publishers p ON p.id = s.publisher_id
     LEFT JOIN public.universes u ON u.id = s.universe_id
     LEFT JOIN public.continuities co ON co.id = s.continuity_id;

grant delete, insert, references, select, trigger, truncate, update on public.series_facets to anon;
grant delete, insert, references, select, trigger, truncate, update on public.series_facets to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.series_facets to service_role;
