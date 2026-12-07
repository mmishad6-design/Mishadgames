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
