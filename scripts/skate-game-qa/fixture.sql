-- Disposable, minimal pre-migration schema. The original table DDL isn't in Git.
create role authenticated;
create role anon;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated;
create table profiles(id uuid primary key);
insert into profiles select ('00000000-0000-0000-0000-00000000000'||n)::uuid from generate_series(1,3) n;
create table media(id uuid primary key,user_id uuid references profiles);
insert into media select id,id from profiles;
create table skate_games(
 id uuid primary key default gen_random_uuid(),challenger_id uuid not null,opponent_id uuid not null,
 status text,current_turn uuid,winner_id uuid,challenger_letters text,opponent_letters text,completed_at timestamptz
);
create table skate_game_turns(
 game_id uuid references skate_games,player_id uuid,media_id uuid references media,
 trick_name text,matched boolean,turn_number integer
);
alter table skate_games enable row level security;
create policy "Users can view their games" on skate_games for select using(false);
