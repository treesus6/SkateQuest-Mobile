-- Bounded server-owned mission rotations alongside (not replacing) legacy quests.
-- All writes are private and the only public endpoints use the current auth.uid().
begin;
create schema if not exists private;
create table private.progression_catalog (
  key text primary key,
  cadence text not null check (cadence in ('daily','weekly','bonus')),
  slot int not null check (slot between 1 and 4),
  title text not null, description text not null,
  rule text not null check (rule in ('active_minutes','session_count','session_days','mapped_spots','verified_tricks','trick_variety','routes','crew_judging')),
  target int not null check (target > 0),
  reward int not null check (reward between 1 and 300),
  skill_min int not null default 0 check (skill_min between 0 and 3),
  action text not null check (action in ('sessions','map','challenges','trick-bingo','spot-mission-routes','crew-battles')),
  check ((cadence='daily' and slot between 1 and 4 and reward<=100) or
         (cadence='weekly' and slot<=3) or (cadence='bonus' and slot<=2 and reward<=100))
);
create table private.progression_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  template_key text not null references private.progression_catalog(key),
  cadence text not null, slot int not null,
  period_start date not null,
  evidence_from timestamptz not null,
  expires_at timestamptz not null,
  title text not null, description text not null, rule text not null,
  target int not null check (target>0), reward int not null check (reward between 1 and 300),
  action text not null,
  claimed_at timestamptz,
  unique (user_id,cadence,period_start,slot),
  unique (user_id,cadence,period_start,template_key),
  check(evidence_from < expires_at)
);
alter table private.progression_catalog enable row level security;
alter table private.progression_assignments enable row level security;
revoke all on private.progression_catalog,private.progression_assignments from public,anon,authenticated;

-- Separate pools mean every standard stack includes time, consistency, exploration,
-- and optional skill proof; three of four opens the bonus. No rewards for spam,
-- self-reported trick counts, dangerous obstacles or extra location disclosure.
insert into private.progression_catalog(key,cadence,slot,title,description,rule,target,reward,skill_min,action) values
 ('first-push','daily',1,'First Push','Finish sessions totalling 15 active minutes today.','active_minutes',15,35,0,'sessions'),
 ('sidewalk-flow','daily',1,'Sidewalk Flow','Finish sessions totalling 20 active minutes today.','active_minutes',20,45,0,'sessions'),
 ('half-hour-flow','daily',1,'Half-Hour Flow','Finish sessions totalling 30 active minutes today.','active_minutes',30,60,1,'sessions'),
 ('long-line-day','daily',1,'Long Session','Finish sessions totalling 40 active minutes today, taking breaks as needed.','active_minutes',40,70,2,'sessions'),
 ('make-it-count','daily',2,'Make It Count','Finish one session with at least 10 active minutes.','session_count',1,25,0,'sessions'),
 ('double-session','daily',2,'Double Session','Finish two sessions of at least 10 active minutes each.','session_count',2,45,0,'sessions'),
 ('three-sessions','daily',2,'Session Stack','Finish three sessions of at least 10 active minutes each.','session_count',3,60,1,'sessions'),
 ('map-stamp','daily',3,'Map Stamp','Finish a session of at least 10 active minutes at a mapped skate spot.','mapped_spots',1,35,0,'map'),
 ('local-tour','daily',3,'Local Tour','Log at least 10 active minutes at each of two different mapped spots.','mapped_spots',2,55,0,'map'),
 ('three-spots','daily',3,'Three-Spot Tour','Log at least 10 active minutes at each of three different mapped spots.','mapped_spots',3,75,1,'map'),
 ('proof-one','daily',4,'Stomp It','Earn community approval on one unique trick video through Challenges or Trick Bingo.','verified_tricks',1,55,0,'challenges'),
 ('proof-two','daily',4,'Clip Stack','Earn community approval on two unique trick videos through Challenges or Trick Bingo.','verified_tricks',2,75,0,'trick-bingo'),
 ('proof-variety','daily',4,'Mix It Up','Get two different tricks community-verified through Challenges or Trick Bingo.','trick_variety',2,90,1,'trick-bingo'),
 ('proof-three','daily',4,'Three-Trick Stack','Get three different tricks community-verified through Challenges or Trick Bingo.','trick_variety',3,100,2,'challenges'),
 ('bonus-extra-push','bonus',1,'Extra Push','After unlocking this round, finish another 10 active minutes.','active_minutes',10,30,0,'sessions'),
 ('bonus-extra-flow','bonus',1,'Extra Flow','After unlocking this round, finish another 15 active minutes.','active_minutes',15,40,0,'sessions'),
 ('bonus-fresh-session','bonus',1,'One More Session','After unlocking, finish another session of at least 10 active minutes.','session_count',1,30,0,'sessions'),
 ('bonus-map-stamp','bonus',2,'After Hours Stamp','After unlocking, log at least 10 active minutes at a mapped spot.','mapped_spots',1,40,0,'map'),
 ('bonus-new-clip','bonus',2,'Last Clip Wins','Submit a new trick clip after unlocking and earn community approval before reset.','verified_tricks',1,65,0,'challenges'),
 ('bonus-extra-route','bonus',2,'Bonus Spot Hunt','Start and finish a GPS-verified Spot Mission Route after unlocking.','routes',1,70,0,'spot-mission-routes'),
 ('weekly-three-days','weekly',1,'Three-Day Skater','Finish a 10-minute session on three separate days this UTC week.','session_days',3,120,0,'sessions'),
 ('weekly-four-days','weekly',1,'Four-Day Flow','Finish a 10-minute session on four separate days this UTC week.','session_days',4,160,1,'sessions'),
 ('weekly-time','weekly',1,'Two-Hour Week','Finish sessions totalling 120 active minutes this week. Spread it out.','active_minutes',120,150,0,'sessions'),
 ('weekly-road-map','weekly',2,'Spot Passport','Log at least 10 active minutes at each of three different mapped spots this week.','mapped_spots',3,125,0,'map'),
 ('weekly-spot-hunt','weekly',2,'Spot Hunter','Start and finish one GPS-verified Spot Mission Route this week.','routes',1,140,0,'spot-mission-routes'),
 ('weekly-explorer','weekly',2,'Local Explorer','Log at least 10 active minutes at each of four different mapped spots this week.','mapped_spots',4,180,1,'map'),
 ('weekly-proof','weekly',3,'Footage Week','Earn community approval on three unique trick clips this week.','verified_tricks',3,160,0,'trick-bingo'),
 ('weekly-variety','weekly',3,'Different Lines','Get three different tricks community-verified this week.','trick_variety',3,200,0,'challenges'),
 ('weekly-variety-five','weekly',3,'Trick Portfolio','Get five different tricks community-verified this week.','trick_variety',5,250,2,'trick-bingo'),
 ('weekly-crew-judge','weekly',3,'Crew Battle Judge','Cast a recorded vote on two different crew battles this week.','crew_judging',2,80,0,'crew-battles');

