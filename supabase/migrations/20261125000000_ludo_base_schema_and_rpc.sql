-- Phase 1 (A1): base schema + the online RPCs App.tsx calls.
--
-- The two earlier migrations only added seat handling and move validation;
-- they assumed ludo_rooms / ludo_room_members and several RPCs already
-- existed, so a fresh database could never run online play, and the
-- create/join RPCs did not accept the p_player_names argument App.tsx
-- sends. This migration is the missing base: it creates the tables and
-- every RPC the client calls, and redefines create/join with the correct
-- signatures. It is safe to apply on a database where the earlier
-- migrations already ran (tables use IF NOT EXISTS, functions are
-- CREATE OR REPLACE / DROP + CREATE).
--
-- NOTE: applying this file to production is what makes online rooms work
-- again. It only adds tables/functions; it does not change existing rows.
-- The timestamp is deliberately earlier than the 20261126 migration: that
-- file ALTERs these tables, so on a fresh database this base migration
-- must run first. On a database where the earlier migrations already ran
-- it is still safe to apply now (IF NOT EXISTS / DROP + CREATE).

-- ---------------------------------------------------------------- tables
create table if not exists public.ludo_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  state jsonb not null,
  status text not null default 'waiting'
    check (status in ('waiting', 'playing', 'finished')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ludo_room_members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.ludo_rooms(id) on delete cascade,
  player_token uuid not null,
  player_index integer not null,
  player_indices integer[] not null default '{}',
  player_name text not null,
  left_at timestamptz,
  created_at timestamptz not null default now(),
  unique (room_id, player_token)
);

create table if not exists public.ludo_chat_messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.ludo_rooms(id) on delete cascade,
  player_index integer not null,
  player_name text not null,
  message text not null,
  created_at timestamptz not null default now()
);

create index if not exists ludo_room_members_room_idx
  on public.ludo_room_members (room_id);
create index if not exists ludo_chat_messages_room_idx
  on public.ludo_chat_messages (room_id, created_at desc, id desc);

-- ------------------------------------------------------- internal helpers
-- Fresh per-player state for a reset: same names/colours, all tokens home,
-- no "departed" flag. Used by the reset RPCs below.
create or replace function public.ludo_fresh_players(p_players jsonb)
returns jsonb
language sql immutable
set search_path to 'public', 'extensions'
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'name', p ->> 'name',
    'color', p ->> 'color',
    'ai', coalesce((p ->> 'ai')::boolean, false),
    'tokens', jsonb_build_array(
      jsonb_build_object('progress', -1), jsonb_build_object('progress', -1),
      jsonb_build_object('progress', -1), jsonb_build_object('progress', -1))
  ) order by ord), '[]'::jsonb)
  from jsonb_array_elements(p_players) with ordinality as e(p, ord);
$function$;

create or replace function public.ludo_fresh_state(p_players jsonb)
returns jsonb
language sql stable
set search_path to 'public', 'extensions'
as $function$
  select jsonb_build_object(
    'players', public.ludo_fresh_players(p_players),
    'turn', 0, 'dice', null, 'lastDice', null, 'choices', jsonb_build_array(),
    'message', 'Roll the dice to begin.',
    'champion', null, 'started', true,
    'resetRequest', null,
    'turnStartedAt', (extract(epoch from now()) * 1000)::bigint
  );
$function$;

-- ------------------------------------------- create / join (A1 signature fix)
-- App.tsx calls these with p_player_names (one typed name per seat on the
-- device). The old signatures only had p_name, so PostgREST rejected the
-- calls. DROP + CREATE is required: CREATE OR REPLACE cannot add a parameter.
drop function if exists public.ludo_create_room(text, uuid);
drop function if exists public.ludo_create_room(text, uuid, integer);
drop function if exists public.ludo_create_room(text, text[], uuid, integer);

