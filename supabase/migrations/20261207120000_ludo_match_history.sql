-- Phase B/C: server match history + admin PIN.
--
-- New table public.ludo_match_history keeps SIMPLE rows only, exactly as
-- the user decided: date/time, mode, player names, winner. No captures,
-- no sixes, no room codes, no chat, no raw game states — the server stays
-- light. Online matches are recorded by the app when a game finishes
-- (verified = true). Local / Vs AI matches are uploaded as short records
-- by the player's own phone when it is online (verified = false).
--
-- Retention (user's design): synced local/AI records live 7 days, online
-- records live 30 days. public.ludo_match_cleanup() deletes the expired
-- rows; a pg_cron job is attempted below, and the same function is also
-- callable through the admin RPC ludo_admin_cleanup, so cleanup still
-- happens even where pg_cron is unavailable.
--
-- Admin access is a PIN checked on the server (never only in JavaScript).
-- The PIN itself is never stored: only a bcrypt hash in
-- public.ludo_admin_pin. No PIN is configured by this migration — the
-- owner sets it through the app's /admin setup flow
-- (ludo_admin_set_pin with no current PIN while none exists).
-- After 5 wrong tries the PIN locks for 15 minutes.

-- ------------------------------------------------------------ extensions
-- pgcrypto (for crypt/gen_salt) is pre-installed on this project; the
-- DO block keeps the migration working if it ever is not.
do $$
begin
  create extension if not exists pgcrypto;
exception when others then
  raise notice 'pgcrypto could not be created: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------- tables
create table if not exists public.ludo_match_history (
  id uuid primary key default gen_random_uuid(),
  played_at timestamptz not null default now(),
  mode text not null check (mode in ('local', 'ai', 'online')),
  player_names text[] not null check (coalesce(array_length(player_names, 1), 0) between 2 and 4),
  winner_name text not null,
  verified boolean not null default false,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists ludo_match_history_played_idx
  on public.ludo_match_history (played_at desc, id desc);
create index if not exists ludo_match_history_mode_idx
  on public.ludo_match_history (mode, played_at desc);

-- One row ever (id = 1). The PIN hash, plus a small lockout counter so a
-- wrong PIN cannot be guessed forever through the check RPC.
create table if not exists public.ludo_admin_pin (
  id integer primary key check (id = 1),
  pin_hash text not null,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Rate limiting for local/AI uploads: one row per sync device key, never
-- shown anywhere. The key is a random per-device id from the app, not a
-- player token, and it is stored only here — never in the history table.
create table if not exists public.ludo_upload_limits (
  device_key text primary key,
  window_start timestamptz not null default now(),
  upload_count integer not null default 0
);

-- ------------------------------------------------------------------- RLS
-- Public history is readable by anyone, hidden rows never are. No direct
-- client writes at all: records only arrive through the RPCs below.
alter table public.ludo_match_history enable row level security;
drop policy if exists ludo_match_history_public_read on public.ludo_match_history;
create policy ludo_match_history_public_read
  on public.ludo_match_history for select to anon, authenticated
  using (not hidden);
grant select on public.ludo_match_history to anon, authenticated;

-- The PIN and rate-limit tables are never readable by clients.
alter table public.ludo_admin_pin enable row level security;
alter table public.ludo_upload_limits enable row level security;

-- ------------------------------------------------------- internal helpers
-- Trim and validate player names. Raises on anything unusable so a bad
-- record can never be written.
create or replace function public.ludo_clean_player_names(p_player_names text[])
returns text[]
language plpgsql immutable
set search_path = public
as $$
declare
  v_names text[];
begin
  v_names := array(
    select btrim(name) from unnest(p_player_names) as name
    where btrim(name) <> ''
  );
  if v_names is null or coalesce(array_length(v_names, 1), 0) < 2 or array_length(v_names, 1) > 4 then
    raise exception 'Need 2 to 4 player names';
  end if;
  if exists (select 1 from unnest(v_names) as name where char_length(name) > 20) then
    raise exception 'Player names are at most 20 characters';
  end if;
  return v_names;
end;
$$;

-- Find an identical record written in the last 5 minutes (double-submit /
-- retry guard). Returns the existing id or null.
create or replace function public.ludo_find_duplicate_match(
  p_player_names text[], p_winner_name text, p_mode text)
returns uuid
language sql stable
set search_path = public
as $$
  select id from public.ludo_match_history
  where mode = p_mode
    and winner_name = p_winner_name
    and player_names = p_player_names
    and played_at > now() - interval '5 minutes'
  order by played_at desc
  limit 1;
$$;

-- ------------------------------------------------- Phase B: public record
-- Record an online match. The app calls this best-effort when an online
-- game finishes; verified is always true because the result comes from
-- the game itself, not from a player's claim.
create or replace function public.ludo_record_online_match(
  p_player_names text[], p_winner_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_names text[];
  v_existing uuid;
begin
  v_names := public.ludo_clean_player_names(p_player_names);
  if not (btrim(p_winner_name) = any (v_names)) then
    raise exception 'Winner must be one of the players';
  end if;
  v_existing := public.ludo_find_duplicate_match(v_names, btrim(p_winner_name), 'online');
  if v_existing is not null then
    return v_existing;
  end if;
  insert into public.ludo_match_history (mode, player_names, winner_name, verified)
  values ('online', v_names, btrim(p_winner_name), true)
  returning id into v_existing;
  return v_existing;
end;
$$;

-- Upload one short local / Vs AI record (name, mode, winner, date only).
-- Verified is always false: these results are reported by a phone, not
-- observed by the server. Rate-limited to 10 uploads per device per hour.
create or replace function public.ludo_upload_local_match(
  p_player_names text[], p_winner_name text, p_mode text,
  p_played_at timestamptz, p_device_key text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_names text[];
  v_existing uuid;
  v_limit public.ludo_upload_limits%rowtype;
begin
  if p_mode not in ('local', 'ai') then
    raise exception 'Only local and AI matches can be uploaded';
  end if;
  if p_played_at is null or p_played_at > now() + interval '5 minutes'
     or p_played_at < now() - interval '30 days' then
    raise exception 'Match date is out of range';
  end if;
  if p_device_key is null or p_device_key !~ '^[A-Za-z0-9_-]{1,64}$' then
    raise exception 'Invalid device key';
  end if;
  -- Rate limit: 10 uploads per device key per rolling hour.
  select * into v_limit from public.ludo_upload_limits
  where device_key = p_device_key for update;
  if not found then
    insert into public.ludo_upload_limits (device_key, window_start, upload_count)
    values (p_device_key, now(), 1);
  elsif v_limit.window_start < now() - interval '1 hour' then
    update public.ludo_upload_limits
    set window_start = now(), upload_count = 1 where device_key = p_device_key;
  elsif v_limit.upload_count >= 10 then
    raise exception 'Too many uploads from this device — try again later';
  else
    update public.ludo_upload_limits
    set upload_count = upload_count + 1 where device_key = p_device_key;
  end if;
  v_names := public.ludo_clean_player_names(p_player_names);
  if not (btrim(p_winner_name) = any (v_names)) then
    raise exception 'Winner must be one of the players';
  end if;
  -- Same match uploaded twice (e.g. two devices, one retry) is one row.
  select id into v_existing from public.ludo_match_history
  where mode = p_mode
    and winner_name = btrim(p_winner_name)
    and player_names = v_names
    and played_at > p_played_at - interval '5 minutes'
    and played_at < p_played_at + interval '5 minutes'
  order by played_at desc
  limit 1;
  if v_existing is not null then
    return v_existing;
  end if;
  insert into public.ludo_match_history
    (played_at, mode, player_names, winner_name, verified)
  values (p_played_at, p_mode, v_names, btrim(p_winner_name), false)
  returning id into v_existing;
  return v_existing;
end;
$$;

-- Public history feed for the home screen: newest first, hidden rows
-- excluded. The app merges these with the device's own local history.
create or replace function public.ludo_list_public_matches(p_limit integer default 50)
returns table (
  id uuid, played_at timestamptz, mode text,
  player_names text[], winner_name text, verified boolean
)
language sql stable
security definer
set search_path = public
as $$
  select m.id, m.played_at, m.mode, m.player_names, m.winner_name, m.verified
  from public.ludo_match_history m
  where not m.hidden
  order by m.played_at desc, m.id desc
  limit greatest(1, least(coalesce(p_limit, 50), 100));
$$;

-- ------------------------------------------------------------- retention
-- Daily cleanup: synced local/AI records older than 7 days, online
-- records older than 30 days. Callable by pg_cron (below) and by the
-- admin RPC ludo_admin_cleanup. Deleting already-expired rows is the
-- only thing it does, so exposing it is harmless.
create or replace function public.ludo_match_cleanup()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_local integer;
  v_online integer;
begin
  delete from public.ludo_match_history
  where verified = false and played_at < now() - interval '7 days';
  get diagnostics v_local = row_count;
  delete from public.ludo_match_history
  where verified = true and played_at < now() - interval '30 days';
  get diagnostics v_online = row_count;
  return jsonb_build_object(
    'deleted_local_ai', v_local,
    'deleted_online', v_online
  );
end;
$$;

-- -------------------------------------------------- Phase C: admin PIN
-- Does a PIN exist yet? The app shows the setup form when this is false.
create or replace function public.ludo_admin_pin_status()
returns boolean
language sql stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.ludo_admin_pin where id = 1);
$$;

-- Internal PIN check: compares against the bcrypt hash and enforces the
-- 5-wrong-tries / 15-minute lockout. Every admin RPC calls this first.
create or replace function public.ludo_admin_verify_pin(p_pin text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.ludo_admin_pin%rowtype;
begin
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    return false;
  end if;
  select * into v_row from public.ludo_admin_pin where id = 1;
  if not found then
    return false;
  end if;
  if v_row.locked_until is not null and v_row.locked_until > now() then
    return false;
  end if;
  if extensions.crypt(p_pin, v_row.pin_hash) = v_row.pin_hash then
    update public.ludo_admin_pin
    set failed_attempts = 0, locked_until = null, updated_at = now()
    where id = 1;
    return true;
  end if;
  update public.ludo_admin_pin
  set failed_attempts = failed_attempts + 1,
      locked_until = case when failed_attempts + 1 >= 5
        then now() + interval '15 minutes' else locked_until end,
      updated_at = now()
  where id = 1;
  return false;
end;
$$;

-- Set the PIN for the first time, or change it with the current PIN.
-- p_current_pin must be null when no PIN exists yet, and must match the
-- existing PIN otherwise — so nobody else can take over the panel.
create or replace function public.ludo_admin_set_pin(
  p_pin text, p_current_pin text default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_exists boolean;
begin
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    raise exception 'PIN must be 4 to 8 digits';
  end if;
  select exists (select 1 from public.ludo_admin_pin where id = 1) into v_exists;
  if v_exists then
    if p_current_pin is null or not public.ludo_admin_verify_pin(p_current_pin) then
      raise exception 'Current PIN is wrong';
    end if;
    update public.ludo_admin_pin
    set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf')),
        failed_attempts = 0, locked_until = null, updated_at = now()
    where id = 1;
  else
    insert into public.ludo_admin_pin (id, pin_hash)
    values (1, extensions.crypt(p_pin, extensions.gen_salt('bf')));
  end if;
  return true;
end;
$$;

-- Login check used by the /admin page. Returns false while locked out.
create or replace function public.ludo_admin_check_pin(p_pin text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.ludo_admin_verify_pin(p_pin);
end;
$$;

-- ------------------------------------------------- Phase C: admin reads
-- Full match list for the admin panel, simple rows only (date/time,
-- mode, player names, winner). Hidden rows are included so they can be
-- unhidden again; the public feed never sees them.
create or replace function public.ludo_admin_list_matches(
  p_pin text, p_limit integer default 100)
returns table (
  id uuid, played_at timestamptz, mode text,
  player_names text[], winner_name text, verified boolean, hidden boolean
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.ludo_admin_verify_pin(p_pin) then
    raise exception 'Wrong PIN';
  end if;
  return query
  select m.id, m.played_at, m.mode, m.player_names, m.winner_name,
         m.verified, m.hidden
  from public.ludo_match_history m
  order by m.played_at desc, m.id desc
  limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$$;

-- Overall numbers + per-day matches/users for the admin panel.
create or replace function public.ludo_admin_stats(p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  if not public.ludo_admin_verify_pin(p_pin) then
    raise exception 'Wrong PIN';
  end if;
  select jsonb_build_object(
    'total_matches', (select count(*) from public.ludo_match_history),
    'total_players', (select count(distinct name)
                      from public.ludo_match_history, unnest(player_names) as name),
    'online_matches', (select count(*) from public.ludo_match_history where mode = 'online'),
    'local_ai_matches', (select count(*) from public.ludo_match_history where mode in ('local', 'ai')),
    'hidden_matches', (select count(*) from public.ludo_match_history where hidden),
    'daily', (
      with days as (
        select played_at::date as day, count(*) as matches
        from public.ludo_match_history group by 1
      ),
      day_players as (
        select played_at::date as day, count(distinct name) as players
        from public.ludo_match_history, unnest(player_names) as name
        group by 1
      )
      select coalesce(jsonb_agg(
        jsonb_build_object('day', d.day, 'matches', d.matches,
                           'players', coalesce(p.players, 0))
        order by d.day desc), '[]'::jsonb)
      from days d left join day_players p on p.day = d.day
    )
  ) into v_result;
  return v_result;
end;
$$;

-- Local & AI matches grouped by player name: who played how many, who
-- won how many. Names only — the server never shows device keys here.
create or replace function public.ludo_admin_local_by_name(p_pin text)
returns table (name text, played bigint, won bigint)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.ludo_admin_verify_pin(p_pin) then
    raise exception 'Wrong PIN';
  end if;
  return query
  select n.name, count(*)::bigint,
         count(*) filter (where m.winner_name = n.name)::bigint
  from public.ludo_match_history m, unnest(m.player_names) as n(name)
  where m.mode in ('local', 'ai')
  group by n.name
  order by count(*) desc, n.name;
end;
$$;

-- ----------------------------------------------- Phase C: admin actions
-- Hide (reversible) or unhide a match. Hidden matches leave the public
-- feed but stay in the admin list.
create or replace function public.ludo_admin_set_hidden(
  p_pin text, p_match_id uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.ludo_admin_verify_pin(p_pin) then
    raise exception 'Wrong PIN';
  end if;
  update public.ludo_match_history set hidden = p_hidden where id = p_match_id;
end;
$$;

-- Delete a match for good.
create or replace function public.ludo_admin_delete_match(
  p_pin text, p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.ludo_admin_verify_pin(p_pin) then
    raise exception 'Wrong PIN';
  end if;
  delete from public.ludo_match_history where id = p_match_id;
end;
$$;

-- Run the daily retention cleanup now (same function pg_cron calls).
create or replace function public.ludo_admin_cleanup(p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.ludo_admin_verify_pin(p_pin) then
    raise exception 'Wrong PIN';
  end if;
  return public.ludo_match_cleanup();
end;
$$;

-- ---------------------------------------------------------------- grants
-- The app talks to Supabase with the publishable (anon) key, so every
-- function the client calls needs EXECUTE for anon. The PIN check inside
-- each admin function is what protects admin data — not the grant.
grant execute on function public.ludo_record_online_match(text[], text) to anon, authenticated;
grant execute on function public.ludo_upload_local_match(text[], text, text, timestamptz, text) to anon, authenticated;
grant execute on function public.ludo_list_public_matches(integer) to anon, authenticated;
grant execute on function public.ludo_match_cleanup() to anon, authenticated;
grant execute on function public.ludo_admin_pin_status() to anon, authenticated;
grant execute on function public.ludo_admin_set_pin(text, text) to anon, authenticated;
grant execute on function public.ludo_admin_check_pin(text) to anon, authenticated;
grant execute on function public.ludo_admin_list_matches(text, integer) to anon, authenticated;
grant execute on function public.ludo_admin_stats(text) to anon, authenticated;
grant execute on function public.ludo_admin_local_by_name(text) to anon, authenticated;
grant execute on function public.ludo_admin_set_hidden(text, uuid, boolean) to anon, authenticated;
grant execute on function public.ludo_admin_delete_match(text, uuid) to anon, authenticated;
grant execute on function public.ludo_admin_cleanup(text) to anon, authenticated;

-- ------------------------------------------------------- daily schedule
-- Try to run the cleanup every day at 03:00 UTC with pg_cron. If pg_cron
-- is not enabled on this project the block only logs a notice and the
-- migration still succeeds — the admin panel's cleanup button and the
-- callable ludo_match_cleanup() remain the fallback.
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron extension could not be created: %', sqlerrm;
  end;
  begin
    perform cron.schedule(
      'ludo-match-history-cleanup',
      '0 3 * * *',
      'select public.ludo_match_cleanup();'
    );
  exception when others then
    raise notice 'pg_cron job could not be scheduled: %', sqlerrm;
  end;
end $$;
