-- Favorites and order belong to a verified active profile, never to the browser.
create table if not exists public.desktop_dock_preferences (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  favorites text[] not null check (cardinality(favorites) <= 22),
  updated_at timestamptz not null default now()
);
alter table public.desktop_dock_preferences enable row level security;
revoke all on public.desktop_dock_preferences from public, anon, authenticated;
grant select, insert, update, delete on public.desktop_dock_preferences to service_role;
notify pgrst, 'reload schema';