create function public.ludo_create_room(
  p_name text, p_player_names text[] default null,
  p_token uuid default null, p_player_count integer default 1
)
returns table(room_code text, room_state jsonb)
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_code text;
  v_id uuid;
  v_state jsonb;
  v_players jsonb;
  v_indices integer[];
  v_first_name text;
begin
  if length(trim(coalesce(p_name, ''))) < 1 or length(trim(p_name)) > 20 then
    raise exception 'Enter a name between 1 and 20 characters';
  end if;
  if p_token is null then raise exception 'Invalid player token'; end if;
  if p_player_count < 1 or p_player_count > 4 then
    raise exception 'Choose 1 to 4 players on this device';
  end if;

  loop
    v_code := lpad((floor(random() * 1000000))::bigint::text, 6, '0');
    exit when not exists (select 1 from public.ludo_rooms r where r.code = v_code);
  end loop;

  v_indices := array(select generate_series(0, p_player_count - 1));
  v_first_name := coalesce(nullif(trim(p_player_names[1]), ''), trim(p_name));
  select jsonb_agg(jsonb_build_object(
    'name', coalesce(nullif(trim(p_player_names[(i + 1)::integer]), ''),
      case when i = 0 then trim(p_name) else trim(p_name) || ' ' || (i + 1)::text end),
    'color', (array['red', 'green', 'yellow', 'blue'])[i + 1],
    'ai', false,
    'tokens', jsonb_build_array(
      jsonb_build_object('progress', -1), jsonb_build_object('progress', -1),
      jsonb_build_object('progress', -1), jsonb_build_object('progress', -1)
    )
  ) order by i)
  into v_players
  from generate_series(0, p_player_count - 1) as s(i);

  v_state := jsonb_build_object(
    'players', v_players, 'turn', 0, 'dice', null, 'lastDice', null,
    'choices', jsonb_build_array(),
    'message', 'Waiting for players to join.', 'champion', null, 'started', false,
    'turnStartedAt', (extract(epoch from now()) * 1000)::bigint
  );
  insert into public.ludo_rooms(code, state, status)
    values (v_code, v_state, 'waiting') returning id into v_id;
  insert into public.ludo_room_members(room_id, player_token, player_index, player_indices, player_name)
    values (v_id, p_token, 0, v_indices, v_first_name);
  return query select v_code, v_state;
end
$function$;

drop function if exists public.ludo_join_room(text, text, uuid);
drop function if exists public.ludo_join_room(text, text, uuid, integer);
drop function if exists public.ludo_join_room(text, text, text[], uuid, integer);

create function public.ludo_join_room(
  p_code text, p_name text, p_player_names text[] default null,
  p_token uuid default null, p_player_count integer default 1
)
returns table(room_code text, room_state jsonb, your_index integer)
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_room public.ludo_rooms%rowtype;
  v_index integer;
  v_colors text[] := array['red', 'green', 'yellow', 'blue'];
  v_players jsonb;
  v_indices integer[];
  v_first_name text;
