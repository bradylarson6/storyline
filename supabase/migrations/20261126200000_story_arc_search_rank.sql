-- Rank an exact or prefix story-arc name match alongside the strong matches.
--
-- story_arcs went from empty to 2,269 rows, which exposed a ranking flaw that
-- an empty table hid: the arc branch scores on trigram similarity alone
-- (x2.3), while series and issues score on full-text rank (x4.0). A search
-- for "Secret Wars" therefore ranked the arc named exactly "Secret Wars"
-- below every series and issue whose title merely contains the phrase, and
-- the flat result limit cut every arc off before the UI could group it.
--
-- Fix is narrow on purpose: give a whole-name match a floor, in the same
-- greatest() shape the other branches already use. Nothing else is reweighted.
-- "Vader Down" and "Secret Wars" now land at 4.6; "Secret Wars (2015)",
-- "Secret Wars II" and "Secret Wars: Battleworld" land at 4.0 as prefixes.
--
-- The creators and playlists branches are trigram-only for the same reason
-- and will have the same problem once those tables fill. Left alone here
-- rather than reweighting search wholesale; recorded in ROADMAP.md.

create or replace function public.search_catalog(q text, limit_n int default 40)
returns table (
  kind text, id uuid, slug text, title text, subtitle text, rank real
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  nq       text := public.norm_text(q);
  ts       tsquery;
  ts_pre   tsquery;
  thresh   real := 0.18;
begin
  if nq is null or btrim(nq) = '' then return; end if;

  begin
    ts := websearch_to_tsquery('simple', nq);
  exception when others then
    ts := null;
  end;
  begin
    ts_pre := to_tsquery('simple',
      array_to_string(
        array(select w || ':*' from unnest(regexp_split_to_array(btrim(nq), '\s+')) w where w <> ''),
        ' & '));
  exception when others then
    ts_pre := null;
  end;

  return query
  with hits as (
    select 'series'::text as kind, s.id, s.slug,
           s.name || case when s.volume_year is not null
                          then ' (' || s.volume_year || ')' else '' end as title,
           coalesce(p.name, '') as subtitle,
           greatest(
             coalesce(ts_rank(s.search_doc, ts), 0) * 4.0,
             coalesce(ts_rank(s.search_doc, ts_pre), 0) * 3.0,
             extensions.similarity(s.search_name, nq) * 2.2
           )::real as rank
      from public.series s
      left join public.publishers p on p.id = s.publisher_id
     where (ts is not null and s.search_doc @@ ts)
        or (ts_pre is not null and s.search_doc @@ ts_pre)
        or extensions.similarity(s.search_name, nq) > thresh

    union all
    select 'issue', i.id, null,
           s.name || ' #' || i.number as title,
           coalesce(i.title, '') as subtitle,
           greatest(
             coalesce(ts_rank(i.search_doc, ts), 0) * 4.0,
             coalesce(ts_rank(i.search_doc, ts_pre), 0) * 3.0,
             extensions.similarity(i.search_name, nq) * 2.0
           )::real
      from public.issues i
      join public.series s on s.id = i.series_id
     where (ts is not null and i.search_doc @@ ts)
        or (ts_pre is not null and i.search_doc @@ ts_pre)
        or extensions.similarity(i.search_name, nq) > thresh

    union all
    select 'book', b.id, b.slug, b.title, coalesce(b.subtitle, ''),
           greatest(
             coalesce(ts_rank(b.search_doc, ts), 0) * 4.0,
             coalesce(ts_rank(b.search_doc, ts_pre), 0) * 3.0,
             extensions.similarity(b.search_name, nq) * 2.2
           )::real
      from public.books b
     where (ts is not null and b.search_doc @@ ts)
        or (ts_pre is not null and b.search_doc @@ ts_pre)
        or extensions.similarity(b.search_name, nq) > thresh

    union all
    select 'character', c.id, c.slug, c.name,
           coalesce((select string_agg(a.alias, ', ')
                       from public.character_aliases a
                      where a.character_id = c.id), ''),
           greatest(
             coalesce(ts_rank(c.search_doc, ts), 0) * 4.2,
             coalesce(ts_rank(c.search_doc, ts_pre), 0) * 3.2,
             extensions.similarity(c.search_name, nq) * 2.4
           )::real
      from public.characters c
     where (ts is not null and c.search_doc @@ ts)
        or (ts_pre is not null and c.search_doc @@ ts_pre)
        or extensions.similarity(c.search_name, nq) > thresh

    union all
    select 'creator', cr.id, cr.slug, cr.name, '',
           (extensions.similarity(cr.search_name, nq) * 2.6)::real
      from public.creators cr
     where extensions.similarity(cr.search_name, nq) > thresh
        or cr.search_name like '%' || nq || '%'

    union all
    select 'story_arc', sa.id, sa.slug, sa.name,
           coalesce((select s2.name from public.series s2 where s2.id = sa.series_id), ''),
           greatest(
             -- A whole-name match is the strongest signal there is, and the
             -- trigram score alone does not say so: searching "Secret Wars"
             -- gave the arc OF THAT EXACT NAME 2.3 while two dozen series and
             -- issues that merely contain the phrase scored 3.96-4.0, so no
             -- arc survived the result limit to reach the UI's arc group.
             case when sa.search_name = nq            then 4.6
                  when sa.search_name like nq || '%'  then 4.0
                  else 0 end,
             extensions.similarity(sa.search_name, nq) * 2.3
           )::real
      from public.story_arcs sa
     where extensions.similarity(sa.search_name, nq) > thresh
        or sa.search_name like '%' || nq || '%'

    union all
    select 'playlist', pl.id, null, pl.name, coalesce(pl.description, ''),
           (extensions.similarity(pl.search_name, nq) * 2.5)::real
      from public.playlists pl
     where not pl.archived
       and (extensions.similarity(pl.search_name, nq) > thresh
            or pl.search_name like '%' || nq || '%')
  )
  select h.kind, h.id, h.slug, h.title, h.subtitle, h.rank
    from hits h
   where h.rank > 0
   order by h.rank desc, h.title asc
   limit greatest(1, least(coalesce(limit_n, 40), 200));
end
$$;

revoke all on function public.search_catalog(text, int) from public;
grant execute on function public.search_catalog(text, int) to anon, authenticated;

comment on function public.search_catalog(text, int) is
  'Grouped catalog search: full-text + prefix + trigram typo tolerance. '
  'Deterministic SQL only. SECURITY INVOKER so playlists stay RLS-scoped.';
