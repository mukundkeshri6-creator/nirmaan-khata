-- Nirmaan Khata: cloud backup tables.
-- Run once: Supabase dashboard → SQL Editor → New query → paste all of this → Run.
-- Safe to run again.

-- One row per product, customer/supplier, entry, plus one 'settings' row, for each login.
create table if not exists public.records (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id         text        not null,
  kind       text        not null,
  data       jsonb,
  del        boolean     not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists records_user_updated on public.records (user_id, updated_at);

-- The server stamps the time, so phones with a wrong clock still sync correctly.
create or replace function public.records_touch() returns trigger
language plpgsql as $$ begin new.updated_at := clock_timestamp(); return new; end $$;
drop trigger if exists records_touch on public.records;
create trigger records_touch before insert or update on public.records
  for each row execute function public.records_touch();

-- Logged-in users may use the table through the API (anonymous visitors may not)…
revoke all on public.records from anon;
grant select, insert, update on public.records to authenticated;

-- …and each login can only see and change its own rows.
alter table public.records enable row level security;
drop policy if exists "records: read own"   on public.records;
drop policy if exists "records: add own"    on public.records;
drop policy if exists "records: change own" on public.records;
create policy "records: read own"   on public.records for select to authenticated using (auth.uid() = user_id);
create policy "records: add own"    on public.records for insert to authenticated with check (auth.uid() = user_id);
create policy "records: change own" on public.records for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Photos (parchi, cheque, challan): private bucket, one folder per login.
insert into storage.buckets (id, name, public) values ('photos', 'photos', false) on conflict (id) do nothing;
drop policy if exists "photos: read own"   on storage.objects;
drop policy if exists "photos: add own"    on storage.objects;
drop policy if exists "photos: change own" on storage.objects;
create policy "photos: read own"   on storage.objects for select to authenticated using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "photos: add own"    on storage.objects for insert to authenticated with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "photos: change own" on storage.objects for update to authenticated using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