begin
  if p_code !~ '^[0-9]{6}$' then raise exception 'Room code must be 6 digits'; end if;
  if length(trim(coalesce(p_name, ''))) < 1 or length(trim(p_name)) > 20 then
    raise exception 'Enter a name between 1 and 20 characters';
  end if;
  if p_player_count < 1 or p_player_count > 4 then
    raise exception 'Choose 1 to 4 players on this device';
  end if;

  select * into v_room from public.ludo_rooms where code = p_code for update;
  if not found then raise exception 'Room not found'; end if;

  select player_index into v_index
  from public.ludo_room_members
  where room_id = v_room.id and player_token = p_token;
  if found then
    return query select v_room.code, v_room.state, v_index;
    return;
  end if;

  if v_room.status <> 'waiting' then raise exception 'This room has already started'; end if;
  v_index := jsonb_array_length(v_room.state -> 'players');
  if v_index + p_player_count > 4 then raise exception 'Not enough player slots left in this room'; end if;

  v_indices := array(select generate_series(v_index, v_index + p_player_count - 1));
  v_first_name := coalesce(nullif(trim(p_player_names[1]), ''), trim(p_name));
  select coalesce(v_room.state -> 'players', '[]'::jsonb) ||
    coalesce(jsonb_agg(jsonb_build_object(
      'name', coalesce(nullif(trim(p_player_names[(i - v_index + 1)::integer]), ''),
        case when i = v_index then trim(p_name) else trim(p_name) || ' ' || (i - v_index + 1)::text end),
      'color', v_colors[i + 1],
      'ai', false,
      'tokens', jsonb_build_array(
        jsonb_build_object('progress', -1), jsonb_build_object('progress', -1),
        jsonb_build_object('progress', -1), jsonb_build_object('progress', -1)
      )
    ) order by i), '[]'::jsonb)
  into v_players
  from generate_series(v_index, v_index + p_player_count - 1) as s(i);

  v_room.state := jsonb_set(v_room.state, '{players}', v_players);
  update public.ludo_rooms set state = v_room.state, updated_at = now() where id = v_room.id;
  insert into public.ludo_room_members(room_id, player_token, player_index, player_indices, player_name)
    values (v_room.id, p_token, v_index, v_indices, v_first_name);
  return query select v_room.code, v_room.state, v_index;
end
$function$;

-- ------------------------------------------------------------- room queries
create or replace function public.ludo_get_room(p_code text, p_token uuid)
returns table(room_code text, room_state jsonb, your_index integer)
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_room public.ludo_rooms%rowtype;
  v_index integer;
begin
  select * into v_room from public.ludo_rooms where code = p_code;
  if not found then raise exception 'Room not found'; end if;
  select player_index into v_index
  from public.ludo_room_members
  where room_id = v_room.id and player_token = p_token;
  if v_index is null then raise exception 'You are not a member of this room'; end if;
  return query select v_room.code, v_room.state, v_index;
end
$function$;

create or replace function public.ludo_start_room(p_code text, p_token uuid)
returns jsonb
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_room public.ludo_rooms%rowtype;
  v_index integer;
  v_count integer;
begin
  select * into v_room from public.ludo_rooms where code = p_code for update;
  if not found then raise exception 'Room not found'; end if;
  select player_index into v_index
  from public.ludo_room_members
  where room_id = v_room.id and player_token = p_token;
  if v_index is null then raise exception 'You are not a member of this room'; end if;
  if v_index <> 0 then raise exception 'Only the host can start the game'; end if;
  if v_room.status <> 'waiting' then raise exception 'This game has already started'; end if;
  v_count := jsonb_array_length(v_room.state -> 'players');
  if v_count < 2 then raise exception 'Need at least 2 players to start'; end if;

  v_room.state := jsonb_set(v_room.state, '{started}', 'true'::jsonb);
  v_room.state := jsonb_set(v_room.state, '{turn}', '0'::jsonb);
  v_room.state := jsonb_set(v_room.state, '{dice}', 'null'::jsonb);
  v_room.state := jsonb_set(v_room.state, '{message}', to_jsonb('Game started. Roll the dice!'::text));
  v_room.state := jsonb_set(v_room.state, '{turnStartedAt}', to_jsonb((extract(epoch from now()) * 1000)::bigint));
  update public.ludo_rooms
    set state = v_room.state, status = 'playing', updated_at = now()
    where id = v_room.id;
  return v_room.state;
end
$function$;

-- ------------------------------------------------------------ reset requests
-- A3: a reset used to need approval from EVERY device, including one that
-- had already left, so a departed player could stall the game forever.
-- "required" now counts only members who have not left, and when the host
-- has left any remaining player may request the reset.
create or replace function public.ludo_request_reset(p_code text, p_token uuid)
returns jsonb
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_room public.ludo_rooms%rowtype;
  v_index integer;
  v_host_left boolean;
  v_req jsonb;
  v_required integer;
  v_approvals jsonb;
  v_expires bigint;
