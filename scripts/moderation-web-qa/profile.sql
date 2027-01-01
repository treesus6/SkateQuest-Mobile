-- Add only the profile fields the real login/router needs to the disposable moderation fixture.
alter table public.profiles
 add column username text not null,
 add column display_name text,
 add column avatar_url text,
 add column bio text,
 add column home_park_id uuid,
 add column city text,
 add column state text,
 add column xp integer default 0,
 add column level integer default 1,
 add column parks_visited integer default 0,
 add column challenges_completed integer default 0,
 add column tricks_landed integer default 0,
 add column total_sessions integer default 0,
 add column stance text,
 add column skill_level text,
 add column is_public boolean default true,
 add column created_at timestamp with time zone default now(),
 add column updated_at timestamp with time zone default now(),
 add column unlocked_tricks text[] default '{}'::text[],
 add column completed_challenges text[] default '{}'::text[],
 add column battle_pass_level integer default 0,
 add column battle_pass_xp integer default 0,
 add column charity_points integer default 0,
 add column total_hours_skated numeric default 0,
 add column current_streak integer default 0,
 add column longest_streak integer default 0,
 add column last_active_date date,
 add column birthdate date,
 add column is_minor boolean default false,
 add column parental_consent_given boolean default false,
 add column parent_email text,
 add column account_verified boolean default true,
 add column daily_streak integer default 0,
 add column last_daily_challenge date,
 add column push_token text,
 add column push_token_updated_at timestamp with time zone;
alter table public.profiles enable row level security;
create policy "Public profiles are viewable by everyone" on public.profiles for select to public using (is_public or id=(select auth.uid()));
grant select on public.profiles to authenticated,anon;
notify pgrst,'reload schema';

-- Real SkateTV feed selection uses these fields; fixture clips are metadata-only
-- synthetic report targets (not playback or upload evidence).
alter table public.skatetv_clips
 add column video_url text not null default 'http://127.0.0.1:4173/synthetic-clip.mp4',
 add column thumbnail_url text,
 add column title text not null default 'Existing synthetic clip',
 add column trick_name text,
 add column park_name text,
 add column featured boolean not null default false,
 add column created_at timestamptz not null default now();
notify pgrst,'reload schema';
