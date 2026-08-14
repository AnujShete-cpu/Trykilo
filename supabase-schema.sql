create extension if not exists pgcrypto;

create table if not exists public.memory_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  interests text not null default '',
  api_mode text not null default 'auto' check (api_mode in ('auto', 'local')),
  updated_at timestamptz not null default now()
);

create table if not exists public.memory_saves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  url text not null default '',
  tags text[] not null default '{}',
  notes text not null default '',
  summary text not null default '',
  content text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.memory_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  text text not null,
  created_at timestamptz not null default now()
);

create index if not exists memory_saves_user_updated_idx
  on public.memory_saves(user_id, updated_at desc);

create index if not exists memory_messages_user_created_idx
  on public.memory_messages(user_id, created_at asc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists memory_profiles_updated_at on public.memory_profiles;
create trigger memory_profiles_updated_at
before update on public.memory_profiles
for each row execute function public.set_updated_at();

drop trigger if exists memory_saves_updated_at on public.memory_saves;
create trigger memory_saves_updated_at
before update on public.memory_saves
for each row execute function public.set_updated_at();

alter table public.memory_profiles enable row level security;
alter table public.memory_saves enable row level security;
alter table public.memory_messages enable row level security;

drop policy if exists "Users can read their profile" on public.memory_profiles;
create policy "Users can read their profile"
on public.memory_profiles for select
using (auth.uid() = id);

drop policy if exists "Users can upsert their profile" on public.memory_profiles;
create policy "Users can upsert their profile"
on public.memory_profiles for insert
with check (auth.uid() = id);

drop policy if exists "Users can update their profile" on public.memory_profiles;
create policy "Users can update their profile"
on public.memory_profiles for update
using (auth.uid() = id)
with check (auth.uid() = id);

drop policy if exists "Users can read their saves" on public.memory_saves;
create policy "Users can read their saves"
on public.memory_saves for select
using (auth.uid() = user_id);

drop policy if exists "Users can insert their saves" on public.memory_saves;
create policy "Users can insert their saves"
on public.memory_saves for insert
with check (auth.uid() = user_id);

drop policy if exists "Users can update their saves" on public.memory_saves;
create policy "Users can update their saves"
on public.memory_saves for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Users can delete their saves" on public.memory_saves;
create policy "Users can delete their saves"
on public.memory_saves for delete
using (auth.uid() = user_id);

drop policy if exists "Users can read their messages" on public.memory_messages;
create policy "Users can read their messages"
on public.memory_messages for select
using (auth.uid() = user_id);

drop policy if exists "Users can insert their messages" on public.memory_messages;
create policy "Users can insert their messages"
on public.memory_messages for insert
with check (auth.uid() = user_id);

drop policy if exists "Users can delete their messages" on public.memory_messages;
create policy "Users can delete their messages"
on public.memory_messages for delete
using (auth.uid() = user_id);