begin
  select * into v_room from public.ludo_rooms where code = p_code for update;
  if not found then raise exception 'Room not found'; end if;
  select player_index into v_index
  from public.ludo_room_members
  where room_id = v_room.id and player_token = p_token;
  if v_index is null then raise exception 'You are not a member of this room'; end if;
  select exists(
    select 1 from public.ludo_room_members
    where room_id = v_room.id and player_index = 0 and left_at is not null
  ) into v_host_left;
  if v_index <> 0 and not v_host_left then
    raise exception 'Only the host can request a reset';
  end if;
  if v_room.status <> 'playing' then raise exception 'Game is not active'; end if;

  v_req := v_room.state -> 'resetRequest';
  if v_req is not null and (v_req ->> 'status') = 'pending'
     and coalesce((v_req ->> 'expiresAt')::bigint, 0) > (extract(epoch from now()) * 1000)::bigint then
    return v_room.state; -- a request is already pending
  end if;

  select count(*) into v_required
  from public.ludo_room_members
  where room_id = v_room.id and left_at is null;
  if v_required < 1 then raise exception 'No players left in this room'; end if;

  v_approvals := jsonb_build_array(v_index);
  v_expires := (extract(epoch from now()) * 1000)::bigint + 60000;
  if v_required = 1 then
    -- Only the requester is still here: reset straight away.
    v_room.state := public.ludo_fresh_state(v_room.state -> 'players');
    v_room.state := jsonb_set(v_room.state, '{resetRequest}', jsonb_build_object(
      'id', gen_random_uuid()::text, 'status', 'approved',
      'approvals', v_approvals, 'required', v_required, 'expiresAt', v_expires));
  else
    v_room.state := jsonb_set(v_room.state, '{resetRequest}', jsonb_build_object(
      'id', gen_random_uuid()::text, 'status', 'pending',
      'approvals', v_approvals, 'required', v_required, 'expiresAt', v_expires));
  end if;
  update public.ludo_rooms set state = v_room.state, updated_at = now() where id = v_room.id;
  return v_room.state;
end
$function$;

create or replace function public.ludo_respond_reset(
  p_code text, p_token uuid, p_request_id text, p_accept boolean
)
returns jsonb
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_room public.ludo_rooms%rowtype;
  v_index integer;
  v_req jsonb;
  v_approvals jsonb;
  v_required integer;
  v_now bigint;
begin
  select * into v_room from public.ludo_rooms where code = p_code for update;
  if not found then raise exception 'Room not found'; end if;
  select player_index into v_index
  from public.ludo_room_members
  where room_id = v_room.id and player_token = p_token;
  if v_index is null then raise exception 'You are not a member of this room'; end if;

  v_req := v_room.state -> 'resetRequest';
  if v_req is null or (v_req ->> 'id') <> p_request_id then
    raise exception 'No matching reset request';
  end if;
  if (v_req ->> 'status') <> 'pending' then return v_room.state; end if;

  v_now := (extract(epoch from now()) * 1000)::bigint;
  if coalesce((v_req ->> 'expiresAt')::bigint, 0) <= v_now then
    v_room.state := jsonb_set(v_room.state, '{resetRequest}',
      jsonb_set(v_req, '{status}', '"expired"'::jsonb));
    update public.ludo_rooms set state = v_room.state, updated_at = now() where id = v_room.id;
    return v_room.state;
  end if;

  if not p_accept then
    v_room.state := jsonb_set(v_room.state, '{resetRequest}',
      jsonb_set(v_req, '{status}', '"declined"'::jsonb));
    update public.ludo_rooms set state = v_room.state, updated_at = now() where id = v_room.id;
    return v_room.state;
  end if;

  v_approvals := coalesce(v_req -> 'approvals', '[]'::jsonb);
  if not (v_approvals @> to_jsonb(v_index)) then
    v_approvals := v_approvals || to_jsonb(v_index);
  end if;
  v_required := coalesce((v_req ->> 'required')::integer, 999);
  if jsonb_array_length(v_approvals) >= v_required then
    v_room.state := public.ludo_fresh_state(v_room.state -> 'players');
    v_room.state := jsonb_set(v_room.state, '{resetRequest}', jsonb_build_object(
      'id', p_request_id, 'status', 'approved',
      'approvals', v_approvals, 'required', v_required,
      'expiresAt', (v_req ->> 'expiresAt')::bigint));
  else
    v_room.state := jsonb_set(v_room.state, '{resetRequest}',
      jsonb_set(v_req, '{approvals}', v_approvals));
  end if;
  update public.ludo_rooms set state = v_room.state, updated_at = now() where id = v_room.id;
  return v_room.state;
