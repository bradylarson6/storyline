-- "Suggested", built from what the reader actually did.
--
-- Replaces the idea of a "most popular" sort, which cannot exist honestly:
-- Storyline holds no sales, ratings or view counts, so any popularity number
-- would be invented. What it does hold is this reader's own behaviour --
-- issues they finished, series in their playlists and journeys, and the
-- things they typed into search. That is real data about one person, and it
-- is a better answer than a fabricated crowd.
--
-- Deterministic SQL, no model, no external call, in keeping with the
-- no-AI constraint. The scoring is deliberately legible so a row can say why
-- it is there, and every suggestion carries that reason back to the UI.
--
-- Signals, strongest first:
--   +5  another volume of a series you have read. "You read Darth Vader
--       (2015)" -> Darth Vader (2017). The single most useful signal there is.
--   +4  close to something you searched for. Searching is intent.
--   +3  same universe as something you are reading.
--   +1  same publisher. Weak on its own, which is why publisher alone never
--       makes something a candidate -- 4,973 Marvel series would drown
--       everything else.
--  +0.5 has real cover art, as a tie-break. A shelf of fallback tiles reads
--       as broken even when the picks are good.
--
-- Candidates come from targeted matches that can use an index, not from
-- scoring all 18,149 series. Anything already read, or already in a playlist
-- or journey of yours, is excluded -- suggesting what someone is already
-- holding is noise.
--
-- Returns nothing for a reader with no history. That is correct: the caller
-- should fall back to the `starters` ordering rather than invent a taste.
create or replace function public.suggested_series(limit_n integer default 12)
returns table (
  id uuid, slug text, name text, volume_year integer, publisher_name text,
  universe_name text, cover_url text, issue_count integer, status text,
  score real, reason text
)
language sql
stable
security invoker
set search_path to ''
as $function$
with me as (select auth.uid() as uid),
read_series as (
  select distinct i.series_id
    from public.reading_progress rp
    join public.issues i on i.id = rp.issue_id
   where rp.user_id = (select uid from me)
     and i.series_id is not null
),
listed as (
  select distinct coalesce(pe.series_id, pi.series_id) as series_id
    from public.playlist_entries pe
    join public.playlists pl on pl.id = pe.playlist_id
    left join public.issues pi on pi.id = pe.issue_id
   where pl.user_id = (select uid from me)
  union
  select distinct coalesce(je.series_id, ji.series_id)
    from public.journey_entries je
    join public.journey_versions v on v.id = je.version_id
    join public.journeys j on j.id = v.journey_id
    left join public.issues ji on ji.id = je.issue_id
   where j.user_id = (select uid from me)
),
known as (
  select series_id from read_series
  union
  select series_id from listed where series_id is not null
),
profile as (
  select distinct public.norm_text(f.name) as nname,
         f.publisher_slug, f.universe_slug
    from public.series_facets f
    join known k on k.series_id = f.id
),
searches as (
  select distinct public.norm_text(r.query) as nq
    from (select query from public.recent_searches
           where user_id = (select uid from me)
           order by searched_at desc
           limit 25) r
   where public.norm_text(r.query) is not null
     and btrim(public.norm_text(r.query)) <> ''
),
candidates as (
  select f.id from public.series_facets f
    join profile p on public.norm_text(f.name) = p.nname
  union
  select f.id from public.series_facets f
    join profile p on f.universe_slug = p.universe_slug
   where p.universe_slug is not null
  union
  select f.id from public.series_facets f
    join searches s on f.search_name operator(extensions.%) s.nq
),
scored as (
  select f.id, f.slug, f.name, f.volume_year, f.publisher_name, f.universe_name,
         f.cover_url, f.issue_count, f.status::text as status, f.start_year,
         (case when exists (select 1 from profile p
                             where p.nname = public.norm_text(f.name)) then 5 else 0 end)
       + (case when exists (select 1 from searches s
                             where f.search_name is not null
                               and extensions.similarity(f.search_name, s.nq) > 0.5) then 4 else 0 end)
       + (case when exists (select 1 from profile p
                             where p.universe_slug is not null
                               and p.universe_slug = f.universe_slug) then 3 else 0 end)
       + (case when exists (select 1 from profile p
                             where p.publisher_slug is not null
                               and p.publisher_slug = f.publisher_slug) then 1 else 0 end)
       + (case when f.cover_url is not null then 0.5 else 0 end) as score,
         case
           when exists (select 1 from profile p
                         where p.nname = public.norm_text(f.name))
             then 'Another volume of ' || f.name
           when exists (select 1 from searches s
                         where f.search_name is not null
                           and extensions.similarity(f.search_name, s.nq) > 0.5)
             then 'Close to something you searched for'
           when exists (select 1 from profile p
                         where p.universe_slug is not null
                           and p.universe_slug = f.universe_slug)
             then coalesce(f.universe_name, 'The same universe') || ', like what you are reading'
           else 'Same publisher as what you are reading'
         end as reason
    from public.series_facets f
   where f.id in (select id from candidates)
     and not exists (select 1 from known k where k.series_id = f.id)
),
-- One row per title. Without this the list is five Fantastic Fours and three
-- Avengers: the "another volume" signal is the strongest, so left alone it
-- crowds out every other reason and the shelf stops looking like a
-- recommendation and starts looking like a search result.
ranked as (
  select scored.*,
         row_number() over (
           partition by public.norm_text(scored.name)
           order by scored.score desc,
                    scored.issue_count desc nulls last,
                    scored.start_year desc nulls last
         ) as rn
    from scored
   where scored.score >= 3
)
select id, slug, name, volume_year, publisher_name, universe_name, cover_url,
       issue_count, status, score::real, reason
  from ranked
 where rn = 1
 order by score desc, issue_count desc nulls last, start_year desc nulls last, name asc
 limit greatest(1, least(coalesce(limit_n, 12), 60));
$function$;

grant execute on function public.suggested_series(integer) to authenticated;
