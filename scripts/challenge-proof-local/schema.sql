-- Private challenge upload smoke fixture; NOT a production migration.
-- Core table column types/defaults/nullability, constraints, ACL/RLS, RPCs and trigger definitions
-- copied from a read-only production catalog query. Related users/profiles/crew/spot rows are
-- intentionally reduced fixture projections. No production data copied.
-- MAINTAIN ACL is intentionally omitted for compatibility with the local PostgreSQL version.
SET search_path TO public, extensions;
CREATE SCHEMA IF NOT EXISTS private;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE TABLE public.users(id uuid PRIMARY KEY REFERENCES auth.users(id));
CREATE TABLE public.profiles(id uuid PRIMARY KEY REFERENCES auth.users(id),xp integer DEFAULT 0,level integer DEFAULT 1,updated_at timestamptz DEFAULT now());
CREATE TABLE public.crews(id uuid PRIMARY KEY);
CREATE TABLE public.skateparks(id uuid PRIMARY KEY);
CREATE TABLE public.skate_spots(id uuid PRIMARY KEY);
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skateparks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skate_spots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.users,public.profiles,public.crews,public.skateparks,public.skate_spots FROM anon,authenticated;
GRANT ALL ON public.users,public.profiles,public.crews,public.skateparks,public.skate_spots TO service_role;
CREATE TABLE public.bounties (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "crew_id" uuid,
  "created_by" uuid,
  "park_id" uuid,
  "park_name" text,
  "trick_name" text NOT NULL,
  "description" text,
  "xp_reward" integer DEFAULT 500,
  "claimed_by" uuid,
  "claim_video_url" text,
  "status" text DEFAULT 'open'::text,
  "expires_at" timestamp with time zone DEFAULT (now() + '7 days'::interval),
  "created_at" timestamp with time zone DEFAULT now(),
  "is_official" boolean NOT NULL DEFAULT false,
  "official_key" text,
  "difficulty" text
);
ALTER TABLE public.bounties ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.bounty_submission_votes (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "submission_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "vote" text NOT NULL,
  "voted_at" timestamp with time zone NOT NULL DEFAULT now()
);
ALTER TABLE public.bounty_submission_votes ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.bounty_submissions (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "bounty_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "media_id" uuid NOT NULL,
  "video_url" text NOT NULL,
  "trick_name" text NOT NULL,
  "status" text NOT NULL DEFAULT 'PENDING'::text,
  "stomped_votes" integer NOT NULL DEFAULT 0,
  "bail_votes" integer NOT NULL DEFAULT 0,
  "submitted_at" timestamp with time zone NOT NULL DEFAULT now(),
  "approved_at" timestamp with time zone
);
ALTER TABLE public.bounty_submissions ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.challenge_completions (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "challenge_id" uuid NOT NULL,
  "progress" jsonb DEFAULT '{}'::jsonb,
  "completed" boolean DEFAULT false,
  "completed_at" timestamp with time zone,
  "video_url" text,
  "verified" boolean DEFAULT false,
  "verified_by" uuid,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
ALTER TABLE public.challenge_completions ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.challenge_submissions (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "challenge_id" uuid,
  "user_id" uuid,
  "video_url" text NOT NULL,
  "spot_id" uuid,
  "stomped_votes" integer DEFAULT 0,
  "bail_votes" integer DEFAULT 0,
  "status" text DEFAULT 'PENDING'::text,
  "submitted_at" timestamp with time zone DEFAULT now(),
  "approved_at" timestamp with time zone
);
ALTER TABLE public.challenge_submissions ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.challenges (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "spot_id" uuid,
  "trick" text NOT NULL,
  "challenger_id" uuid,
  "status" text DEFAULT 'pending'::text,
  "title" text,
  "description" text,
  "xp_reward" integer DEFAULT 50,
  "created_at" timestamp with time zone DEFAULT now(),
  "completed_by" uuid,
  "completed_at" timestamp with time zone,
  "video_url" text,
  "challenge_type" text NOT NULL,
  "difficulty" integer DEFAULT 1,
  "issued_by_user_id" uuid,
  "bounty_multiplier" numeric DEFAULT 1.0,
  "last_bounty_increase" timestamp with time zone,
  "active" boolean DEFAULT true,
  "starts_at" timestamp with time zone DEFAULT now(),
  "expires_at" timestamp with time zone,
  "mission_category" text,
  "min_skill_level" text,
  "max_skill_level" text,
  "requirement_type" text,
  "requirement_value" integer DEFAULT 1,
  "requirement_meta" jsonb DEFAULT '{}'::jsonb,
  "is_auto_generated" boolean DEFAULT false,
  "template_key" text
);
ALTER TABLE public.challenges ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.media (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "user_id" uuid,
  "type" text,
  "url" text NOT NULL,
  "thumbnail_url" text,
  "file_size" integer,
  "duration" integer,
  "caption" text,
  "trick_name" text,
  "spot_id" uuid,
  "likes_count" integer DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now()
);
ALTER TABLE public.media ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.submission_votes (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "submission_id" uuid,
  "user_id" uuid,
  "vote" text NOT NULL,
  "voted_at" timestamp with time zone DEFAULT now()
);
ALTER TABLE public.submission_votes ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.mission_progress_events (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_mission_id" uuid NOT NULL,
  "event_key" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
ALTER TABLE public.mission_progress_events ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.user_missions (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "challenge_id" uuid NOT NULL,
  "progress_current" integer NOT NULL DEFAULT 0,
  "progress_target" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'active'::text,
  "assigned_at" timestamp with time zone NOT NULL DEFAULT now(),
  "completed_at" timestamp with time zone
);
ALTER TABLE public.user_missions ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.xp_reward_ledger (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "reward_key" text NOT NULL,
  "source" text NOT NULL,
  "xp_amount" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "applied_at" timestamp with time zone
);
ALTER TABLE public.xp_reward_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bounties ADD CONSTRAINT "bounties_difficulty_check" CHECK ((difficulty = ANY (ARRAY['beginner'::text, 'intermediate'::text, 'advanced'::text, 'expert'::text])));
ALTER TABLE public.bounties ADD CONSTRAINT "bounties_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'claimed'::text, 'expired'::text])));
ALTER TABLE public.bounties ADD CONSTRAINT "bounties_xp_reward_safe" CHECK (((xp_reward IS NOT NULL) AND ((xp_reward >= 25) AND (xp_reward <= 2000))));
ALTER TABLE public.bounties ADD CONSTRAINT "bounties_pkey" PRIMARY KEY (id);
ALTER TABLE public.bounty_submission_votes ADD CONSTRAINT "bounty_submission_votes_vote_check" CHECK ((vote = ANY (ARRAY['STOMPED'::text, 'BAIL'::text])));
ALTER TABLE public.bounty_submission_votes ADD CONSTRAINT "bounty_submission_votes_pkey" PRIMARY KEY (id);
ALTER TABLE public.bounty_submission_votes ADD CONSTRAINT "bounty_submission_votes_submission_id_user_id_key" UNIQUE (submission_id, user_id);
ALTER TABLE public.bounty_submissions ADD CONSTRAINT "bounty_submissions_status_check" CHECK ((status = ANY (ARRAY['PENDING'::text, 'APPROVED'::text, 'REJECTED'::text])));
ALTER TABLE public.bounty_submissions ADD CONSTRAINT "bounty_submissions_pkey" PRIMARY KEY (id);
ALTER TABLE public.challenge_completions ADD CONSTRAINT "challenge_completions_pkey" PRIMARY KEY (id);
ALTER TABLE public.challenge_completions ADD CONSTRAINT "challenge_completions_user_id_challenge_id_key" UNIQUE (user_id, challenge_id);
ALTER TABLE public.challenge_submissions ADD CONSTRAINT "challenge_submissions_status_check" CHECK ((status = ANY (ARRAY['PENDING'::text, 'APPROVED'::text, 'REJECTED'::text])));
ALTER TABLE public.challenge_submissions ADD CONSTRAINT "challenge_submissions_pkey" PRIMARY KEY (id);
ALTER TABLE public.challenge_submissions ADD CONSTRAINT "challenge_submissions_challenge_id_user_id_key" UNIQUE (challenge_id, user_id);
ALTER TABLE public.challenges ADD CONSTRAINT "challenges_challenge_type_check" CHECK ((challenge_type = ANY (ARRAY['DAILY'::text, 'SPOT_SPECIFIC'::text, 'USER_ISSUED'::text, 'WEEKLY'::text, 'BOUNTY'::text])));
ALTER TABLE public.challenges ADD CONSTRAINT "challenges_difficulty_check" CHECK (((difficulty >= 1) AND (difficulty <= 5)));
ALTER TABLE public.challenges ADD CONSTRAINT "challenges_max_skill_level_check" CHECK ((max_skill_level = ANY (ARRAY['beginner'::text, 'intermediate'::text, 'advanced'::text, 'pro'::text])));
ALTER TABLE public.challenges ADD CONSTRAINT "challenges_min_skill_level_check" CHECK ((min_skill_level = ANY (ARRAY['beginner'::text, 'intermediate'::text, 'advanced'::text, 'pro'::text])));
ALTER TABLE public.challenges ADD CONSTRAINT "challenges_mission_category_check" CHECK ((mission_category = ANY (ARRAY['trick'::text, 'exploration'::text, 'community'::text, 'progression'::text, 'secret'::text])));
ALTER TABLE public.challenges ADD CONSTRAINT "challenges_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'completed'::text])));
ALTER TABLE public.challenges ADD CONSTRAINT "challenges_pkey" PRIMARY KEY (id);
ALTER TABLE public.media ADD CONSTRAINT "media_type_check" CHECK ((type = ANY (ARRAY['photo'::text, 'video'::text])));
ALTER TABLE public.media ADD CONSTRAINT "media_pkey" PRIMARY KEY (id);
ALTER TABLE public.submission_votes ADD CONSTRAINT "submission_votes_vote_check" CHECK ((vote = ANY (ARRAY['STOMPED'::text, 'BAIL'::text])));
ALTER TABLE public.submission_votes ADD CONSTRAINT "submission_votes_pkey" PRIMARY KEY (id);
ALTER TABLE public.submission_votes ADD CONSTRAINT "submission_votes_submission_id_user_id_key" UNIQUE (submission_id, user_id);
ALTER TABLE public.mission_progress_events ADD CONSTRAINT "mission_progress_events_pkey" PRIMARY KEY (id);
ALTER TABLE public.mission_progress_events ADD CONSTRAINT "mission_progress_events_user_mission_id_event_key_key" UNIQUE (user_mission_id, event_key);
ALTER TABLE public.user_missions ADD CONSTRAINT "user_missions_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'completed'::text, 'expired'::text])));
ALTER TABLE public.user_missions ADD CONSTRAINT "user_missions_pkey" PRIMARY KEY (id);
ALTER TABLE public.user_missions ADD CONSTRAINT "user_missions_user_id_challenge_id_key" UNIQUE (user_id, challenge_id);
ALTER TABLE public.xp_reward_ledger ADD CONSTRAINT "xp_reward_ledger_xp_amount_check" CHECK (((xp_amount > 0) AND (xp_amount <= 500)));
ALTER TABLE public.xp_reward_ledger ADD CONSTRAINT "xp_reward_ledger_pkey" PRIMARY KEY (id);
ALTER TABLE public.xp_reward_ledger ADD CONSTRAINT "xp_reward_ledger_user_id_reward_key_key" UNIQUE (user_id, reward_key);
ALTER TABLE public.bounties ADD CONSTRAINT "bounties_claimed_by_fkey" FOREIGN KEY (claimed_by) REFERENCES public.profiles(id);
ALTER TABLE public.bounties ADD CONSTRAINT "bounties_created_by_fkey" FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.bounties ADD CONSTRAINT "bounties_crew_id_fkey" FOREIGN KEY (crew_id) REFERENCES public.crews(id) ON DELETE CASCADE;
ALTER TABLE public.bounty_submission_votes ADD CONSTRAINT "bounty_submission_votes_submission_id_fkey" FOREIGN KEY (submission_id) REFERENCES public.bounty_submissions(id) ON DELETE CASCADE;
ALTER TABLE public.bounty_submission_votes ADD CONSTRAINT "bounty_submission_votes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.bounty_submissions ADD CONSTRAINT "bounty_submissions_bounty_id_fkey" FOREIGN KEY (bounty_id) REFERENCES public.bounties(id) ON DELETE CASCADE;
ALTER TABLE public.bounty_submissions ADD CONSTRAINT "bounty_submissions_media_id_fkey" FOREIGN KEY (media_id) REFERENCES public.media(id) ON DELETE CASCADE;
ALTER TABLE public.bounty_submissions ADD CONSTRAINT "bounty_submissions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.challenge_completions ADD CONSTRAINT "challenge_completions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.challenge_completions ADD CONSTRAINT "challenge_completions_verified_by_fkey" FOREIGN KEY (verified_by) REFERENCES public.profiles(id);
ALTER TABLE public.challenge_submissions ADD CONSTRAINT "challenge_submissions_challenge_id_fkey" FOREIGN KEY (challenge_id) REFERENCES public.challenges(id) ON DELETE CASCADE;
ALTER TABLE public.challenge_submissions ADD CONSTRAINT "challenge_submissions_spot_id_fkey" FOREIGN KEY (spot_id) REFERENCES public.skateparks(id) ON DELETE SET NULL;
ALTER TABLE public.challenge_submissions ADD CONSTRAINT "challenge_submissions_user_auth_fkey" FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE public.challenge_submissions ADD CONSTRAINT "challenge_submissions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE NOT VALID;
ALTER TABLE public.challenges ADD CONSTRAINT "challenges_challenger_id_fkey" FOREIGN KEY (challenger_id) REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE public.challenges ADD CONSTRAINT "challenges_completed_by_fkey" FOREIGN KEY (completed_by) REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.challenges ADD CONSTRAINT "challenges_issued_by_user_id_fkey" FOREIGN KEY (issued_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.challenges ADD CONSTRAINT "challenges_spot_id_fkey" FOREIGN KEY (spot_id) REFERENCES public.skate_spots(id) ON DELETE CASCADE;
ALTER TABLE public.media ADD CONSTRAINT "media_spot_id_fkey" FOREIGN KEY (spot_id) REFERENCES public.skate_spots(id) ON DELETE SET NULL;
ALTER TABLE public.media ADD CONSTRAINT "media_user_id_fkey" FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.submission_votes ADD CONSTRAINT "submission_votes_submission_id_fkey" FOREIGN KEY (submission_id) REFERENCES public.challenge_submissions(id) ON DELETE CASCADE;
ALTER TABLE public.submission_votes ADD CONSTRAINT "submission_votes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE public.mission_progress_events ADD CONSTRAINT "mission_progress_events_user_mission_id_fkey" FOREIGN KEY (user_mission_id) REFERENCES public.user_missions(id) ON DELETE CASCADE;
ALTER TABLE public.user_missions ADD CONSTRAINT "user_missions_challenge_id_fkey" FOREIGN KEY (challenge_id) REFERENCES public.challenges(id) ON DELETE CASCADE;
ALTER TABLE public.user_missions ADD CONSTRAINT "user_missions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.xp_reward_ledger ADD CONSTRAINT "xp_reward_ledger_user_id_fkey" FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
CREATE INDEX idx_bounties_status ON public.bounties USING btree (status);
CREATE UNIQUE INDEX idx_bounties_official_key ON public.bounties USING btree (official_key) WHERE (official_key IS NOT NULL);
CREATE INDEX idx_bounty_submission_votes_user ON public.bounty_submission_votes USING btree (user_id);
CREATE UNIQUE INDEX bounty_submissions_one_pending_per_user ON public.bounty_submissions USING btree (bounty_id, user_id) WHERE (status = 'PENDING'::text);
CREATE INDEX idx_bounty_submissions_pending ON public.bounty_submissions USING btree (submitted_at) WHERE (status = 'PENDING'::text);
CREATE INDEX idx_bounty_submissions_bounty ON public.bounty_submissions USING btree (bounty_id);
CREATE INDEX idx_bounty_submissions_media_id ON public.bounty_submissions USING btree (media_id);
CREATE INDEX idx_bounty_submissions_user_id ON public.bounty_submissions USING btree (user_id);
CREATE INDEX idx_submissions_status ON public.challenge_submissions USING btree (status);
CREATE INDEX idx_submissions_challenge ON public.challenge_submissions USING btree (challenge_id);
CREATE INDEX idx_submissions_user ON public.challenge_submissions USING btree (user_id);
CREATE INDEX idx_challenge_submissions_pending ON public.challenge_submissions USING btree (submitted_at) WHERE (status = 'PENDING'::text);
CREATE INDEX idx_challenge_submissions_spot_id ON public.challenge_submissions USING btree (spot_id);
CREATE INDEX idx_challenges_status ON public.challenges USING btree (status);
CREATE INDEX idx_challenges_created_at ON public.challenges USING btree (created_at DESC);
CREATE INDEX idx_challenges_type ON public.challenges USING btree (challenge_type);
CREATE INDEX idx_challenges_active ON public.challenges USING btree (active) WHERE (active = true);
CREATE INDEX idx_challenges_spot ON public.challenges USING btree (spot_id);
CREATE INDEX idx_challenges_expires ON public.challenges USING btree (expires_at);
CREATE INDEX idx_challenges_auto_active ON public.challenges USING btree (is_auto_generated, active, challenge_type) WHERE (is_auto_generated = true);
CREATE INDEX idx_media_user ON public.media USING btree (user_id);
CREATE INDEX idx_media_spot ON public.media USING btree (spot_id);
CREATE INDEX idx_media_created ON public.media USING btree (created_at DESC);
CREATE INDEX idx_submission_votes_submission ON public.submission_votes USING btree (submission_id);
CREATE INDEX idx_submission_votes_user_id ON public.submission_votes USING btree (user_id);
REVOKE ALL ON public.bounties FROM PUBLIC,anon,authenticated,service_role;
GRANT ALL ON public.bounties TO service_role;
GRANT SELECT,TRUNCATE,TRIGGER,REFERENCES ON public.bounties TO anon,authenticated;
REVOKE ALL ON public.bounty_submission_votes FROM PUBLIC,anon,authenticated,service_role;
GRANT ALL ON public.bounty_submission_votes TO service_role;
GRANT SELECT,TRUNCATE,TRIGGER,REFERENCES ON public.bounty_submission_votes TO anon,authenticated;
REVOKE ALL ON public.bounty_submissions FROM PUBLIC,anon,authenticated,service_role;
GRANT ALL ON public.bounty_submissions TO service_role;
GRANT SELECT,TRUNCATE,TRIGGER,REFERENCES ON public.bounty_submissions TO anon,authenticated;
REVOKE ALL ON public.challenge_completions FROM PUBLIC,anon,authenticated,service_role;
GRANT ALL ON public.challenge_completions TO service_role;
GRANT SELECT,TRUNCATE,TRIGGER,REFERENCES ON public.challenge_completions TO anon,authenticated;
REVOKE ALL ON public.challenge_submissions FROM PUBLIC,anon,authenticated,service_role;
GRANT ALL ON public.challenge_submissions TO service_role;
GRANT SELECT,TRUNCATE,TRIGGER,REFERENCES ON public.challenge_submissions TO anon,authenticated;
REVOKE ALL ON public.challenges FROM PUBLIC,anon,authenticated,service_role;
GRANT ALL ON public.challenges TO service_role;
GRANT SELECT,TRUNCATE,TRIGGER,REFERENCES ON public.challenges TO anon,authenticated;
REVOKE ALL ON public.media FROM PUBLIC,anon,authenticated,service_role;
GRANT ALL ON public.media TO service_role;
GRANT ALL ON public.media TO anon,authenticated;
REVOKE ALL ON public.submission_votes FROM PUBLIC,anon,authenticated,service_role;
GRANT ALL ON public.submission_votes TO service_role;
GRANT SELECT,TRUNCATE,TRIGGER,REFERENCES ON public.submission_votes TO anon,authenticated;
REVOKE ALL ON public.mission_progress_events FROM PUBLIC,anon,authenticated,service_role;
GRANT ALL ON public.mission_progress_events TO service_role;
GRANT SELECT ON public.mission_progress_events TO authenticated;
REVOKE ALL ON public.user_missions FROM PUBLIC,anon,authenticated,service_role;
GRANT ALL ON public.user_missions TO service_role;
GRANT ALL ON public.user_missions TO anon,authenticated;
REVOKE ALL ON public.xp_reward_ledger FROM PUBLIC,anon,authenticated,service_role;
GRANT ALL ON public.xp_reward_ledger TO service_role;
GRANT SELECT,TRUNCATE,TRIGGER,REFERENCES ON public.xp_reward_ledger TO authenticated;
CREATE POLICY "bounties_read_actionable" ON public.bounties AS PERMISSIVE FOR SELECT TO public USING (((NOT COALESCE(is_official, false)) OR (( SELECT auth.uid() AS uid) IS NULL) OR (NOT (EXISTS ( SELECT 1
   FROM bounty_submissions bs
  WHERE ((bs.bounty_id = bounties.id) AND (bs.user_id = ( SELECT auth.uid() AS uid)) AND (bs.status = ANY (ARRAY['PENDING'::text, 'APPROVED'::text]))))))));
CREATE POLICY "Users can view own bounty votes" ON public.bounty_submission_votes AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Authenticated can view bounty submissions" ON public.bounty_submissions AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY "Users can create own completions" ON public.challenge_completions AS PERMISSIVE FOR INSERT TO public WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can view own completions" ON public.challenge_completions AS PERMISSIVE FOR SELECT TO public USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Public read submissions" ON public.challenge_submissions AS PERMISSIVE FOR SELECT TO public USING (true);
CREATE POLICY "Users insert submissions" ON public.challenge_submissions AS PERMISSIVE FOR INSERT TO public WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "authenticated_can_select_active_challenges" ON public.challenges AS PERMISSIVE FOR SELECT TO authenticated USING ((((COALESCE(active, false) = true) AND (COALESCE(expires_at, 'infinity'::timestamp with time zone) > now()) AND (COALESCE(starts_at, '-infinity'::timestamp with time zone) <= now())) OR (((issued_by_user_id)::text = (( SELECT auth.uid() AS uid))::text) OR ((challenger_id)::text = (( SELECT auth.uid() AS uid))::text))));
CREATE POLICY "Anyone can view media" ON public.media AS PERMISSIVE FOR SELECT TO public USING (true);
CREATE POLICY "Users can delete own media" ON public.media AS PERMISSIVE FOR DELETE TO public USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can upload own media with zero engagement" ON public.media AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (COALESCE(likes_count, 0) = 0) AND (url IS NOT NULL) AND (btrim(url) <> ''::text)));
CREATE POLICY "Users insert votes" ON public.submission_votes AS PERMISSIVE FOR INSERT TO public WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "skatetv_delete_own" ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated USING (((bucket_id = 'skatetv-clips'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));
CREATE POLICY "skatetv_upload" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'skatetv-clips'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)));
CREATE POLICY "skatetv_view" ON storage.objects AS PERMISSIVE FOR SELECT TO public USING ((bucket_id = 'skatetv-clips'::text));
CREATE POLICY "Users can view own mission progress events" ON public.mission_progress_events AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM user_missions um
  WHERE ((um.id = mission_progress_events.user_mission_id) AND (um.user_id = ( SELECT auth.uid() AS uid))))));