end
$function$;

-- ---------------------------------------------------------------------- chat
create or replace function public.ludo_chat_list(p_code text, p_token uuid)
returns table(id bigint, player_index integer, player_name text, message text, created_at timestamptz)
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare v_room_id uuid;
begin
  select r.id into v_room_id
  from public.ludo_rooms r
  join public.ludo_room_members m on m.room_id = r.id
  where r.code = p_code and m.player_token = p_token;
  if v_room_id is null then raise exception 'You are not a member of this room'; end if;
  -- Newest first; the client reverses this into chronological order.
  return query select c.id, c.player_index, c.player_name, c.message, c.created_at
    from public.ludo_chat_messages c
    where c.room_id = v_room_id
    order by c.created_at desc, c.id desc limit 100;
end
$function$;

create or replace function public.ludo_chat_send(p_code text, p_token uuid, p_message text)
returns void
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_room_id uuid;
  v_index integer;
  v_name text;
  v_text text;
begin
  select r.id, m.player_index, m.player_name into v_room_id, v_index, v_name
  from public.ludo_rooms r
  join public.ludo_room_members m on m.room_id = r.id
  where r.code = p_code and m.player_token = p_token;
  if v_room_id is null then raise exception 'You are not a member of this room'; end if;
  v_text := trim(coalesce(p_message, ''));
  if length(v_text) < 1 or length(v_text) > 300 then
    raise exception 'Message must be 1 to 300 characters';
  end if;
  insert into public.ludo_chat_messages(room_id, player_index, player_name, message)
    values (v_room_id, v_index, v_name, v_text);
end
$function$;

create or replace function public.ludo_chat_clear(p_code text, p_token uuid)
returns void
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare v_room_id uuid;
begin
  select r.id into v_room_id
  from public.ludo_rooms r
  join public.ludo_room_members m on m.room_id = r.id
  where r.code = p_code and m.player_token = p_token;
  if v_room_id is null then raise exception 'You are not a member of this room'; end if;
  delete from public.ludo_chat_messages where room_id = v_room_id;
end
$function$;

-- ------------------------------------------- leave + skip turn (A3, new)
-- Leaving marks the device's seats "departed" instead of deleting them:
-- deleting seats mid-game would shift every other player's index.
-- A departed seat's turn is skipped automatically (see ludo_skip_turn),
-- and a reset no longer waits for it.
create or replace function public.ludo_leave_room(p_code text, p_token uuid)
returns jsonb
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_room public.ludo_rooms%rowtype;
  v_member public.ludo_room_members%rowtype;
  v_other public.ludo_room_members%rowtype;
  v_indices integer[];
  v_new_indices integer[];
  v_players jsonb;
  v_turn integer;
  v_count integer;
  v_next integer;
  v_i integer;
  v_alive integer;
  v_name text;
  v_last_name text;