-- Approved line names are evidence containers, not automatically distinct tricks.
-- Known curated lines map to their explicit constituent tricks; single tricks
-- must be canonical dictionary names or supported starter/stance variants.
create or replace function private.canonical_proof_tricks(p_label text)
returns setof text language sql stable security definer set search_path='' as $$
 with normalized as (select lower(btrim(p_label)) as label), mapped as (
  select case label
    when 'ollie line' then array['ollie'] when 'ollie consistency' then array['ollie']
    when 'manual line' then array['manual'] when 'tre flip (360 flip)' then array['tre flip']
    when '360 flip' then array['tre flip'] when 'ollie + manual line' then array['ollie','manual']
    when 'kickturn + tic-tac line' then array['kickturn','tic-tac']
    when 'shove-it + manual line' then array['shove-it','manual']
    when 'kickflip + 180 line' then array['kickflip']
    when 'regular + switch ollie line' then array['ollie','switch ollie']
    when 'ollie + shove-it line' then array['ollie','shove-it']
    else case when label in ('kickturn','tic-tac','revert','fakie ollie','switch ollie','fakie shove-it','rock to fakie')
      or exists(select 1 from public.trick_dictionary td where lower(btrim(td.name))=label)
      then array[label] else array[]::text[] end end as keys from normalized
 ) select distinct unnest(keys) from mapped;
$$;
revoke all on function private.canonical_proof_tricks(text) from public,anon,authenticated;

