-- Nirmaan Khata: cloud backup tables.
-- Login is by mobile OTP through Firebase Authentication. Supabase accepts Firebase's login
-- tokens (Authentication → Third-Party Auth → Firebase), and every rule below allows a row only
-- to the Firebase login (token "sub") that owns it.
-- Run once: Supabase dashboard → SQL Editor → New query → paste all of this → Run.
-- If your Firebase project ID is not nirmaan-khata-62aec, change it in fb_uid() below.

-- The Firebase user id of whoever is calling, or null if the token is not from our Firebase project.
create or replace function public.fb_uid() returns text language sql stable as $$
  select case when auth.jwt()->>'iss' = 'https://securetoken.google.com/nirmaan-khata-62aec'
              then auth.jwt()->>'sub' end
$$;

-- One row per product, customer/supplier, entry, plus one 'settings' row, for each login.
-- (Dropped and made again: the earlier version keyed rows by Supabase's own user id.)
drop table if exists public.records;
create table public.records (
  user_id    text        not null default public.fb_uid(),
  id         text        not null,
  kind       text        not null,
  data       jsonb,
  del        boolean     not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index records_user_updated on public.records (user_id, updated_at);

-- The server stamps the time, so phones with a wrong clock still sync correctly.
create or replace function public.records_touch() returns trigger
language plpgsql as $$ begin new.updated_at := clock_timestamp(); return new; end $$;
create trigger records_touch before insert or update on public.records
  for each row execute function public.records_touch();

-- Firebase tokens carry no Supabase role, so they arrive as "anon". The rules below still let
-- each caller reach only its own rows; a caller without a Firebase login gets nothing.
grant select, insert, update on public.records to anon, authenticated;
alter table public.records enable row level security;
create policy "records: read own"   on public.records for select to anon, authenticated using (user_id = public.fb_uid());
create policy "records: add own"    on public.records for insert to anon, authenticated with check (user_id = public.fb_uid());
create policy "records: change own" on public.records for update to anon, authenticated using (user_id = public.fb_uid()) with check (user_id = public.fb_uid());

-- Photos (parchi, cheque, challan): private bucket, one folder per login.
insert into storage.buckets (id, name, public) values ('photos', 'photos', false) on conflict (id) do nothing;
drop policy if exists "photos: read own"   on storage.objects;
drop policy if exists "photos: add own"    on storage.objects;
drop policy if exists "photos: change own" on storage.objects;
create policy "photos: read own"   on storage.objects for select to anon, authenticated using (bucket_id = 'photos' and (storage.foldername(name))[1] = public.fb_uid());
create policy "photos: add own"    on storage.objects for insert to anon, authenticated with check (bucket_id = 'photos' and (storage.foldername(name))[1] = public.fb_uid());
create policy "photos: change own" on storage.objects for update to anon, authenticated using (bucket_id = 'photos' and (storage.foldername(name))[1] = public.fb_uid());