begin
  select * into v_room from public.ludo_rooms where code = p_code for update;
  if not found then raise exception 'Room not found'; end if;
  select * into v_member
  from public.ludo_room_members
  where room_id = v_room.id and player_token = p_token;
  if not found then raise exception 'You are not a member of this room'; end if;
  if v_member.left_at is not null then return v_room.state; end if;

  v_indices := v_member.player_indices;
  update public.ludo_room_members set left_at = now() where id = v_member.id;

  if v_room.status = 'waiting' then
    -- Game has not started: drop the seats and re-index the players who
    -- are still here, so the host stays seat 0 and no slot stays empty.
    select coalesce(jsonb_agg(p order by ord), '[]'::jsonb) into v_players
    from jsonb_array_elements(v_room.state -> 'players') with ordinality as e(p, ord)
    where not ((ord - 1) = any(v_indices));
    for v_other in
      select * from public.ludo_room_members
      where room_id = v_room.id and left_at is null
    loop
      select coalesce(array_agg(
        old_idx - (select count(*)::integer from unnest(v_indices) r where r < old_idx)
        order by old_idx), '{}'::integer[])
      into v_new_indices
      from unnest(v_other.player_indices) as old_idx;
      update public.ludo_room_members
        set player_indices = v_new_indices, player_index = v_new_indices[1]
        where id = v_other.id;
    end loop;
    if jsonb_array_length(v_players) = 0 then
      delete from public.ludo_chat_messages where room_id = v_room.id;
      delete from public.ludo_rooms where id = v_room.id;
      return jsonb_build_object(
        'players', '[]'::jsonb, 'turn', 0, 'dice', null, 'lastDice', null,
        'choices', jsonb_build_array(), 'message', 'Room closed.',
        'champion', null, 'started', false);
    end if;
    v_room.state := jsonb_set(v_room.state, '{players}', v_players);
    update public.ludo_rooms set state = v_room.state, updated_at = now() where id = v_room.id;
    return v_room.state;
  end if;

  if v_room.status <> 'playing' then
    return v_room.state; -- finished game: nothing else to do
  end if;

  -- Playing: mark the seats departed in place (indices must not shift).
  foreach v_i in array v_indices loop
    if v_i < jsonb_array_length(v_room.state -> 'players') then
      v_room.state := jsonb_set(v_room.state,
        array['players', v_i::text, 'departed'], 'true'::jsonb);
    end if;
  end loop;

  select count(*) into v_alive
  from jsonb_array_elements(v_room.state -> 'players') p
  where coalesce((p ->> 'departed')::boolean, false) = false;

  if v_alive = 0 then
    v_room.state := jsonb_set(v_room.state, '{champion}', 'null'::jsonb);
    v_room.state := jsonb_set(v_room.state, '{message}',
      to_jsonb('Everyone left the game.'::text));
    update public.ludo_rooms
      set state = v_room.state, status = 'finished', updated_at = now()
      where id = v_room.id;
    return v_room.state;
  end if;

  if v_alive = 1 then
    select (p ->> 'name') into v_last_name
    from jsonb_array_elements(v_room.state -> 'players') p
    where coalesce((p ->> 'departed')::boolean, false) = false limit 1;
    v_room.state := jsonb_set(v_room.state, '{champion}', to_jsonb(v_last_name));
    v_room.state := jsonb_set(v_room.state, '{message}',
      to_jsonb((coalesce(v_last_name, 'The last player') || ' wins — the other players left the game.')::text));
    update public.ludo_rooms
      set state = v_room.state, status = 'finished', updated_at = now()
      where id = v_room.id;
    return v_room.state;
  end if;

  -- More than one player left: if it was a departed player's turn, pass it on.
  v_turn := (v_room.state ->> 'turn')::integer;
  v_count := jsonb_array_length(v_room.state -> 'players');
  if coalesce(((v_room.state -> 'players' -> v_turn) ->> 'departed')::boolean, false) then
    v_next := v_turn;
    for v_i in 1 .. v_count loop
      v_next := (v_next + 1) % v_count;
      exit when not coalesce(((v_room.state -> 'players' -> v_next) ->> 'departed')::boolean, false);
    end loop;
    v_name := (v_room.state -> 'players' -> v_turn) ->> 'name';
    v_room.state := jsonb_set(v_room.state, '{turn}', to_jsonb(v_next));
    v_room.state := jsonb_set(v_room.state, '{dice}', 'null'::jsonb);
    v_room.state := jsonb_set(v_room.state, '{choices}', '[]'::jsonb);
    v_room.state := jsonb_set(v_room.state, '{message}',
      to_jsonb((coalesce(v_name, 'A player') || ' left the game. Turn passes.')::text));
    v_room.state := jsonb_set(v_room.state, '{turnStartedAt}',
      to_jsonb((extract(epoch from now()) * 1000)::bigint));
  end if;
  update public.ludo_rooms set state = v_room.state, updated_at = now() where id = v_room.id;
  return v_room.state;
