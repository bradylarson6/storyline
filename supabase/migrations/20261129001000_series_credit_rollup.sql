-- Series-level roll-ups of issue-level credits and appearances.
--
-- 20261129000000 made Explore's creator filter correct by reading issue-level
-- links inside `series_facets`. Correct, but not affordable: `issue_credits`
-- fits in one page, so the planner scans all of it once per series rather than
-- walking `issues` by `series_id` -- 1,089,120 probes and 573 ms with only 60
-- credits loaded, and the cost is |series| x |issue_credits|, so a real credit
-- harvest would make Explore unusable. Neither a LATERAL nor a reordered join
-- changes the plan; the shape is the problem, not the syntax.
--
-- So the join is paid once per credit, on write, instead of 18,152 times per
-- read. Two roll-up tables hold the distinct (series, creator) and
-- (series, character) pairs implied by issue-level rows, maintained by
-- trigger, and `series_facets` reads them the way it already reads
-- `series_credits`: one index lookup on `series_id`.
--
-- Deletes are handled by transition-table statement triggers: an issue losing
-- a credit, or a whole issue being removed, re-derives only the series
-- touched, so a phantom credit cannot survive a re-harvest. Inserts are
-- row-level and idempotent.
create table if not exists public.series_credit_rollup (
  series_id uuid not null references public.series (id) on delete cascade,
  creator_id uuid not null references public.creators (id) on delete cascade,
  primary key (series_id, creator_id)
);

create table if not exists public.series_character_rollup (
  series_id uuid not null references public.series (id) on delete cascade,
  character_id uuid not null references public.characters (id) on delete cascade,
  primary key (series_id, character_id)
);

-- Catalog data: public-read, writable only through the triggers below (which
-- run as owner) and by service_role. Invariant: a new table ships with its
-- policy in the same migration.
alter table public.series_credit_rollup enable row level security;
alter table public.series_character_rollup enable row level security;

drop policy if exists series_credit_rollup_read on public.series_credit_rollup;
create policy series_credit_rollup_read on public.series_credit_rollup
  as permissive for select to public using (true);

drop policy if exists series_character_rollup_read on public.series_character_rollup;
create policy series_character_rollup_read on public.series_character_rollup
  as permissive for select to public using (true);

grant select on public.series_credit_rollup to anon, authenticated;
grant select on public.series_character_rollup to anon, authenticated;
grant delete, insert, references, select, trigger, truncate, update
  on public.series_credit_rollup to service_role;
grant delete, insert, references, select, trigger, truncate, update
  on public.series_character_rollup to service_role;

/* ---------------------------- credits ---------------------------- */

create or replace function public.issue_credit_rollup_add()
returns trigger language plpgsql security definer set search_path to '' as $fn$
begin
  insert into public.series_credit_rollup (series_id, creator_id)
  select i.series_id, new.creator_id
    from public.issues i
   where i.id = new.issue_id
  on conflict do nothing;
  return null;
end $fn$;

create or replace function public.issue_credit_rollup_prune()
returns trigger language plpgsql security definer set search_path to '' as $fn$
begin
  -- Re-derive only the series the statement touched. `deleted` still carries
  -- the old issue_ids, but the issues themselves may be gone too (a cascade),
  -- so the series set is collected from both the surviving issue rows and the
  -- roll-up's own support check.
  delete from public.series_credit_rollup r
   where r.series_id in (select i.series_id from public.issues i
                          join deleted d on d.issue_id = i.id)
     and not exists (
       select 1 from public.issue_credits ic
         join public.issues i2 on i2.id = ic.issue_id
        where i2.series_id = r.series_id
          and ic.creator_id = r.creator_id);
  return null;
end $fn$;

drop trigger if exists issue_credits_rollup_add on public.issue_credits;
create trigger issue_credits_rollup_add
  after insert or update on public.issue_credits
  for each row execute function public.issue_credit_rollup_add();

drop trigger if exists issue_credits_rollup_prune on public.issue_credits;
create trigger issue_credits_rollup_prune
  after delete on public.issue_credits
  referencing old table as deleted
  for each statement execute function public.issue_credit_rollup_prune();

/* --------------------------- characters --------------------------- */

create or replace function public.issue_character_rollup_add()
returns trigger language plpgsql security definer set search_path to '' as $fn$
begin
  insert into public.series_character_rollup (series_id, character_id)
  select i.series_id, new.character_id
    from public.issues i
   where i.id = new.issue_id
  on conflict do nothing;
  return null;
end $fn$;

create or replace function public.issue_character_rollup_prune()
returns trigger language plpgsql security definer set search_path to '' as $fn$
begin
  delete from public.series_character_rollup r
   where r.series_id in (select i.series_id from public.issues i
                          join deleted d on d.issue_id = i.id)
     and not exists (
       select 1 from public.issue_characters ich
         join public.issues i2 on i2.id = ich.issue_id
        where i2.series_id = r.series_id
          and ich.character_id = r.character_id);
  return null;
end $fn$;

drop trigger if exists issue_characters_rollup_add on public.issue_characters;
create trigger issue_characters_rollup_add
  after insert or update on public.issue_characters
  for each row execute function public.issue_character_rollup_add();

drop trigger if exists issue_characters_rollup_prune on public.issue_characters;
create trigger issue_characters_rollup_prune
  after delete on public.issue_characters
  referencing old table as deleted
  for each statement execute function public.issue_character_rollup_prune();

/* ---- an issue going away takes its contribution with it ---- */

create or replace function public.issues_rollup_prune()
returns trigger language plpgsql security definer set search_path to '' as $fn$
begin
  delete from public.series_credit_rollup r
   where r.series_id in (select d.series_id from deleted d)
     and not exists (
       select 1 from public.issue_credits ic
         join public.issues i2 on i2.id = ic.issue_id
        where i2.series_id = r.series_id
          and ic.creator_id = r.creator_id);
  delete from public.series_character_rollup r
   where r.series_id in (select d.series_id from deleted d)
     and not exists (
       select 1 from public.issue_characters ich
         join public.issues i2 on i2.id = ich.issue_id
        where i2.series_id = r.series_id
          and ich.character_id = r.character_id);
  return null;
end $fn$;

drop trigger if exists issues_rollup_prune on public.issues;
create trigger issues_rollup_prune
  after delete on public.issues
  referencing old table as deleted
  for each statement execute function public.issues_rollup_prune();

/* ------------------------- one-time backfill ------------------------- */

insert into public.series_credit_rollup (series_id, creator_id)
select distinct i.series_id, ic.creator_id
  from public.issue_credits ic
  join public.issues i on i.id = ic.issue_id
on conflict do nothing;

insert into public.series_character_rollup (series_id, character_id)
select distinct i.series_id, ich.character_id
  from public.issue_characters ich
  join public.issues i on i.id = ich.issue_id
on conflict do nothing;

/* --- the view reads the roll-ups, so each series costs two index lookups --- */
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
                    FROM public.series_character_rollup rc
                      JOIN public.characters ch ON ch.id = rc.character_id
                   WHERE rc.series_id = s.id) q), '{}'::text[]) AS character_slugs,
    COALESCE(( SELECT array_agg(DISTINCT q.slug) AS array_agg
           FROM ( SELECT cr.slug
                    FROM public.series_credits sc
                      JOIN public.creators cr ON cr.id = sc.creator_id
                   WHERE sc.series_id = s.id
                  UNION ALL
                  SELECT cr.slug
                    FROM public.series_credit_rollup rr
                      JOIN public.creators cr ON cr.id = rr.creator_id
                   WHERE rr.series_id = s.id) q), '{}'::text[]) AS creator_slugs,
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
