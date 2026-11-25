-- Give a journey cover art without inventing any.
--
-- `journeys.cover_url` is null for every journey, curated and user-made alike,
-- so the Journeys tab and every journey header render the typographic
-- fallback. There is no journey artwork to license and none should be
-- fabricated -- but a journey already points at real comics, and the cover of
-- the first thing you read is an honest image for it.
--
-- This follows the pattern series_facets already uses: resolve a display image
-- by COALESCE down a chain of real sources, leaving null when there is none.
-- An explicit `cover_url` on the row still wins, so a curated journey can be
-- given its own art later without touching this.
--
-- security_invoker is not optional here. Unlike the catalog views, this one
-- reads `journeys`, which is user-owned: without it the view would run with the
-- owner's privileges and hand every caller every user's journeys.
create or replace view public.journey_display
with (security_invoker = true) as
select
  j.id,
  j.slug,
  j.title,
  j.user_id,
  coalesce(j.cover_url, (
    select coalesce(ci.url, cs.url)
      from public.journey_versions v
      join public.journey_entries e on e.version_id = v.id
      left join public.issues i on i.id = e.issue_id
      left join public.covers ci on ci.issue_id = e.issue_id
      left join public.covers cs on cs.series_id = coalesce(e.series_id, i.series_id)
     where v.journey_id = j.id
       and v.is_current
       and coalesce(ci.url, cs.url) is not null
     order by e.seq, coalesce(ci.url, cs.url)
     limit 1
  )) as cover_url
from public.journeys j;

grant select on public.journey_display to anon, authenticated, service_role;