end
$function$;

-- Any remaining player may call this when the current turn has been idle
-- for 45s (turnStartedAt is set by start/roll/move) or the current player
-- has left. It only passes the turn — it never moves a token — so it can
-- never corrupt the game state. Rooms created before turnStartedAt existed
-- (null) are treated as timed out.
create or replace function public.ludo_skip_turn(p_code text, p_token uuid)
returns jsonb
language plpgsql security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_room public.ludo_rooms%rowtype;
  v_index integer;
  v_turn integer;
  v_count integer;
  v_next integer;
  v_i integer;
  v_started bigint;
  v_now bigint;
  v_departed boolean;
  v_name text;
  v_next_name text;
begin
  select * into v_room from public.ludo_rooms where code = p_code for update;
  if not found then raise exception 'Room not found'; end if;
  select player_index into v_index
  from public.ludo_room_members
  where room_id = v_room.id and player_token = p_token;
  if v_index is null then raise exception 'You are not a member of this room'; end if;
  if v_room.status <> 'playing' then raise exception 'Game is not active'; end if;
  if v_room.state -> 'resetRequest' ->> 'status' = 'pending'
     and coalesce((v_room.state -> 'resetRequest' ->> 'expiresAt')::bigint, 0) >
       (extract(epoch from now()) * 1000)::bigint then
    raise exception 'A reset request is pending';
  end if;

  v_turn := (v_room.state ->> 'turn')::integer;
  v_count := jsonb_array_length(v_room.state -> 'players');
  v_departed := coalesce(((v_room.state -> 'players' -> v_turn) ->> 'departed')::boolean, false);
  v_started := coalesce((v_room.state ->> 'turnStartedAt')::bigint, 0);
  v_now := (extract(epoch from now()) * 1000)::bigint;
  if not v_departed and v_now - v_started < 45000 then
    raise exception 'Turn has not timed out yet';
  end if;

  v_next := v_turn;
  for v_i in 1 .. v_count loop
    v_next := (v_next + 1) % v_count;
    exit when not coalesce(((v_room.state -> 'players' -> v_next) ->> 'departed')::boolean, false);
  end loop;
  if v_next = v_turn then raise exception 'No other player is left in the game'; end if;

  v_name := (v_room.state -> 'players' -> v_turn) ->> 'name';
  v_next_name := (v_room.state -> 'players' -> v_next) ->> 'name';
  v_room.state := jsonb_set(v_room.state, '{turn}', to_jsonb(v_next));
  v_room.state := jsonb_set(v_room.state, '{dice}', 'null'::jsonb);
  v_room.state := jsonb_set(v_room.state, '{choices}', '[]'::jsonb);
  v_room.state := jsonb_set(v_room.state, '{message}', to_jsonb(case
    when v_departed then
      coalesce(v_name, 'A player') || ' left the game. Turn passes to ' ||
      coalesce(v_next_name, 'the next player') || '.'
    else
      coalesce(v_name, 'A player') || ' ran out of time. Turn passes to ' ||
      coalesce(v_next_name, 'the next player') || '.'
  end::text));
  v_room.state := jsonb_set(v_room.state, '{turnStartedAt}', to_jsonb(v_now));
  update public.ludo_rooms set state = v_room.state, updated_at = now() where id = v_room.id;
  return v_room.state;
end
$function$;
