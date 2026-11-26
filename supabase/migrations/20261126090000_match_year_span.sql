-- Let a year hint match a run that SPANS it, not only one that started in it.
--
-- Reading orders label an entry with the year the story ran, which is usually
-- not the year its volume launched:
--
--   "Fantastic Four: Unthinkable (2003) #67-70, #500"
--
-- Those issues are in Fantastic Four (1998), which ran to 2011. The old
-- scoring gave a bonus only for volume_year = hint, or within one year, so
-- the 1998 volume got nothing and tied at 1.00 with the 1961, 2018 and 2023
-- volumes -- all genuinely called "Fantastic Four". A tie is not a ranking,
-- so the importer had to stop and ask about a line it could have resolved.
--
-- The span bonus is 0.15: below an exact volume_year match (0.25), above the
-- within-one-year bonus (0.10), and enough to break a tie between volumes of
-- the same name. An ongoing series (end_date null) counts as spanning any
-- year at or after its start.
create or replace function public.match_series_candidates(
  q text, year_hint integer default null, limit_n integer default 5
)
returns table(id uuid, slug text, name text, volume_year integer,
              publisher_name text, issue_count integer, status text, score real)
language sql
stable
set search_path to ''
as $function$
  with norm as (select public.norm_text(q) as nq)
  select v.id, v.slug, v.name, v.volume_year, v.publisher_name,
         v.issue_count, v.status::text,
         (
           case
             when public.norm_text(v.name) = n.nq then 1.00
             when regexp_replace(public.norm_text(v.name), '[^a-z0-9]', '', 'g')
                = regexp_replace(n.nq, '[^a-z0-9]', '', 'g') then 0.95
             when public.norm_text(v.name) like n.nq || '%' then 0.85
             else extensions.similarity(v.search_name, n.nq)
           end
           + case
               when year_hint is null then 0
               when v.volume_year = year_hint then 0.25
               when abs(v.volume_year - year_hint) <= 1 then 0.10
               when v.start_date is not null
                    and year_hint >= extract(year from v.start_date)::integer
                    and (v.end_date is null
                         or year_hint <= extract(year from v.end_date)::integer) then 0.15
               else 0
             end
         )::real as score
    from public.series_facets v, norm n
   where n.nq is not null
     and btrim(n.nq) <> ''
     and (
       v.search_name OPERATOR(extensions.%) n.nq
       or public.norm_text(v.name) like n.nq || '%'
       or public.norm_text(v.name) = n.nq
     )
   order by score desc, v.issue_count desc nulls last
   limit limit_n;
$function$;