CREATE POLICY "own_missions_read" ON public.user_missions AS PERMISSIVE FOR SELECT TO public USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "own_missions_update" ON public.user_missions AS PERMISSIVE FOR UPDATE TO public USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "users_view_own_xp_rewards" ON public.xp_reward_ledger AS PERMISSIVE FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));
CREATE OR REPLACE FUNCTION public.submit_bounty_claim(p_bounty_id uuid, p_media_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user_id uuid:=auth.uid(); v_video_url text; v_media_type text; v_trick_name text; v_status text; v_claimed_by uuid; v_created_by uuid; v_expires_at timestamptz; v_submission_id uuid; v_existing_status text;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;
  select m.url,m.type into v_video_url,v_media_type from public.media m where m.id=p_media_id and m.user_id=v_user_id;
  if not found or v_video_url is null then raise exception 'owned media proof not found'; end if;
  if v_media_type is distinct from 'video' then raise exception 'bounty proof must be a video'; end if;
  select b.trick_name,b.status,b.claimed_by,b.created_by,b.expires_at into v_trick_name,v_status,v_claimed_by,v_created_by,v_expires_at from public.bounties b where b.id=p_bounty_id for update;
  if not found then raise exception 'bounty not found'; end if;
  if v_status<>'open' or v_claimed_by is not null then raise exception 'bounty is no longer open'; end if;
  if v_created_by=v_user_id then raise exception 'you cannot claim your own bounty'; end if;
  if v_expires_at is not null and v_expires_at<=now() then update public.bounties set status='expired' where id=p_bounty_id; raise exception 'bounty has expired'; end if;
  select id,status into v_submission_id,v_existing_status from public.bounty_submissions where bounty_id=p_bounty_id and user_id=v_user_id order by submitted_at desc limit 1 for update;
  if found then
    if v_existing_status='PENDING' then raise exception 'you already have a pending submission for this bounty'; end if;
    if v_existing_status='APPROVED' then raise exception 'this bounty is already approved for your account'; end if;
    delete from public.bounty_submission_votes where submission_id=v_submission_id;
    update public.bounty_submissions set media_id=p_media_id,video_url=v_video_url,trick_name=v_trick_name,status='PENDING',stomped_votes=0,bail_votes=0,submitted_at=now(),approved_at=null where id=v_submission_id;
  else
    insert into public.bounty_submissions(bounty_id,user_id,media_id,video_url,trick_name) values(p_bounty_id,v_user_id,p_media_id,v_video_url,v_trick_name) returning id into v_submission_id;
  end if;
  return jsonb_build_object('success',true,'submission_id',v_submission_id,'status','PENDING');
end; $function$;
REVOKE ALL ON FUNCTION public.submit_bounty_claim(uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.submit_bounty_claim(uuid, uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.submit_challenge_proof(p_challenge_id uuid, p_media_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_video_url text;
  v_media_type text;
  v_active boolean;
  v_status text;
  v_challenger_id uuid;
  v_starts_at timestamptz;
  v_expires_at timestamptz;
  v_submission_id uuid;
  v_existing_status text;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;

  select m.url, m.type into v_video_url, v_media_type
  from public.media m
  where m.id = p_media_id and m.user_id = v_user_id;
  if not found or v_video_url is null then raise exception 'owned media proof not found'; end if;
  if v_media_type is distinct from 'video' then raise exception 'challenge proof must be a video'; end if;

  select active,status,challenger_id,starts_at,expires_at
    into v_active,v_status,v_challenger_id,v_starts_at,v_expires_at
  from public.challenges
  where id=p_challenge_id;
  if not found then raise exception 'challenge not found'; end if;
  if coalesce(v_active,false) is not true or v_status <> 'pending' then
    raise exception 'challenge is not active';
  end if;
  if v_challenger_id is not null and v_challenger_id <> v_user_id then
    raise exception 'this challenge belongs to another skater';
  end if;
  if v_starts_at is not null and v_starts_at > now() then raise exception 'challenge has not started'; end if;
  if v_expires_at is not null and v_expires_at <= now() then raise exception 'challenge has expired'; end if;

  select id,status into v_submission_id,v_existing_status
  from public.challenge_submissions
  where challenge_id=p_challenge_id and user_id=v_user_id
  for update;

  if found then
    if v_existing_status='PENDING' then raise exception 'you already have a pending submission'; end if;
    if v_existing_status='APPROVED' then raise exception 'challenge already approved for this account'; end if;

    delete from public.submission_votes where submission_id=v_submission_id;
    update public.challenge_submissions
    set video_url=v_video_url,
        status='PENDING',
        stomped_votes=0,
        bail_votes=0,
        submitted_at=now(),
        approved_at=null
    where id=v_submission_id;
  else
    insert into public.challenge_submissions(challenge_id,user_id,video_url,status)
    values(p_challenge_id,v_user_id,v_video_url,'PENDING')
    returning id into v_submission_id;
  end if;

  insert into public.challenge_completions(user_id,challenge_id,video_url,completed,verified,updated_at)
  values(v_user_id,p_challenge_id,v_video_url,false,false,now())
  on conflict(user_id,challenge_id) do update
  set video_url=excluded.video_url,
      completed=false,
      completed_at=null,
      verified=false,
      verified_by=null,
      updated_at=now();

  return jsonb_build_object('success',true,'submission_id',v_submission_id,'status','PENDING');
end;
$function$;
REVOKE ALL ON FUNCTION public.submit_challenge_proof(uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.submit_challenge_proof(uuid, uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.trg_mission_challenge_completed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.completed=true
     and (tg_op='INSERT' or old.completed is distinct from true)
     and new.user_id is not null then
    perform private.increment_mission_progress_once(
      new.user_id,
      'complete_challenge',
      'challenge_completion:'||new.id::text,
      1
    );
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION public.trg_mission_media_upload()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.user_id is not null then
    perform private.increment_mission_progress_once(new.user_id,'upload_clip','media:'||new.id::text,1);
  end if;
  return new;
end; $function$;
CREATE OR REPLACE FUNCTION private.increment_mission_progress_once(p_user_id uuid, p_requirement_type text, p_event_key text, p_increment integer DEFAULT 1)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
  v_inserted boolean;
begin
  if p_user_id is null or p_event_key is null or btrim(p_event_key) = '' or p_increment <= 0 then
    return;
  end if;

  for r in
    select um.id
    from public.user_missions um
    join public.challenges c on c.id = um.challenge_id
    where um.user_id = p_user_id
      and um.status = 'active'
      and c.requirement_type = p_requirement_type
      and (c.expires_at is null or c.expires_at > now())
  loop
    insert into public.mission_progress_events(user_mission_id, event_key)
    values (r.id, p_event_key)
    on conflict (user_mission_id, event_key) do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted then
      perform private.apply_mission_increment(r.id, p_user_id, p_increment);
    end if;
  end loop;
end;
$function$;
CREATE OR REPLACE FUNCTION private.apply_mission_increment(p_user_mission_id uuid, p_user_id uuid, p_increment integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_current integer;
  v_target integer;
  v_reward integer;
  v_next integer;
  v_remaining integer;
  v_chunk integer;
  v_chunk_index integer := 1;
  v_inserted boolean;
begin
  if p_increment <= 0 then return; end if;

  select um.progress_current, um.progress_target, greatest(0, coalesce(c.xp_reward,0))
    into v_current, v_target, v_reward
  from public.user_missions um
  join public.challenges c on c.id = um.challenge_id
  where um.id = p_user_mission_id
    and um.user_id = p_user_id
    and um.status = 'active'
  for update of um;

  if not found then return; end if;

  v_next := least(v_target, v_current + p_increment);

  if v_next < v_target then
    update public.user_missions
    set progress_current = v_next
    where id = p_user_mission_id and status = 'active';
    return;
  end if;

  update public.user_missions
  set progress_current = v_target,
      status = 'completed',
      completed_at = coalesce(completed_at, now())
  where id = p_user_mission_id and status = 'active';

  if not found or v_reward <= 0 then return; end if;

  v_remaining := v_reward;
  while v_remaining > 0 loop
    v_chunk := least(500, v_remaining);
    insert into public.xp_reward_ledger(user_id, reward_key, source, xp_amount)
    values (
      p_user_id,
      'mission:' || p_user_mission_id::text || ':' || v_chunk_index::text,
      'mission',
      v_chunk
    )
    on conflict (user_id, reward_key) do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted then
      perform public.increment_user_xp(p_user_id, v_chunk);
    end if;
    v_remaining := v_remaining - v_chunk;
    v_chunk_index := v_chunk_index + 1;
  end loop;
end;
$function$;
CREATE OR REPLACE FUNCTION public.increment_user_xp(p_user_id uuid, p_xp_amount integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ledger_id uuid;
begin
  if p_user_id is null then raise exception 'User is required'; end if;
  if p_xp_amount is null or p_xp_amount <= 0 or p_xp_amount > 500 then
    raise exception 'XP increment must be between 1 and 500';
  end if;

  select x.id into v_ledger_id
  from public.xp_reward_ledger x
  where x.user_id=p_user_id
    and x.xp_amount=p_xp_amount
    and x.applied_at is null
  order by x.created_at desc
  limit 1
  for update skip locked;

  if v_ledger_id is null then
    raise exception 'No unapplied reward-ledger entry matches this XP increment';
  end if;

  update public.xp_reward_ledger
  set applied_at=now()
  where id=v_ledger_id and applied_at is null;
  if not found then raise exception 'Reward-ledger entry was already consumed'; end if;

  perform set_config('skatequest.allow_xp_increase','1',true);
  update public.profiles
  set xp=coalesce(xp,0)+p_xp_amount,
      level=public.calculate_level(coalesce(xp,0)+p_xp_amount),
      updated_at=now()
  where id=p_user_id;
  if not found then raise exception 'Profile not found'; end if;
  perform set_config('skatequest.allow_xp_increase','0',true);
end;
$function$;
REVOKE ALL ON FUNCTION public.increment_user_xp(uuid,integer) FROM PUBLIC,anon,authenticated;
CREATE TRIGGER on_challenge_completed AFTER UPDATE ON public.challenge_completions FOR EACH ROW EXECUTE FUNCTION trg_mission_challenge_completed();
CREATE TRIGGER trg_challenge_completions_mission_progress AFTER INSERT OR UPDATE ON public.challenge_completions FOR EACH ROW EXECUTE FUNCTION trg_mission_challenge_completed();
CREATE TRIGGER on_media_uploaded AFTER INSERT ON public.media FOR EACH ROW EXECUTE FUNCTION trg_mission_media_upload();
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types) VALUES ('skatetv-clips','skatetv-clips',true,524288000,ARRAY['video/mp4','video/quicktime','video/mov','video/webm','image/jpeg','image/jpg','image/png','image/webp','image/heic','image/heif']);
NOTIFY pgrst, 'reload schema';

CREATE OR REPLACE FUNCTION public.calculate_level(xp_amount integer)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    -- Level formula: sqrt(xp / 100)
    -- Level 1: 0 XP, Level 2: 100 XP, Level 3: 400 XP, Level 10: 10000 XP
    RETURN GREATEST(1, FLOOR(SQRT(xp_amount / 100.0)) + 1)::INTEGER;
END;
$function$;
