-- =====================================================================
-- Cumbia Tiles: base de datos (Supabase / PostgreSQL)
-- Cómo usarlo: Supabase > SQL Editor > New query > pega todo > Run.
-- Al final hay una línea para hacerte administrador: cambia el correo.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Invitados y administrador ----------
-- Solo los correos de esta tabla pueden ver temas, fichas y salas.
create table if not exists public.members (
  email     text primary key check (email = lower(email)),
  role      text not null default 'player' check (role in ('player', 'admin')),
  added_at  timestamptz not null default now()
);

create or replace function public.my_email() returns text
language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where email = public.my_email())
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where email = public.my_email() and role = 'admin')
$$;

-- ---------- Perfiles (apodo) ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  nickname    text not null check (char_length(nickname) between 2 and 16),
  created_at  timestamptz not null default now()
);

-- ---------- Temas ----------
-- mix_path y stems apuntan a archivos del bucket privado "audio".
-- stems = {"teclado": "...", "percusion": "...", "bajo": "...", "guiro": "...", "resto": "..."}
create table if not exists public.songs (
  id          uuid primary key default gen_random_uuid(),
  slug        text unique not null,
  title       text not null,
  artist      text,
  bpm         numeric,
  duration    numeric,
  mix_path    text not null,
  stems       jsonb not null default '{}'::jsonb,
  cut         jsonb, -- pedazo que se juega: {"a": segundo inicial, "b": segundo final}; null = completo
  published   boolean not null default false,
  created_at  timestamptz not null default now()
);

-- ---------- Fichas (una por tema + instrumento + dificultad) ----------
-- data = formato descrito en web/src/chart.js
create table if not exists public.charts (
  id          uuid primary key default gen_random_uuid(),
  song_id     uuid not null references public.songs (id) on delete cascade,
  kind        text not null check (kind in ('solo', 'teclado', 'percusion', 'bajo', 'guiro')),
  difficulty  smallint not null check (difficulty between 0 and 2),
  data        jsonb not null,
  published   boolean not null default false,
  updated_at  timestamptz not null default now(),
  unique (song_id, kind, difficulty)
);

-- ---------- Puntajes y ranking ----------
create table if not exists public.scores (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  chart_id    uuid not null references public.charts (id) on delete cascade,
  mode        text not null check (mode in ('solo', 'versus', 'duo')),
  score       integer not null check (score >= 0),
  max_combo   integer not null default 0,
  misses      integer not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists scores_chart_idx on public.scores (chart_id, score desc);

-- Mejor puntaje en modo solo de cada jugador en cada ficha.
create or replace view public.ranking with (security_invoker = true) as
select distinct on (s.chart_id, s.user_id)
       s.chart_id, s.user_id, p.nickname, s.score, s.max_combo, s.misses, s.created_at
from public.scores s
join public.profiles p on p.id = s.user_id
where s.mode = 'solo'
order by s.chart_id, s.user_id, s.score desc;

-- ---------- Versiones de la app ----------
create table if not exists public.app_versions (
  version     text primary key,
  notes       text not null default '',
  created_at  timestamptz not null default now()
);

create table if not exists public.app_config (
  id              integer primary key default 1 check (id = 1),
  active_version  text references public.app_versions (version),
  updated_at      timestamptz not null default now()
);
insert into public.app_config (id) values (1) on conflict do nothing;

-- ---------- Seguridad por filas (RLS) ----------
alter table public.members      enable row level security;
alter table public.profiles     enable row level security;
alter table public.songs        enable row level security;
alter table public.charts       enable row level security;
alter table public.scores       enable row level security;
alter table public.app_versions enable row level security;
alter table public.app_config   enable row level security;

-- members: cada uno ve su propia fila; el admin ve y cambia todo
create policy members_select on public.members for select to authenticated
  using (email = public.my_email() or public.is_admin());
create policy members_admin on public.members for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- profiles
create policy profiles_select on public.profiles for select to authenticated
  using (public.is_member());
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = auth.uid() and public.is_member());
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- songs y charts: los invitados ven lo publicado; el admin ve y edita todo
create policy songs_select on public.songs for select to authenticated
  using (public.is_member() and (published or public.is_admin()));
create policy songs_admin on public.songs for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy charts_select on public.charts for select to authenticated
  using (public.is_member() and (published or public.is_admin()));
create policy charts_admin on public.charts for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- scores: todos los invitados ven; cada uno guarda solo los suyos
create policy scores_select on public.scores for select to authenticated
  using (public.is_member());
create policy scores_insert on public.scores for insert to authenticated
  with check (user_id = auth.uid() and public.is_member());

-- versiones: cualquiera puede leer cuál está activa (la necesita el cargador antes del login)
create policy versions_read on public.app_versions for select to anon, authenticated using (true);
create policy versions_admin on public.app_versions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy config_read on public.app_config for select to anon, authenticated using (true);
create policy config_admin on public.app_config for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------- Permisos de la API (GRANT) ----------
-- Desde 2026 los proyectos nuevos de Supabase pueden no abrir solas las tablas a la app;
-- en ese caso, sin esto sale "permission denied". Las políticas de arriba siguen decidiendo qué filas ve cada uno.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on public.members, public.songs, public.charts, public.app_versions to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert on public.scores to authenticated;
grant select on public.ranking to authenticated;
grant select, update on public.app_config to authenticated;
-- El cargador lee la versión activa antes del login
grant select on public.app_versions, public.app_config to anon;
-- GitHub Actions registra cada versión con la llave secreta
grant select, insert, update on public.app_versions to service_role;
grant select, update on public.app_config to service_role;

-- ---------- Almacenamiento privado del audio ----------
insert into storage.buckets (id, name, public)
values ('audio', 'audio', false)
on conflict (id) do nothing;

create policy audio_read on storage.objects for select to authenticated
  using (bucket_id = 'audio' and public.is_member());
create policy audio_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'audio' and public.is_admin());
create policy audio_update on storage.objects for update to authenticated
  using (bucket_id = 'audio' and public.is_admin());
create policy audio_delete on storage.objects for delete to authenticated
  using (bucket_id = 'audio' and public.is_admin());

-- ---------- Salas online privadas (Realtime) ----------
-- Solo los invitados pueden escuchar y enviar mensajes en las salas.
create policy rooms_read on realtime.messages for select to authenticated
  using (public.is_member());
create policy rooms_write on realtime.messages for insert to authenticated
  with check (public.is_member());

-- ---------- Tú como administrador ----------
-- Cambia el correo por el tuyo (en minúsculas) y ejecuta esta línea.
insert into public.members (email, role) values ('tu_correo@gmail.com', 'admin')
on conflict (email) do update set role = 'admin';
