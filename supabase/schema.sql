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

-- ---------- Registros de dúos y versus ----------
-- Cada jugador guarda su fila; las dos filas de una partida comparten match_id.
create table if not exists public.duels (
  match_id    uuid not null,
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  foe_id      uuid references public.profiles (id) on delete set null,
  song_id     uuid not null references public.songs (id) on delete cascade,
  mode        text not null check (mode in ('versus', 'duo')),
  difficulty  smallint check (difficulty between 0 and 2), -- null en versus (va subiendo)
  score       integer not null check (score >= 0),
  foe_score   integer not null default 0 check (foe_score >= 0),
  won         boolean, -- null = empate
  created_at  timestamptz not null default now(),
  primary key (match_id, user_id)
);
create index if not exists duels_created_idx on public.duels (created_at desc);
create index if not exists duels_user_idx on public.duels (user_id);
create index if not exists duels_foe_idx on public.duels (foe_id);
create index if not exists duels_song_idx on public.duels (song_id);
alter table public.duels enable row level security;
create policy duels_select on public.duels for select to authenticated
  using ((select public.is_member()));
create policy duels_insert on public.duels for insert to authenticated
  with check (user_id = (select auth.uid()) and foe_id <> user_id and (select public.is_member()));
revoke all on public.duels from anon, authenticated;
grant select, insert on public.duels to authenticated;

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

-- ---------- Cuentas con nombre ----------
-- La función supabase/functions/cuentas crea la cuenta (sin correo) y queda esperando que el admin la acepte.
create table if not exists public.join_requests (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  name        text not null,
  email       text not null unique, -- correo inventado que usa Supabase por dentro; no existe de verdad
  status      text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at  timestamptz not null default now()
);
alter table public.join_requests enable row level security;
create policy requests_select on public.join_requests for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

-- Aceptar o rechazar en un solo paso (solo el admin)
create or replace function public.answer_request(p_user uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_email text; v_old record;
begin
  if not public.is_admin() then raise exception 'Solo el administrador puede aceptar jugadores'; end if;
  update public.join_requests set status = case when p_ok then 'accepted' else 'rejected' end
    where user_id = p_user returning email into v_email;
  if v_email is null then raise exception 'Esa solicitud ya no existe'; end if;
  if p_ok then
    insert into public.members (email, role) values (v_email, 'player') on conflict (email) do nothing;
    -- Mismo nombre que otra cuenta aceptada: es el jugador desde otro celular. Se le pasan sus puntos y se borra
    -- la cuenta anterior. El nombre va antes del punto en el correo inventado (juan.1a2b3c4d@...).
    for v_old in select user_id, email from public.join_requests
      where status = 'accepted' and user_id <> p_user
        and split_part(split_part(email, '@', 1), '.', 1) = split_part(split_part(v_email, '@', 1), '.', 1)
    loop
      update public.scores set user_id = p_user where user_id = v_old.user_id;
      update public.duels set user_id = p_user where user_id = v_old.user_id;
      update public.duels set foe_id = p_user where foe_id = v_old.user_id;
      delete from public.members where email = v_old.email and role = 'player';
      delete from auth.users where id = v_old.user_id;
    end loop;
  else
    delete from public.members where email = v_email and role = 'player';
  end if;
end $$;
revoke all on function public.answer_request(uuid, boolean) from public, anon;
grant execute on function public.answer_request(uuid, boolean) to authenticated;

-- Celulares del admin que reciben los avisos
create table if not exists public.push_subs (
  endpoint    text primary key,
  sub         jsonb not null,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);
alter table public.push_subs enable row level security;
create policy push_admin on public.push_subs for all to authenticated
  using (public.is_admin() and user_id = (select auth.uid())) with check (public.is_admin() and user_id = (select auth.uid()));

-- Llaves de los avisos: las crea y las usa solo la función "cuentas"
create table if not exists public.push_keys (
  id    integer primary key default 1 check (id = 1),
  keys  jsonb not null
);
alter table public.push_keys enable row level security;

revoke all on public.join_requests, public.push_subs, public.push_keys from anon, authenticated;
grant select on public.join_requests to authenticated;
grant select, insert, update, delete on public.push_subs to authenticated;
grant select, insert, update, delete on public.join_requests, public.push_subs, public.push_keys to service_role;

-- ---------- Tú como administrador ----------
-- Cambia el correo por el tuyo (en minúsculas) y ejecuta esta línea.
insert into public.members (email, role) values ('tu_correo@gmail.com', 'admin')
on conflict (email) do update set role = 'admin';
