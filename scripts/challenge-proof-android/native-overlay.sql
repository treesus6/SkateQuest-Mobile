-- Native QA supplementary schema: run after challenge-proof-local/schema.sql only on disposable local Supabase.
-- Home navigation support uses public-profile fields and synthetic empty ancillary relations; no real rows.
-- Required challenge and bounty paths use live proof schema/RPCs verbatim from base fixture.
SET search_path TO public,extensions;
ALTER TABLE public.profiles ADD COLUMN "username" text NOT NULL;
ALTER TABLE public.profiles ADD COLUMN "display_name" text;
ALTER TABLE public.profiles ADD COLUMN "avatar_url" text;
ALTER TABLE public.profiles ADD COLUMN "bio" text;
ALTER TABLE public.profiles ADD COLUMN "home_park_id" uuid;
ALTER TABLE public.profiles ADD COLUMN "city" text;
ALTER TABLE public.profiles ADD COLUMN "state" text;
ALTER TABLE public.profiles ADD COLUMN "parks_visited" integer DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN "challenges_completed" integer DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN "tricks_landed" integer DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN "total_sessions" integer DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN "stance" text;
ALTER TABLE public.profiles ADD COLUMN "skill_level" text;
ALTER TABLE public.profiles ADD COLUMN "is_public" boolean DEFAULT true;
ALTER TABLE public.profiles ADD COLUMN "created_at" timestamp with time zone DEFAULT now();
ALTER TABLE public.profiles ADD COLUMN "unlocked_tricks" text[] DEFAULT '{}'::text[];
ALTER TABLE public.profiles ADD COLUMN "completed_challenges" text[] DEFAULT '{}'::text[];
ALTER TABLE public.profiles ADD COLUMN "battle_pass_level" integer DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN "battle_pass_xp" integer DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN "charity_points" integer DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN "total_hours_skated" numeric DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN "current_streak" integer DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN "longest_streak" integer DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN "last_active_date" date;
ALTER TABLE public.profiles ADD COLUMN "daily_streak" integer DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN "last_daily_challenge" date;
ALTER TABLE public.crews ADD COLUMN name text NOT NULL;
CREATE TABLE public.activity_feed (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "activity_type" text NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "xp_earned" integer NOT NULL DEFAULT 0,
  "media_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
ALTER TABLE public.activity_feed ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_feed ADD CONSTRAINT "activity_feed_media_id_fkey" FOREIGN KEY (media_id) REFERENCES media(id) ON DELETE SET NULL;
ALTER TABLE public.activity_feed ADD CONSTRAINT "activity_feed_pkey" PRIMARY KEY (id);
ALTER TABLE public.activity_feed ADD CONSTRAINT "activity_feed_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
REVOKE ALL ON public.activity_feed FROM anon,authenticated,PUBLIC;
GRANT SELECT ON public.activity_feed TO authenticated;
GRANT ALL ON public.activity_feed TO service_role;
CREATE TABLE public.live_checkins (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid,
  "park_id" uuid,
  "park_name" text,
  "latitude" double precision,
  "longitude" double precision,
  "message" text,
  "expires_at" timestamp with time zone DEFAULT (now() + '04:00:00'::interval),
  "created_at" timestamp with time zone DEFAULT now(),
  "stance" text
);
ALTER TABLE public.live_checkins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_checkins ADD CONSTRAINT "live_checkins_pkey" PRIMARY KEY (id);
ALTER TABLE public.live_checkins ADD CONSTRAINT "live_checkins_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
REVOKE ALL ON public.live_checkins FROM anon,authenticated,PUBLIC;
GRANT SELECT ON public.live_checkins TO authenticated;
GRANT ALL ON public.live_checkins TO service_role;
CREATE TABLE public.daily_quests (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "title" text NOT NULL,
  "description" text,
  "xp_reward" integer DEFAULT 50,
  "quest_type" text DEFAULT 'general'::text,
  "requirement_type" text,
  "requirement_value" integer DEFAULT 1,
  "active" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now(),
  "frozen" boolean DEFAULT true
);
ALTER TABLE public.daily_quests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_quests ADD CONSTRAINT "daily_quests_pkey" PRIMARY KEY (id);
REVOKE ALL ON public.daily_quests FROM anon,authenticated,PUBLIC;
GRANT SELECT ON public.daily_quests TO authenticated;
GRANT ALL ON public.daily_quests TO service_role;
CREATE TABLE public.skatetv_clips (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid,
  "video_url" text NOT NULL,
  "thumbnail_url" text,
  "title" text,
  "trick_name" text,
  "park_name" text,
  "latitude" double precision,
  "longitude" double precision,
  "likes" integer NOT NULL DEFAULT 0,
  "views" integer NOT NULL DEFAULT 0,
  "featured" boolean DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now(),
  "spot_id" uuid,
  "spotlight_id" uuid,
  "milestone" text,
  "review_status" text NOT NULL DEFAULT 'unreviewed'::text,
  "stomped_votes" integer NOT NULL DEFAULT 0,
  "bail_votes" integer NOT NULL DEFAULT 0
);
ALTER TABLE public.skatetv_clips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skatetv_clips ADD CONSTRAINT "skatetv_clips_bail_votes_check" CHECK ((bail_votes >= 0));
ALTER TABLE public.skatetv_clips ADD CONSTRAINT "skatetv_clips_milestone_check" CHECK (((milestone IS NULL) OR (milestone = 'first_land_friday'::text)));
ALTER TABLE public.skatetv_clips ADD CONSTRAINT "skatetv_clips_pkey" PRIMARY KEY (id);
ALTER TABLE public.skatetv_clips ADD CONSTRAINT "skatetv_clips_review_status_check" CHECK ((review_status = ANY (ARRAY['unreviewed'::text, 'pending'::text, 'approved'::text, 'rejected'::text])));
ALTER TABLE public.skatetv_clips ADD CONSTRAINT "skatetv_clips_spot_id_fkey" FOREIGN KEY (spot_id) REFERENCES skate_spots(id);
ALTER TABLE public.skatetv_clips ADD CONSTRAINT "skatetv_clips_stomped_votes_check" CHECK ((stomped_votes >= 0));
ALTER TABLE public.skatetv_clips ADD CONSTRAINT "skatetv_clips_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
REVOKE ALL ON public.skatetv_clips FROM anon,authenticated,PUBLIC;
GRANT SELECT ON public.skatetv_clips TO authenticated;
GRANT ALL ON public.skatetv_clips TO service_role;
GRANT SELECT ON public.profiles,public.crews TO anon,authenticated;
GRANT INSERT,DELETE ON public.activity_feed TO authenticated;
CREATE POLICY "Users can post own nonreward activity" ON public.activity_feed AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (COALESCE(xp_earned, 0) = 0)));
CREATE POLICY "activity_feed_delete_own" ON public.activity_feed AS PERMISSIVE FOR DELETE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY "activity_feed_view" ON public.activity_feed AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY "Anyone can view crews" ON public.crews AS PERMISSIVE FOR SELECT TO public USING (true);
CREATE POLICY "anyone_can_view_quests" ON public.daily_quests AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY "anyone_can_view_checkins" ON public.live_checkins AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY "Public profiles are viewable by everyone" ON public.profiles AS PERMISSIVE FOR SELECT TO public USING (((is_public = true) OR (( SELECT auth.uid() AS uid) = id)));
CREATE POLICY "anyone_can_view_skatetv" ON public.skatetv_clips AS PERMISSIVE FOR SELECT TO authenticated USING (true);
CREATE OR REPLACE FUNCTION public.get_level_progress(p_user_xp integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  user_xp integer := greatest(0, coalesce(p_user_xp, 0));
  current_level integer;
  xp_for_current integer;
  xp_for_next integer;
  xp_progress integer;
  xp_needed integer;
  progress_fraction double precision;
  progress_percentage numeric;
begin
  current_level := public.calculate_level(user_xp);
  xp_for_current := ((current_level - 1) * (current_level - 1)) * 100;
  xp_for_next := (current_level * current_level) * 100;
  xp_progress := greatest(0, user_xp - xp_for_current);
  xp_needed := greatest(0, xp_for_next - user_xp);
  progress_fraction := case
    when xp_for_next > xp_for_current
      then least(1.0, greatest(0.0, (user_xp - xp_for_current)::double precision / (xp_for_next - xp_for_current)::double precision))
    else 1.0
  end;
  progress_percentage := round((progress_fraction * 100)::numeric, 1);

  return jsonb_build_object(
    'current_level', current_level,
    'level', current_level,
    'current_xp', user_xp,
    'xp', user_xp,
    'xp_for_current_level', xp_for_current,
    'xp_for_next_level', xp_for_next,
    'xp_progress', xp_progress,
    'xp_needed', xp_needed,
    'progress', progress_fraction,
    'progress_percentage', progress_percentage
  );
end;
$function$;
CREATE OR REPLACE FUNCTION public.get_level_progress(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  user_xp integer;
  current_level integer;
  xp_for_current integer;
  xp_for_next integer;
  xp_progress integer;
  xp_needed integer;
  progress_fraction double precision;
  progress_percentage numeric;
begin
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception 'Not authorized';
  end if;

  select coalesce(p.xp, 0)
  into user_xp
  from public.profiles p
  where p.id = p_user_id;

  if not found then
    raise exception 'Profile not found';
  end if;

  current_level := public.calculate_level(user_xp);
  xp_for_current := ((current_level - 1) * (current_level - 1)) * 100;
  xp_for_next := (current_level * current_level) * 100;
  xp_progress := greatest(0, user_xp - xp_for_current);
  xp_needed := greatest(0, xp_for_next - user_xp);
  progress_fraction := case
    when xp_for_next > xp_for_current
      then least(1.0, greatest(0.0, (user_xp - xp_for_current)::double precision / (xp_for_next - xp_for_current)::double precision))
    else 1.0
  end;
  progress_percentage := round((progress_fraction * 100)::numeric, 1);

  return jsonb_build_object(
    'current_level', current_level,
    'level', current_level,
    'current_xp', user_xp,
    'xp', user_xp,
    'xp_for_current_level', xp_for_current,
    'xp_for_next_level', xp_for_next,
    'xp_progress', xp_progress,
    'xp_needed', xp_needed,
    'progress', progress_fraction,
    'progress_percentage', progress_percentage
  );
end;
$function$;
NOTIFY pgrst,'reload schema';

CREATE OR REPLACE FUNCTION public.sanitize_client_activity_feed_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_type text; v_caption text; v_trick_name text;
begin
  if current_user in ('authenticated','anon') then
    if auth.uid() is null then raise exception 'authentication required'; end if;
    if new.media_id is null then raise exception 'client feed posts require owned media'; end if;
    select m.type,m.caption,m.trick_name into v_type,v_caption,v_trick_name from public.media m where m.id=new.media_id and m.user_id=auth.uid();
    if not found then raise exception 'owned media not found'; end if;
    new.user_id:=auth.uid();
    new.activity_type:='media_uploaded';
    new.xp_earned:=0;
    new.title:=case when v_trick_name is not null and btrim(v_trick_name)<>'' then 'Posted a '||btrim(v_trick_name)||' clip' when v_type='video' then 'Posted a skate video' when v_type='photo' then 'Posted a skate photo' else 'Posted skate media' end;
    new.description:=nullif(btrim(coalesce(v_caption,'')),'');
  end if;
  return new;
end; $function$;
CREATE TRIGGER trg_sanitize_client_activity_feed_insert BEFORE INSERT ON public.activity_feed FOR EACH ROW EXECUTE FUNCTION sanitize_client_activity_feed_insert();
