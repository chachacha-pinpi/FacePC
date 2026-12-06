-- Run this once in Supabase Dashboard > SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null default 'アート学生' check (char_length(nickname) <= 30),
  dept text not null default '情報デザイン学科',
  icon text not null default '🌼',
  bio text not null default '' check (char_length(bio) <= 300),
  updated_at timestamptz not null default now()
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  dept text not null,
  nickname text not null check (char_length(nickname) <= 30),
  icon text not null default '☺',
  bio text not null default '' check (char_length(bio) <= 300),
  theme text not null check (char_length(theme) between 1 and 60),
  description text not null default '' check (char_length(description) <= 300),
  extra text not null default '' check (char_length(extra) <= 300),
  layers jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists posts_created_at_idx on public.posts (created_at desc);
create index if not exists posts_owner_id_idx on public.posts (owner_id);

create table if not exists public.reactions (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('heart', 'cool')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id, type)
);
create index if not exists reactions_post_type_idx on public.reactions (post_id, type);

create table if not exists public.bookmarks (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

alter table public.profiles enable row level security;
alter table public.posts enable row level security;
alter table public.reactions enable row level security;
alter table public.bookmarks enable row level security;

drop policy if exists "Profiles are public" on public.profiles;
create policy "Profiles are public" on public.profiles for select to anon, authenticated using (true);
drop policy if exists "Users create their own profile" on public.profiles;
create policy "Users create their own profile" on public.profiles for insert to authenticated with check (auth.uid() = id);
drop policy if exists "Users update their own profile" on public.profiles;
create policy "Users update their own profile" on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "Posts are public" on public.posts;
create policy "Posts are public" on public.posts for select to anon, authenticated using (true);
drop policy if exists "Signed in users create their own posts" on public.posts;
create policy "Signed in users create their own posts" on public.posts for insert to authenticated with check (auth.uid() = owner_id);
drop policy if exists "Owners update their posts" on public.posts;
create policy "Owners update their posts" on public.posts for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists "Owners delete their posts" on public.posts;
create policy "Owners delete their posts" on public.posts for delete to authenticated using (auth.uid() = owner_id);

drop policy if exists "Users read their own reactions" on public.reactions;
create policy "Users read their own reactions" on public.reactions for select to authenticated using (auth.uid() = user_id);
drop policy if exists "Users add their own reactions" on public.reactions;
create policy "Users add their own reactions" on public.reactions for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "Users remove their own reactions" on public.reactions;
create policy "Users remove their own reactions" on public.reactions for delete to authenticated using (auth.uid() = user_id);

drop policy if exists "Users read their own bookmarks" on public.bookmarks;
create policy "Users read their own bookmarks" on public.bookmarks for select to authenticated using (auth.uid() = user_id);
drop policy if exists "Users add their own bookmarks" on public.bookmarks;
create policy "Users add their own bookmarks" on public.bookmarks for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "Users remove their own bookmarks" on public.bookmarks;
create policy "Users remove their own bookmarks" on public.bookmarks for delete to authenticated using (auth.uid() = user_id);

grant select on public.profiles, public.posts to anon, authenticated;
grant insert, update on public.profiles to authenticated;
grant insert, update, delete on public.posts to authenticated;
grant select, insert, delete on public.reactions to authenticated;
grant select, insert, delete on public.bookmarks to authenticated;

create or replace function public.facepc_reaction_summary(requested_post_ids uuid[])
returns table (post_id uuid, heart_count bigint, cool_count bigint, my_heart boolean, my_cool boolean)
language sql stable security definer set search_path = public
as $$
  select requested.id,
    count(r.post_id) filter (where r.type = 'heart'),
    count(r.post_id) filter (where r.type = 'cool'),
    coalesce(bool_or(r.user_id = auth.uid() and r.type = 'heart'), false),
    coalesce(bool_or(r.user_id = auth.uid() and r.type = 'cool'), false)
  from unnest(coalesce(requested_post_ids, '{}'::uuid[])) as requested(id)
  left join public.reactions r on r.post_id = requested.id
  group by requested.id;
$$;
revoke all on function public.facepc_reaction_summary(uuid[]) from public;
grant execute on function public.facepc_reaction_summary(uuid[]) to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('facepc-images', 'facepc-images', true, 15728640, array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update set public = true, file_size_limit = 15728640,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif'];

drop policy if exists "FacePC images are public" on storage.objects;
create policy "FacePC images are public" on storage.objects for select to anon, authenticated using (bucket_id = 'facepc-images');
drop policy if exists "Users upload their own FacePC images" on storage.objects;
create policy "Users upload their own FacePC images" on storage.objects for insert to authenticated
  with check (bucket_id = 'facepc-images' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Users update their own FacePC images" on storage.objects;
create policy "Users update their own FacePC images" on storage.objects for update to authenticated
  using (bucket_id = 'facepc-images' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'facepc-images' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Users delete their own FacePC images" on storage.objects;
create policy "Users delete their own FacePC images" on storage.objects for delete to authenticated
  using (bucket_id = 'facepc-images' and (storage.foldername(name))[1] = auth.uid()::text);

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'posts'
  ) then
    alter publication supabase_realtime add table public.posts;
  end if;
end;
$$;