create or replace function private.progression_progress(p private.progression_assignments)
returns integer language plpgsql stable security definer set search_path='' as $$
declare v int:=0;
begin
 if p.rule in ('active_minutes','session_count','session_days','mapped_spots') then
  select case p.rule
   when 'active_minutes' then floor(coalesce(sum(s.active_seconds),0)::numeric/60)::int
   when 'session_count' then count(*) filter(where s.active_seconds>=600)::int
   when 'session_days' then count(distinct (s.ended_at at time zone 'UTC')::date) filter(where s.active_seconds>=600)::int
   when 'mapped_spots' then count(distinct s.spot_id) filter(where s.active_seconds>=600)::int end
  into v from public.skate_activity_sessions s
  where s.user_id=p.user_id and s.status='completed' and s.active_seconds>0
    and s.started_at>=p.evidence_from and s.ended_at<p.expires_at and s.ended_at<=now();
 elsif p.rule in ('verified_tricks','trick_variety') then
  -- Only approved owned proof, matching a verified completion or Bingo cell;
  -- identical proof URLs count once even across both sources.
  with proof as (
   select cs.video_url,lower(btrim(c.trick)) trick
   from public.challenge_completions cc
   join public.challenges c on c.id=cc.challenge_id
   join public.challenge_submissions cs on cs.challenge_id=cc.challenge_id and cs.user_id=cc.user_id
   where cc.user_id=p.user_id and cc.completed and cc.verified
     and upper(cs.status)='APPROVED' and cs.submitted_at>=p.evidence_from
     and cc.completed_at>=p.evidence_from and cc.completed_at<p.expires_at and cc.completed_at<=now()
     and c.trick is not null and lower(btrim(c.trick)) not in ('','any','trick')
   union all
   select bs.video_url,lower(btrim(bs.trick_name))
   from public.bingo_cell_submissions bs
   where bs.user_id=p.user_id and upper(bs.status)='APPROVED' and bs.submitted_at>=p.evidence_from
     and bs.reviewed_at>=p.evidence_from and bs.reviewed_at<p.expires_at and bs.reviewed_at<=now()
     and lower(btrim(bs.trick_name)) not in ('','any','trick')
  ), unique_proof as (select video_url,min(trick) trick from proof where nullif(btrim(video_url),'') is not null group by video_url)
  select case p.rule when 'verified_tricks' then (select count(*)::int from unique_proof) else (select count(distinct k)::int from unique_proof up cross join lateral private.canonical_proof_tricks(up.trick) k) end into v;
 elsif p.rule='routes' then
  select count(*)::int into v from public.spot_mission_routes r
  where r.user_id=p.user_id and r.status='completed' and r.started_at>=p.evidence_from
    and r.completed_at<p.expires_at and r.completed_at<=now();
 elsif p.rule='crew_judging' then
  select count(distinct v0.battle_id)::int into v from public.crew_battle_votes v0
  where v0.user_id=p.user_id and v0.created_at>=p.evidence_from and v0.created_at<p.expires_at and v0.created_at<=now();
 end if;
 return least(p.target,greatest(0,coalesce(v,0)));
end; $$;

create or replace function private.ensure_progression_board(p_user uuid)
returns void language plpgsql security definer set search_path='' as $$
declare d date:=(now() at time zone 'UTC')::date; w date:=date_trunc('week',now() at time zone 'UTC')::date;
 skill int; kind text; period date; start_at timestamptz; until_at timestamptz; slots int; pos int;
 t private.progression_catalog%rowtype; has_battles boolean;
begin
 perform pg_advisory_xact_lock(hashtextextended('mission-progression:'||p_user::text,0));
 select case lower(coalesce(skill_level,'')) when 'intermediate' then 1 when 'advanced' then 2 when 'pro' then 3 else 0 end into skill from public.profiles where id=p_user;
 if not found then raise exception 'Profile not found'; end if;
 select count(*)>=2 into has_battles from public.crew_battles where status='active' and ends_at>now();
 foreach kind in array array['daily','weekly','bonus'] loop
  period:=case when kind='weekly' then w else d end;
  until_at:=((period+case when kind='weekly' then 7 else 1 end)::timestamp at time zone 'UTC');
  start_at:=period::timestamp at time zone 'UTC';
  slots:=case kind when 'daily' then 4 when 'weekly' then 3 else 2 end;
  if kind='bonus' then
   if (select count(*) from private.progression_assignments where user_id=p_user and cadence='daily' and period_start=d and claimed_at is not null)<3 then continue; end if;
   start_at:=now();
   if start_at>=until_at then continue; end if;
  end if;
  for pos in 1..slots loop
   if exists(select 1 from private.progression_assignments a where a.user_id=p_user and a.cadence=kind and a.period_start=period and a.slot=pos) then continue; end if;
   select c.* into t from private.progression_catalog c
   where c.cadence=kind and c.slot=pos and c.skill_min<=skill and (c.rule<>'crew_judging' or has_battles)
   -- Prefer unused choices, then the least recently assigned when the pool is small.
   order by (select max(a.period_start) from private.progression_assignments a where a.user_id=p_user and a.template_key=c.key and a.period_start>=period-case when kind='weekly' then 14 else 2 end and a.period_start<period) asc nulls first,
     md5(p_user::text||':'||period::text||':'||c.key), c.key limit 1;
   if not found then raise exception 'No eligible mission for % slot %',kind,pos; end if;
   insert into private.progression_assignments(user_id,template_key,cadence,slot,period_start,evidence_from,expires_at,title,description,rule,target,reward,action)
   values(p_user,t.key,kind,pos,period,start_at,until_at,t.title,t.description,t.rule,t.target,t.reward,t.action);
  end loop;
 end loop;
