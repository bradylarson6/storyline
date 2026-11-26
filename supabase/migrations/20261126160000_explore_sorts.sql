-- Two orderings Explore was missing, and a note on the one it cannot have.
--
-- There is no "most popular". Storyline holds no sales figures, no ratings and
-- no view counts; AGENTS.md records that no licensed source of community
-- ratings exists, and inventing a popularity score would be the same offence
-- as inventing a star rating. So these two sorts say exactly what they measure.
--
--   starters     short, finished runs with real cover art, meatiest first. The
--                closest honest answer to "where do I begin", given that
--                `beginner_friendly` is null for all 18,149 series because no
--                provider supplies it. A reader can finish one of these. Within
--                the band it ranks by issue count rather than date: ordering
--                short runs by year alone just lists this year's solicitations
--                alphabetically, which is noise dressed as a recommendation.
--
--   established  how long a title sustained publication, which is a real
--                commercial signal -- comics get cancelled when they stop
--                selling -- but is NOT readership. The issue count is capped
--                so a single 1,698-issue weekly anthology cannot dominate the
--                first page; past the cap, recency decides.
--
-- Both push qualifying rows to the top rather than filtering, so the result
-- count stays honest and nothing silently disappears.
create or replace function public.explore_series(
  f jsonb, limit_n integer default 48, offset_n integer default 0
)
returns table(id uuid, slug text, name text, volume_year integer, volume_label text,
              media text, status text, issue_count integer, description text,
              beginner_friendly boolean, standalone boolean, is_essential boolean,
              confidence text, publisher_name text, universe_name text,
              universe_slug text, continuity_name text, start_date date,
              date_precision text, cover_url text, cover_isbn13 text, total_count bigint)
language plpgsql
stable
set search_path to ''
as $function$
declare
  pred text := public.explore_predicate(f, null);
  ord text;
  nq text := public.norm_text(f->>'q');
begin
  ord := case f->>'sort'
    when 'title_asc'   then 'v.name asc, v.volume_year asc nulls last'
    when 'year_desc'   then 'v.start_year desc nulls last, v.name asc'
    when 'year_asc'    then 'v.start_year asc nulls last, v.name asc'
    when 'issues_desc' then 'v.issue_count desc nulls last, v.name asc'
    when 'issues_asc'  then 'v.issue_count asc nulls last, v.name asc'
    when 'starters'    then
      'case when v.status::text in (''limited'', ''completed'')
                 and v.issue_count between 4 and 20
                 and v.cover_url is not null
            then 0 else 1 end asc,
       v.issue_count desc nulls last, v.start_year desc nulls last, v.name asc'
    when 'established' then
      'case when v.cover_url is null then 1 else 0 end asc,
       least(coalesce(v.issue_count, 0), 200) desc,
       v.start_year desc nulls last, v.name asc'
    else case when nq is null or btrim(nq) = ''
              then 'v.start_year desc nulls last, v.issue_count desc nulls last, v.name asc'
              else format('extensions.similarity(v.search_name, %s) desc, v.start_year desc nulls last, v.name asc', quote_literal(nq)) end
  end;

  return query execute format($f$
    select v.id, v.slug, v.name, v.volume_year, v.volume_label,
           v.media::text, v.status::text, v.issue_count, v.description,
           v.beginner_friendly, v.standalone, v.is_essential,
           v.confidence::text, v.publisher_name, v.universe_name, v.universe_slug,
           v.continuity_name, v.start_date, v.date_precision::text,
           v.cover_url, v.cover_isbn13, count(*) over ()
      from public.series_facets v
     where %s order by %s limit %s offset %s $f$,
    pred, ord, greatest(1, least(coalesce(limit_n,48), 200)), greatest(0, coalesce(offset_n,0)));
end $function$;
