-- A folder can reference an existing journey without making a copy.
create table public.folder_journeys (
  folder_id uuid not null references public.folders(id) on delete cascade,
  journey_id uuid not null references public.journeys(id) on delete cascade,
  primary key (folder_id, journey_id)
);

alter table public.folder_journeys enable row level security;

create policy folder_journeys_select on public.folder_journeys
  for select to authenticated using (
    exists (select 1 from public.folders f where f.id = folder_id and f.user_id = (select auth.uid()))
    and exists (select 1 from public.journeys j where j.id = journey_id)
  );

create policy folder_journeys_insert on public.folder_journeys
  for insert to authenticated with check (
    exists (select 1 from public.folders f where f.id = folder_id and f.user_id = (select auth.uid()))
    and exists (select 1 from public.journeys j where j.id = journey_id)
  );

create policy folder_journeys_delete on public.folder_journeys
  for delete to authenticated using (
    exists (select 1 from public.folders f where f.id = folder_id and f.user_id = (select auth.uid()))
  );

grant select, insert, delete on public.folder_journeys to authenticated;