end; $$;

create or replace function public.get_mission_progression()
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date; w date:=date_trunc('week',now() at time zone 'UTC')::date;
 b jsonb; streak int:=0; cursor_day date:=d;
begin
 if u is null then raise exception 'Authentication required'; end if;
 perform private.ensure_progression_board(u);
 -- Streak counts days with at least three claimed regular missions. A partially
 -- completed current day does not erase yesterday's streak before UTC midnight.
 if (select count(*) from private.progression_assignments where user_id=u and cadence='daily' and period_start=d and claimed_at is not null)<3 then cursor_day:=d-1; end if;
 while (select count(*) from private.progression_assignments where user_id=u and cadence='daily' and period_start=cursor_day and claimed_at is not null)>=3 loop
  streak:=streak+1; cursor_day:=cursor_day-1;
 end loop;
 select jsonb_build_object('day',d,'week',w,'streak',streak,'bonus_unlock_target',3,
  'daily',coalesce(jsonb_agg(m order by slot) filter(where cadence='daily'),'[]'),
  'bonus',coalesce(jsonb_agg(m order by slot) filter(where cadence='bonus'),'[]'),
  'weekly',coalesce(jsonb_agg(m order by slot) filter(where cadence='weekly'),'[]')) into b
 from (select a.cadence,a.slot,jsonb_build_object('id',a.id,'title',a.title,'description',a.description,'target',a.target,'reward',a.reward,'progress',case when a.claimed_at is not null then a.target else private.progression_progress(a) end,'claimed',a.claimed_at is not null,'action',a.action,'expires_at',a.expires_at) m
 from private.progression_assignments a where a.user_id=u and a.period_start=case when a.cadence='weekly' then w else d end) s;
 return b;
end; $$;

create or replace function public.claim_progression_mission(p_mission_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); a private.progression_assignments%rowtype; n int; awarded int;
begin
 if u is null then raise exception 'Authentication required'; end if;
 perform pg_advisory_xact_lock(hashtextextended('mission-progression:'||u::text,0));
 select * into a from private.progression_assignments where id=p_mission_id and user_id=u for update;
 if not found then return jsonb_build_object('success',false,'error','Mission not found','xp_awarded',0); end if;
 if a.claimed_at is not null then return jsonb_build_object('success',true,'already_claimed',true,'progress',a.target,'required',a.target,'xp_awarded',0); end if;
 if a.expires_at<=now() then return jsonb_build_object('success',false,'error','Mission expired','xp_awarded',0); end if;
 n:=private.progression_progress(a);
 if n<a.target then return jsonb_build_object('success',false,'error','Mission requirement not met','progress',n,'required',a.target,'xp_awarded',0); end if;
 awarded:=private.award_ledgered_xp(u,'mission_progression:'||a.id::text,'mission_progression',a.reward);
 update private.progression_assignments set claimed_at=now() where id=a.id;
 perform private.ensure_progression_board(u);
 return jsonb_build_object('success',true,'progress',a.target,'required',a.target,'xp_awarded',awarded);
end; $$;
revoke all on function private.progression_progress(private.progression_assignments) from public,anon,authenticated;
revoke all on function private.ensure_progression_board(uuid) from public,anon,authenticated;
revoke all on function public.get_mission_progression() from public,anon;
revoke all on function public.claim_progression_mission(uuid) from public,anon;
grant execute on function public.get_mission_progression() to authenticated;
grant execute on function public.claim_progression_mission(uuid) to authenticated;
commit;
